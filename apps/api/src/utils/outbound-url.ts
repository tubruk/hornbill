import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Notification targets are configured by end users, so every outbound request
 * has to be validated before a socket is opened. Without this guard an
 * authenticated user can make the API server reach loopback, LAN or cloud
 * metadata services (SSRF).
 */

/** Destination address rules applied to an outbound target. */
export type OutboundTargetPolicy = "public" | "allow-private";

/**
 * Escape hatch for unusual self-hosted setups. When set to "1" the destination
 * address rules are disabled for every provider. The scheme, credential and
 * hostname rules always stay in place.
 */
export const ALLOW_PRIVATE_NOTIFICATION_TARGETS_ENV = "HORNBILL_ALLOW_PRIVATE_NOTIFICATION_TARGETS";

const MAX_REDIRECT_HOPS = 3;

/** Classification of a resolved destination address. */
export type AddressCategory =
  | "public"
  | "loopback"
  | "link-local"
  | "private"
  | "cgnat"
  | "multicast"
  | "reserved"
  | "unspecified";

/** Resolves a hostname to every address it points at. */
export type HostAddressResolver = (hostname: string) => Promise<string[]>;

const resolveWithSystemDns: HostAddressResolver = async (hostname) => {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => entry.address);
};

let activeResolver: HostAddressResolver = resolveWithSystemDns;

/** Overrides hostname resolution. Intended for tests. */
export function setHostAddressResolver(resolver: HostAddressResolver): void {
  activeResolver = resolver;
}

/** Restores the default system DNS resolution. */
export function resetHostAddressResolver(): void {
  activeResolver = resolveWithSystemDns;
}

function privateTargetsAllowed(): boolean {
  return process.env[ALLOW_PRIVATE_NOTIFICATION_TARGETS_ENV] === "1";
}

function rejectedTarget(detail: string): Error {
  return new Error(
    `Refusing to send notification to a private or invalid address: blocked target (${detail}).`,
  );
}

/**
 * Validates a user supplied target URL and returns the parsed URL.
 * Throws an Error when the target must not be contacted.
 */
export async function assertAllowedOutboundUrl(
  rawUrl: string,
  policy: OutboundTargetPolicy,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw rejectedTarget("the target is not a valid absolute URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw rejectedTarget(
      `scheme "${parsed.protocol}" is not allowed, only http and https are`,
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw rejectedTarget("the target must not contain credentials");
  }

  const hostname = parsed.hostname.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
  if (hostname === "") {
    throw rejectedTarget("the target has no hostname");
  }

  const addresses = await resolveTargetAddresses(hostname);
  for (const address of addresses) {
    const category = classifyAddress(address);
    if (category === null) {
      throw rejectedTarget(`host "${hostname}" resolves to an unsupported address`);
    }
    if (!isAddressAllowed(category, policy)) {
      throw rejectedTarget(
        `host "${hostname}" resolves to a ${describeCategory(category)} address`,
      );
    }
  }

  return parsed;
}

async function resolveTargetAddresses(hostname: string): Promise<string[]> {
  if (isIP(hostname) !== 0) {
    return [hostname];
  }

  // RFC 6761 reserves "localhost" and its subdomains for the loopback zone.
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    return ["127.0.0.1"];
  }

  let addresses: string[];
  try {
    addresses = await activeResolver(hostname);
  } catch {
    throw rejectedTarget(`host "${hostname}" could not be resolved`);
  }

  if (addresses.length === 0) {
    throw rejectedTarget(`host "${hostname}" did not resolve to any address`);
  }

  return addresses;
}

function isAddressAllowed(category: AddressCategory, policy: OutboundTargetPolicy): boolean {
  if (privateTargetsAllowed()) {
    return true;
  }

  if (policy === "public") {
    return category === "public";
  }

  // Self-hosted providers may live on a loopback or LAN address, but the
  // link-local range (which carries the cloud metadata endpoint) stays blocked.
  return category === "public" || category === "loopback" || category === "private" || category === "cgnat";
}

function describeCategory(category: AddressCategory): string {
  switch (category) {
    case "loopback":
      return "loopback";
    case "link-local":
      return "link-local";
    case "private":
      return "private";
    case "cgnat":
      return "carrier-grade NAT";
    case "multicast":
      return "multicast";
    case "reserved":
      return "reserved";
    case "unspecified":
      return "unspecified";
    default:
      return "public";
  }
}

/** Classifies an IPv4 or IPv6 address. Returns null for malformed input. */
export function classifyAddress(address: string): AddressCategory | null {
  const version = isIP(address);
  if (version === 4) {
    return classifyIPv4(address);
  }
  if (version === 6) {
    return classifyIPv6(address);
  }
  return null;
}

function classifyIPv4(address: string): AddressCategory | null {
  const octets = address.split(".").map((part) => Number(part));
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return null;
  }

  const [first, second] = octets;
  if (first === 0) {
    return "unspecified";
  }
  if (first === 10) {
    return "private";
  }
  if (first === 127) {
    return "loopback";
  }
  if (first === 100 && second >= 64 && second <= 127) {
    return "cgnat";
  }
  if (first === 169 && second === 254) {
    return "link-local";
  }
  if (first === 172 && second >= 16 && second <= 31) {
    return "private";
  }
  if (first === 192 && second === 168) {
    return "private";
  }
  if (first >= 224 && first <= 239) {
    return "multicast";
  }
  if (first >= 240) {
    return "reserved";
  }
  return "public";
}

function classifyIPv6(address: string): AddressCategory | null {
  const bytes = expandIPv6(address);
  if (bytes === null) {
    return null;
  }

  const isZero = (index: number) => bytes.slice(0, index).every((byte) => byte === 0);
  const isZeroRange = (start: number, end: number) =>
    bytes.slice(start, end).every((byte) => byte === 0);

  if (bytes.every((byte) => byte === 0)) {
    return "unspecified";
  }
  if (isZero(15) && bytes[15] === 1) {
    return "loopback";
  }

  // IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96) addresses.
  if (isZero(10) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return classifyIPv4(bytes.slice(12).join("."));
  }
  if (isZero(12)) {
    return classifyIPv4(bytes.slice(12).join("."));
  }
  // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) embed an IPv4 address.
  if (
    bytes[0] === 0x00 &&
    bytes[1] === 0x64 &&
    bytes[2] === 0xff &&
    bytes[3] === 0x9b &&
    isZeroRange(4, 12)
  ) {
    return classifyIPv4(bytes.slice(12).join("."));
  }
  if (bytes[0] === 0x20 && bytes[1] === 0x02) {
    return classifyIPv4(bytes.slice(2, 6).join("."));
  }

  if (bytes[0] === 0xff) {
    return "multicast";
  }
  if ((bytes[0] & 0xfe) === 0xfc) {
    return "private";
  }
  if ((bytes[0] & 0xff) === 0xfe && (bytes[1] & 0xc0) === 0x80) {
    return "link-local";
  }
  if ((bytes[0] & 0xff) === 0xfe && (bytes[1] & 0xc0) === 0xc0) {
    return "private";
  }
  return "public";
}

/** Expands an IPv6 address into its 16 bytes. Returns null for malformed input. */
function expandIPv6(address: string): number[] | null {
  const zoneIndex = address.indexOf("%");
  const withoutZone = zoneIndex === -1 ? address : address.slice(0, zoneIndex);

  const halves = withoutZone.split("::");
  if (halves.length > 2) {
    return null;
  }

  const head = parseIpv6Groups(halves[0]);
  if (head === null) {
    return null;
  }

  let groups: number[];
  if (halves.length === 1) {
    if (head.length !== 8) {
      return null;
    }
    groups = head;
  } else {
    const tail = parseIpv6Groups(halves[1]);
    if (tail === null) {
      return null;
    }
    const missing = 8 - head.length - tail.length;
    if (missing < 0) {
      return null;
    }
    groups = [...head, ...new Array<number>(missing).fill(0), ...tail];
  }

  return groups.flatMap((group) => [group >> 8, group & 0xff]);
}

function parseIpv6Groups(part: string): number[] | null {
  if (part === "") {
    return [];
  }

  const groups: number[] = [];
  for (const item of part.split(":")) {
    if (item.includes(".")) {
      const octets = item.split(".").map((value) => Number(value));
      if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
        return null;
      }
      groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      continue;
    }

    if (!/^[0-9a-f]{1,4}$/i.test(item)) {
      return null;
    }
    groups.push(Number.parseInt(item, 16));
  }

  return groups;
}

export interface OutboundFetchOptions {
  /** Destination address rules for the provider that owns the target. */
  policy: OutboundTargetPolicy;
  /** Request options passed through to fetch. */
  init?: RequestInit;
}

/**
 * Performs an outbound request against a user supplied target. The target URL
 * is validated before the request and every redirect hop is validated again,
 * so a redirect cannot be used to reach a blocked address.
 */
export async function fetchOutboundTarget(
  rawUrl: string,
  options: OutboundFetchOptions,
): Promise<Response> {
  let currentUrl = rawUrl;
  let currentInit: RequestInit = { ...options.init };

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    await assertAllowedOutboundUrl(currentUrl, options.policy);

    const response = await fetch(currentUrl, { ...currentInit, redirect: "manual" });
    const location =
      response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (location === null) {
      return response;
    }

    if (hop === MAX_REDIRECT_HOPS) {
      throw new Error(
        `Refusing to send notification to a private or invalid address: too many redirects while contacting the target.`,
      );
    }

    let nextUrl: string;
    try {
      nextUrl = new URL(location, currentUrl).toString();
    } catch {
      throw new Error(
        `Refusing to send notification to a private or invalid address: the target returned an invalid redirect location.`,
      );
    }

    const method = currentInit.method ?? "GET";
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
      currentInit = { ...currentInit, method: "GET", body: undefined };
    }
    currentUrl = nextUrl;
  }

  throw new Error(
    `Refusing to send notification to a private or invalid address: too many redirects while contacting the target.`,
  );
}
