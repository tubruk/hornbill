import { Database } from "bun:sqlite";
import { existsSync } from "fs";
import type { ApiKey } from "@hornbill/core";
import { CONFIG } from "./config";

/**
 * Direct SQLite access to the Trailbase database file.
 *
 * The `account_users` and `api_keys` tables are privilege escalation primitives:
 * exposing them through the Trailbase record API lets anonymous callers insert
 * their own account mappings and API keys. Trailbase record APIs only support a
 * world ACL (no per-user ACL and no admin bypass), so those tables cannot be
 * closed selectively - they are removed from the record API entirely and the
 * app reads/writes them straight from the database file instead.
 */

/** Trailbase renders 16-byte UUID blobs as URL-safe base64 (same encoding as the `sub` claim of its auth tokens). */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_UUID_PATTERN = /^[0-9a-f]{32}$/i;

let dbPathOverride: string | null = null;

/** Test seam: point the direct database access at a different SQLite file. */
export function setDirectDbPath(path: string | null): void {
  dbPathOverride = path;
}

export function getDirectDbPath(): string {
  return dbPathOverride ?? `${CONFIG.TRAILBASE_DATA_DIR}/data/main.db`;
}

/**
 * Encodes a 16-byte UUID blob the way Trailbase encodes it in JSON: URL-safe
 * base64 with padding (the same encoding as the `sub` claim of its auth tokens).
 */
export function encodeBlobId(blob: Uint8Array): string {
  const encoded = Buffer.from(blob).toString("base64url");
  return encoded + "=".repeat((4 - (encoded.length % 4)) % 4);
}

/**
 * Decodes an id into the 16 bytes stored in the BLOB columns.
 * Accepts the hyphenated UUID string, the bare hex UUID and the base64 form.
 */
export function decodeBlobId(value: string): Uint8Array {
  if (UUID_PATTERN.test(value)) {
    return new Uint8Array(Buffer.from(value.replace(/-/g, ""), "hex"));
  }
  if (HEX_UUID_PATTERN.test(value)) {
    return new Uint8Array(Buffer.from(value, "hex"));
  }
  const decoded = Buffer.from(value, "base64");
  if (decoded.length !== 16) {
    throw new Error(`Invalid UUID: ${value}`);
  }
  return new Uint8Array(decoded);
}

function openDatabase(): Database {
  const path = getDirectDbPath();
  if (!existsSync(path)) {
    throw new Error(`Trailbase database not found at ${path}`);
  }
  const db = new Database(path, { readwrite: true, create: false });
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  // Trailbase guards its UUID columns with custom SQL functions (is_uuid,
  // is_uuid_v4) that bun:sqlite cannot register, so the CHECK constraints
  // referencing them are disabled on this connection. Every id written here
  // comes from decodeBlobId(), which enforces the same 16-byte UUID shape.
  db.exec("PRAGMA ignore_check_constraints = ON");
  return db;
}

export interface AccountUserRecord {
  id: string;
  account_id: string;
  user_id: string;
}

interface RawAccountUserRow {
  id: Uint8Array;
  account_id: Uint8Array;
  user_id: Uint8Array;
}

export function listAccountUsers(): AccountUserRecord[] {
  const db = openDatabase();
  try {
    const rows = db
      .prepare("SELECT id, account_id, user_id FROM account_users")
      .all() as unknown as RawAccountUserRow[];
    return rows.map((row) => ({
      id: encodeBlobId(row.id),
      account_id: encodeBlobId(row.account_id),
      user_id: encodeBlobId(row.user_id),
    }));
  } finally {
    db.close();
  }
}

export function associateUserToAccount(accountId: string, userId: string): AccountUserRecord {
  const id = decodeBlobId(crypto.randomUUID());
  const account = decodeBlobId(accountId);
  const user = decodeBlobId(userId);
  const db = openDatabase();
  try {
    db.prepare(
      "INSERT INTO account_users (id, account_id, user_id) VALUES (?, ?, ?)",
    ).run(id, account, user);
  } finally {
    db.close();
  }
  return {
    id: encodeBlobId(id),
    account_id: encodeBlobId(account),
    user_id: encodeBlobId(user),
  };
}

interface RawApiKeyRow {
  id: Uint8Array;
  user_id: Uint8Array;
  name: string;
  token_hash: string;
  created_at: number;
  last_used_at: number | null;
}

const API_KEY_COLUMNS = "id, user_id, name, token_hash, created_at, last_used_at";

function mapApiKeyRow(row: RawApiKeyRow): ApiKey {
  return {
    id: encodeBlobId(row.id),
    user_id: encodeBlobId(row.user_id),
    name: row.name,
    token_hash: row.token_hash,
    created_at: row.created_at,
    last_used_at: row.last_used_at ?? null,
  };
}

export function listApiKeys(): ApiKey[] {
  const db = openDatabase();
  try {
    const rows = db
      .prepare(`SELECT ${API_KEY_COLUMNS} FROM api_keys`)
      .all() as unknown as RawApiKeyRow[];
    return rows.map(mapApiKeyRow);
  } finally {
    db.close();
  }
}

export function findApiKey(id: string): ApiKey | null {
  const db = openDatabase();
  try {
    const row = db
      .prepare(`SELECT ${API_KEY_COLUMNS} FROM api_keys WHERE id = ?`)
      .get(decodeBlobId(id)) as unknown as RawApiKeyRow | undefined;
    return row ? mapApiKeyRow(row) : null;
  } finally {
    db.close();
  }
}

export function findApiKeyByHash(hash: string): ApiKey | null {
  const db = openDatabase();
  try {
    const row = db
      .prepare(`SELECT ${API_KEY_COLUMNS} FROM api_keys WHERE token_hash = ? LIMIT 1`)
      .get(hash) as unknown as RawApiKeyRow | undefined;
    return row ? mapApiKeyRow(row) : null;
  } finally {
    db.close();
  }
}

export function insertApiKey(key: {
  id: string;
  user_id: string;
  name: string;
  token_hash: string;
  created_at: number;
}): void {
  const db = openDatabase();
  try {
    db.prepare(
      "INSERT INTO api_keys (id, user_id, name, token_hash, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, NULL)",
    ).run(decodeBlobId(key.id), decodeBlobId(key.user_id), key.name, key.token_hash, key.created_at);
  } finally {
    db.close();
  }
}

export function updateApiKeyLastUsed(id: string, lastUsedAt: number): void {
  const db = openDatabase();
  try {
    db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(lastUsedAt, decodeBlobId(id));
  } finally {
    db.close();
  }
}

export function deleteApiKey(id: string): void {
  const db = openDatabase();
  try {
    db.prepare("DELETE FROM api_keys WHERE id = ?").run(decodeBlobId(id));
  } finally {
    db.close();
  }
}
