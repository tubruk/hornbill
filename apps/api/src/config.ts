export const CONFIG = {
  TRAILBASE_URL: process.env.TRAILBASE_URL || "http://localhost:4000",
  TRAILBASE_TOKEN: process.env.TRAILBASE_TOKEN || "",
  TRAILBASE_DATA_DIR: process.env.TRAILBASE_DATA_DIR || "./data/hornbill",
  REGISTRATION_ENABLED: process.env.REGISTRATION_ENABLED !== "false",
  SYNC_INTERVAL_MINUTES: Number(process.env.SYNC_INTERVAL_MINUTES) || 60,
  WEB_DIST_DIR: process.env.WEB_DIST_DIR || "./apps/web/dist",
  HOST: process.env.HOST || "127.0.0.1",
  PORT: Number(process.env.PORT) || 3000,
  // Instance-level fallback secrets for notifications
  DISCORD_WEBHOOK_URL: process.env.DISCORD_WEBHOOK_URL || "",
  SLACK_WEBHOOK_URL: process.env.SLACK_WEBHOOK_URL || "",
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || "",
  TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID || "",
  GENERIC_WEBHOOK_URL: process.env.GENERIC_WEBHOOK_URL || "",
  GOTIFY_URL: process.env.GOTIFY_URL || "",
  GOTIFY_TOKEN: process.env.GOTIFY_TOKEN || "",
  NTFY_URL: process.env.NTFY_URL || "",
  NTFY_TOKEN: process.env.NTFY_TOKEN || "",
} as const;

/**
 * The embedded database exposes its record API with a world ACL, so anyone who
 * can reach the database port can read every table and insert an API key row.
 * The only protection is the network binding, which is why the database has to
 * stay on loopback until the migration away from Trailbase lands.
 */
export function isLoopbackUrl(url: string): boolean {
  let hostname: string;
  try {
    hostname = new URL(url).hostname;
  } catch {
    return false;
  }
  const normalized = hostname.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
  if (normalized === "localhost" || normalized.endsWith(".localhost")) {
    return true;
  }
  if (normalized === "::1" || normalized === "0:0:0:0:0:0:0:1") {
    return true;
  }
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(normalized);
}
