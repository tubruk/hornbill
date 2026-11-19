import { expect, test, describe, spyOn, beforeEach, afterEach, afterAll } from "bun:test";
import { sendAggregatedNotification } from "./reminders";
import {
  ALLOW_PRIVATE_NOTIFICATION_TARGETS_ENV,
  classifyAddress,
  resetHostAddressResolver,
  setHostAddressResolver,
} from "../utils/outbound-url";
import type { Account } from "@hornbill/core";

const PUBLIC_ADDRESS = "93.184.216.34";
const PRIVATE_ADDRESS = "192.168.10.20";

const payments = [
  {
    id: "pay-1",
    due_date: "2026-06-10",
    amount_cents: 1099,
    bill_name: "Spotify Premium",
    currency: "USD",
  },
];

const provider = (
  type: Account["notification_provider"]["type"],
  config: Account["notification_provider"]["config"],
): Account["notification_provider"] => ({ type, config });

describe("Notification SSRF protection", () => {
  const fetchSpy = spyOn(globalThis, "fetch");

  beforeEach(() => {
    fetchSpy.mockReset().mockImplementation((() =>
      Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }))) as any);
    setHostAddressResolver(async () => Promise.resolve([PUBLIC_ADDRESS]));
  });

  afterEach(() => {
    delete process.env[ALLOW_PRIVATE_NOTIFICATION_TARGETS_ENV];
  });

  afterAll(() => {
    fetchSpy.mockRestore();
    resetHostAddressResolver();
  });

  test("refuses a webhook target on a loopback address", async () => {
    const target = provider("webhook", { webhookUrl: "http://127.0.0.1:4999/internal-only-endpoint" });

    await expect(sendAggregatedNotification(target, "Test Account", "2026-06-10", payments)).rejects.toThrow(
      /Refusing to send notification to a private or invalid address/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("refuses a webhook target on the cloud metadata address", async () => {
    const target = provider("webhook", { webhookUrl: "http://169.254.169.254/latest/meta-data/" });

    await expect(sendAggregatedNotification(target, "Test Account", "2026-06-10", payments)).rejects.toThrow(
      /Refusing to send notification to a private or invalid address/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("refuses a Discord target on a loopback address", async () => {
    const target = provider("discord", { webhookUrl: "http://127.0.0.1:4999/api/webhooks/1/token" });

    await expect(sendAggregatedNotification(target, "Test Account", "2026-06-10", payments)).rejects.toThrow(
      /Refusing to send notification to a private or invalid address/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("refuses a Slack target on the cloud metadata address", async () => {
    const target = provider("slack", { webhookUrl: "http://169.254.169.254/services/T1/B1/xyz" });

    await expect(sendAggregatedNotification(target, "Test Account", "2026-06-10", payments)).rejects.toThrow(
      /Refusing to send notification to a private or invalid address/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("refuses a target that resolves to a private address", async () => {
    setHostAddressResolver(async () => Promise.resolve([PRIVATE_ADDRESS]));
    const target = provider("webhook", { webhookUrl: "https://webhook.example.com/hook" });

    await expect(sendAggregatedNotification(target, "Test Account", "2026-06-10", payments)).rejects.toThrow(
      /Refusing to send notification to a private or invalid address/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("refuses a target with a non http scheme", async () => {
    const target = provider("webhook", { webhookUrl: "file:///etc/passwd" });

    await expect(sendAggregatedNotification(target, "Test Account", "2026-06-10", payments)).rejects.toThrow(
      /Refusing to send notification to a private or invalid address/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("refuses a target that carries credentials", async () => {
    const target = provider("webhook", { webhookUrl: "https://user:pass@webhook.example.com/hook" });

    await expect(sendAggregatedNotification(target, "Test Account", "2026-06-10", payments)).rejects.toThrow(
      /Refusing to send notification to a private or invalid address/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test("still delivers a notification to a public webhook target", async () => {
    const target = provider("webhook", { webhookUrl: "https://webhook.example.com/hook" });

    await sendAggregatedNotification(target, "Test Account", "2026-06-10", payments);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, options] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://webhook.example.com/hook");
    expect(options?.method).toBe("POST");
  });

  test("still delivers a notification to a public Discord target", async () => {
    const target = provider("discord", { webhookUrl: "https://discord.com/api/webhooks/1/token" });

    await sendAggregatedNotification(target, "Test Account", "2026-06-10", payments);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://discord.com/api/webhooks/1/token");
  });

  test("still delivers a notification to a public Slack target", async () => {
    const target = provider("slack", { webhookUrl: "https://hooks.slack.com/services/T1/B1/xyz" });

    await sendAggregatedNotification(target, "Test Account", "2026-06-10", payments);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://hooks.slack.com/services/T1/B1/xyz");
  });

  test("allows a Gotify target on a private host", async () => {
    setHostAddressResolver(async () => Promise.resolve([PRIVATE_ADDRESS]));
    const target = provider("gotify", { gotifyUrl: "http://gotify.lan:8080", gotifyToken: "token" });

    await sendAggregatedNotification(target, "Test Account", "2026-06-10", payments);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url] = fetchSpy.mock.calls[0];
    expect(url).toBe("http://gotify.lan:8080/message");
  });

  test("allows an ntfy target on a loopback host", async () => {
    const target = provider("ntfy", { ntfyUrl: "http://127.0.0.1:8080/topic" });

    await sendAggregatedNotification(target, "Test Account", "2026-06-10", payments);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url] = fetchSpy.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:8080/topic");
  });

  test("re-enables private targets for every provider through the escape hatch", async () => {
    process.env[ALLOW_PRIVATE_NOTIFICATION_TARGETS_ENV] = "1";
    const target = provider("webhook", { webhookUrl: "http://127.0.0.1:4999/internal-only-endpoint" });

    await sendAggregatedNotification(target, "Test Account", "2026-06-10", payments);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url] = fetchSpy.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:4999/internal-only-endpoint");
  });

  test("does not follow a redirect that points at a private address", async () => {
    fetchSpy.mockReset().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1:4999/internal-only-endpoint" },
      }),
    );
    const target = provider("webhook", { webhookUrl: "https://webhook.example.com/hook" });

    await expect(sendAggregatedNotification(target, "Test Account", "2026-06-10", payments)).rejects.toThrow(
      /Refusing to send notification to a private or invalid address/,
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("Outbound address classification", () => {
  test("classifies IPv4 addresses", () => {
    expect(classifyAddress("8.8.8.8")).toBe("public");
    expect(classifyAddress("127.0.0.1")).toBe("loopback");
    expect(classifyAddress("10.1.2.3")).toBe("private");
    expect(classifyAddress("172.16.0.1")).toBe("private");
    expect(classifyAddress("172.32.0.1")).toBe("public");
    expect(classifyAddress("192.168.1.1")).toBe("private");
    expect(classifyAddress("169.254.169.254")).toBe("link-local");
    expect(classifyAddress("100.64.0.1")).toBe("cgnat");
    expect(classifyAddress("224.0.0.1")).toBe("multicast");
    expect(classifyAddress("240.0.0.1")).toBe("reserved");
    expect(classifyAddress("0.0.0.0")).toBe("unspecified");
  });

  test("classifies IPv6 addresses", () => {
    expect(classifyAddress("2606:4700::1111")).toBe("public");
    expect(classifyAddress("::1")).toBe("loopback");
    expect(classifyAddress("::")).toBe("unspecified");
    expect(classifyAddress("fe80::1")).toBe("link-local");
    expect(classifyAddress("fc00::1")).toBe("private");
    expect(classifyAddress("fd12:3456::1")).toBe("private");
    expect(classifyAddress("ff02::1")).toBe("multicast");
  });

  test("classifies IPv4 mapped and tunnelled IPv6 addresses by their embedded IPv4 address", () => {
    expect(classifyAddress("::ffff:127.0.0.1")).toBe("loopback");
    expect(classifyAddress("::ffff:169.254.169.254")).toBe("link-local");
    expect(classifyAddress("64:ff9b::7f00:1")).toBe("loopback");
    expect(classifyAddress("2002:7f00:1::")).toBe("loopback");
  });
});
