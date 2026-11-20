import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export interface CLIConfig {
  url?: string;
  key?: string;
}

// The config file holds a personal access token, so it must stay owner-only.
const CONFIG_DIR_MODE = 0o700;
const CONFIG_FILE_MODE = 0o600;

// Best effort: some platforms or filesystems do not support POSIX modes, and a
// failed permission call must not break saving the config.
function restrictPermissions(targetPath: string, mode: number): void {
  try {
    chmodSync(targetPath, mode);
  } catch {
    // Intentionally ignored.
  }
}

export function getConfigDir(): string {
  // Use XDG_CONFIG_HOME if defined, otherwise default to ~/.config/hornbill
  const baseDir = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(baseDir, "hornbill");
}

export function getConfigPath(): string {
  return join(getConfigDir(), "config.json");
}

export function loadConfig(): CLIConfig {
  const configPath = getConfigPath();
  if (!existsSync(configPath)) {
    return {};
  }
  try {
    const raw = readFileSync(configPath, "utf-8");
    return JSON.parse(raw) as CLIConfig;
  } catch {
    return {};
  }
}

export function saveConfig(config: CLIConfig): void {
  const configDir = getConfigDir();
  if (!existsSync(configDir)) {
    mkdirSync(configDir, { recursive: true, mode: CONFIG_DIR_MODE });
  }
  // mkdir/write modes only apply on creation, so tighten pre-existing entries too.
  restrictPermissions(configDir, CONFIG_DIR_MODE);

  const configPath = getConfigPath();
  writeFileSync(configPath, JSON.stringify(config, null, 2), {
    encoding: "utf-8",
    mode: CONFIG_FILE_MODE,
  });
  restrictPermissions(configPath, CONFIG_FILE_MODE);
}

export interface ResolvedConfig {
  url: string;
  key: string;
}

export function resolveConfig(options: { url?: string; key?: string }): ResolvedConfig {
  const fileConfig = loadConfig();

  const url = options.url || process.env.HORNBILL_API_URL || fileConfig.url || "http://localhost:3000";
  const key = options.key || process.env.HORNBILL_API_KEY || fileConfig.key || "";

  return { url, key };
}
