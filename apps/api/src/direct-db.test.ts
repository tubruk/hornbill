import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, mkdirSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  setDirectDbPath,
  listAccountUsers,
  associateUserToAccount,
  listApiKeys,
  findApiKey,
  findApiKeyByHash,
  insertApiKey,
  updateApiKeyLastUsed,
  deleteApiKey,
  encodeBlobId,
  decodeBlobId,
} from "./direct-db";
import { TrailbaseClient } from "./trailbase";

const ACCOUNT_ID = "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const OTHER_ACCOUNT_ID = "7c6d5e4f-3a2b-4c1d-8e9f-0a1b2c3d4e5f";
const CLIENT_ACCOUNT_ID = "2d3c4b5a-6978-4859-a8b7-c6d5e4f3a2b1";
const USER_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const OTHER_USER_ID = "1f2e3d4c-5b6a-4978-8695-a4b3c2d1e0f9";
const CLIENT_USER_ID = "8e7d6c5b-4a3f-4928-8172-6e5d4c3b2a19";
const SIGNATURE_UUID = "e18ffb35-cd26-4a22-8872-a4166d1496f9";

function uuidBytes(uuid: string): Uint8Array {
  return new Uint8Array(Buffer.from(uuid.replace(/-/g, ""), "hex"));
}

let tmpDir: string;
let dbPath: string;

beforeAll(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "hornbill-direct-db-"));
  const dataDir = join(tmpDir, "data");
  mkdirSync(dataDir, { recursive: true });
  dbPath = join(dataDir, "main.db");

  const db = new Database(dbPath);
  // Mirrors packages/db/migrations/U1717142401__user_accounts.sql and
  // U1717142404__api_keys.sql. `uuid_v4()`, `is_uuid_v4()` and `is_uuid()`
  // are SQL functions registered by Trailbase that bun:sqlite cannot define,
  // so they are replaced by equivalent built-in length checks here. The
  // production connection runs with `PRAGMA ignore_check_constraints = ON`
  // for the same reason.
  db.exec(`
    CREATE TABLE accounts (
      id BLOB PRIMARY KEY NOT NULL
    ) STRICT;

    CREATE TABLE _user (
      id BLOB PRIMARY KEY NOT NULL
    ) STRICT;

    CREATE TABLE account_users (
      id BLOB PRIMARY KEY NOT NULL CHECK (length(id) = 16),
      account_id BLOB NOT NULL REFERENCES accounts(id) ON DELETE CASCADE CHECK (length(account_id) = 16),
      user_id BLOB NOT NULL REFERENCES _user(id) ON DELETE CASCADE CHECK (length(user_id) = 16),
      UNIQUE(account_id, user_id)
    ) STRICT;

    CREATE INDEX idx_account_users_user_id ON account_users(user_id);

    CREATE TABLE api_keys (
      id BLOB PRIMARY KEY NOT NULL CHECK (length(id) = 16),
      user_id BLOB NOT NULL REFERENCES _user(id) ON DELETE CASCADE CHECK (length(user_id) = 16),
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL DEFAULT (UNIXEPOCH()),
      last_used_at INTEGER
    ) STRICT;

    CREATE INDEX idx_api_keys_token_hash ON api_keys(token_hash);
    CREATE INDEX idx_api_keys_user_id ON api_keys(user_id);
  `);

  const insertAccount = db.prepare("INSERT INTO accounts (id) VALUES (?)");
  for (const accountId of [ACCOUNT_ID, OTHER_ACCOUNT_ID, CLIENT_ACCOUNT_ID]) {
    insertAccount.run(uuidBytes(accountId));
  }
  const insertUser = db.prepare("INSERT INTO _user (id) VALUES (?)");
  for (const userId of [USER_ID, OTHER_USER_ID, CLIENT_USER_ID]) {
    insertUser.run(uuidBytes(userId));
  }
  db.close();

  setDirectDbPath(dbPath);
});

afterAll(() => {
  setDirectDbPath(null);
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("direct-db blob encoding", () => {
  test("encodes UUID blobs as URL-safe base64 with padding", () => {
    // Trailbase renders blob ids as URL-safe base64, e.g. the standard base64
    // of this id is "4Y/7Nc0mSiKIcqRWbRSW+Q==".
    expect(encodeBlobId(uuidBytes(SIGNATURE_UUID))).toBe("4Y_7Nc0mSiKIcqQWbRSW-Q==");
    expect(encodeBlobId(uuidBytes(ACCOUNT_ID))).toBe("PyscTV5vSnuMnQ4fKjtMXQ==");
  });

  test("decodes hyphenated UUID strings, hex UUIDs and base64 ids", () => {
    expect(Array.from(decodeBlobId(ACCOUNT_ID))).toEqual(Array.from(uuidBytes(ACCOUNT_ID)));
    expect(Array.from(decodeBlobId(ACCOUNT_ID.replace(/-/g, "")))).toEqual(Array.from(uuidBytes(ACCOUNT_ID)));
    expect(Array.from(decodeBlobId(encodeBlobId(uuidBytes(ACCOUNT_ID))))).toEqual(Array.from(uuidBytes(ACCOUNT_ID)));
  });

  test("rejects ids that are not 16 bytes", () => {
    expect(() => decodeBlobId("not-a-uuid")).toThrow("Invalid UUID");
  });
});

describe("direct-db account_users", () => {
  test("associates a user and lists the mapping with base64 ids", () => {
    const created = associateUserToAccount(ACCOUNT_ID, USER_ID);
    expect(created.account_id).toBe(encodeBlobId(uuidBytes(ACCOUNT_ID)));
    expect(created.user_id).toBe(encodeBlobId(uuidBytes(USER_ID)));

    const mappings = listAccountUsers();
    const mapping = mappings.find(m => m.account_id === created.account_id);
    expect(mapping).toBeDefined();
    expect(mapping?.user_id).toBe(created.user_id);
    expect(mapping?.id).toBe(created.id);
  });

  test("accepts base64 encoded ids as well as UUID strings", () => {
    const created = associateUserToAccount(
      encodeBlobId(uuidBytes(OTHER_ACCOUNT_ID)),
      encodeBlobId(uuidBytes(OTHER_USER_ID)),
    );
    expect(created.account_id).toBe(encodeBlobId(uuidBytes(OTHER_ACCOUNT_ID)));
    expect(created.user_id).toBe(encodeBlobId(uuidBytes(OTHER_USER_ID)));

    const mappings = listAccountUsers();
    expect(mappings.some(m => m.user_id === created.user_id)).toBe(true);
  });
});

describe("direct-db api_keys", () => {
  const KEY_ID = "5b4a3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d";
  const TOKEN_HASH = "d0d0b0a0c0d0e0f0a0b0c0d0e0f0a0b0c0d0e0f0a0b0c0d0e0f0a0b0c0d0e0f0";

  test("creates, lists, reads and deletes an api key", () => {
    insertApiKey({
      id: KEY_ID,
      user_id: encodeBlobId(uuidBytes(USER_ID)),
      name: "Test key",
      token_hash: TOKEN_HASH,
      created_at: 1717142404,
    });

    const keys = listApiKeys();
    expect(keys).toHaveLength(1);
    expect(keys[0].id).toBe(encodeBlobId(uuidBytes(KEY_ID)));
    expect(keys[0].user_id).toBe(encodeBlobId(uuidBytes(USER_ID)));
    expect(keys[0].name).toBe("Test key");
    expect(keys[0].token_hash).toBe(TOKEN_HASH);
    expect(keys[0].created_at).toBe(1717142404);
    expect(keys[0].last_used_at).toBeNull();

    const found = findApiKey(KEY_ID);
    expect(found?.id).toBe(encodeBlobId(uuidBytes(KEY_ID)));

    updateApiKeyLastUsed(KEY_ID, 1717142500);
    expect(findApiKey(KEY_ID)?.last_used_at).toBe(1717142500);

    deleteApiKey(KEY_ID);
    expect(findApiKey(KEY_ID)).toBeNull();
    expect(listApiKeys()).toHaveLength(0);
  });

  test("finds an api key by its token hash and returns the base64 user id", () => {
    insertApiKey({
      id: KEY_ID,
      user_id: encodeBlobId(uuidBytes(USER_ID)),
      name: "Hash key",
      token_hash: TOKEN_HASH,
      created_at: 1717142404,
    });

    const found = findApiKeyByHash(TOKEN_HASH);
    expect(found?.user_id).toBe(encodeBlobId(uuidBytes(USER_ID)));
    expect(findApiKeyByHash("unknown-hash")).toBeNull();

    deleteApiKey(KEY_ID);
  });
});

describe("TrailbaseClient over direct SQLite", () => {
  test("lists and creates account users", async () => {
    const client = new TrailbaseClient();
    const created = await client.associateUserToAccount(CLIENT_ACCOUNT_ID, CLIENT_USER_ID);
    expect(created).toBeDefined();

    const users = await client.listAccountUsers();
    expect(users.some(u => u.account_id === encodeBlobId(uuidBytes(CLIENT_ACCOUNT_ID)))).toBe(true);
    expect(users.some(u => u.user_id === encodeBlobId(uuidBytes(CLIENT_USER_ID)))).toBe(true);
  });

  test("creates, lists, reads and deletes api keys", async () => {
    const client = new TrailbaseClient();
    const key = await client.createApiKey({
      id: "8a7b6c5d-4e3f-4a2b-9c8d-7e6f5a4b3c2d",
      user_id: encodeBlobId(uuidBytes(CLIENT_USER_ID)),
      name: "Client key",
      token_hash: "client-hash",
    });
    expect(key.created_at).toBeGreaterThan(0);
    expect(key.last_used_at).toBeNull();

    const keys = await client.listApiKeys(encodeBlobId(uuidBytes(CLIENT_USER_ID)));
    expect(keys).toHaveLength(1);
    expect(keys[0].token_hash).toBe("client-hash");

    const otherKeys = await client.listApiKeys(encodeBlobId(uuidBytes(OTHER_USER_ID)));
    expect(otherKeys).toHaveLength(0);

    const fetched = await client.getApiKey(key.id);
    expect(fetched.id).toBe(encodeBlobId(uuidBytes(key.id)));
    expect(fetched.user_id).toBe(encodeBlobId(uuidBytes(CLIENT_USER_ID)));

    await client.deleteApiKey(key.id);
    expect(await client.listApiKeys()).toHaveLength(0);
  });

  test("throws for a missing api key so the route can answer 404", async () => {
    const client = new TrailbaseClient();
    await expect(client.getApiKey("00000000-0000-4000-8000-000000000000")).rejects.toThrow();
  });

  test("verifies an api key hash and updates last_used_at", async () => {
    const client = new TrailbaseClient();
    await client.createApiKey({
      id: "2b1c0d9e-8f7a-4968-b5c4-3d2e1f0a9b8c",
      user_id: encodeBlobId(uuidBytes(CLIENT_USER_ID)),
      name: "Verify key",
      token_hash: "verify-hash",
    });

    const payload = await client.verifyApiKeyHash("verify-hash");
    expect(payload).toEqual({ sub: encodeBlobId(uuidBytes(CLIENT_USER_ID)) });
    expect(await client.verifyApiKeyHash("missing-hash")).toBeNull();

    await client.updateApiKeyLastUsed("2b1c0d9e-8f7a-4968-b5c4-3d2e1f0a9b8c");
    const keys = await client.listApiKeys(encodeBlobId(uuidBytes(CLIENT_USER_ID)));
    expect(keys[0].last_used_at).toBeGreaterThan(0);
  });
});

describe("trailbase record api configuration", () => {
  test("does not expose account_users and api_keys as record apis", () => {
    const config = readFileSync(join(import.meta.dir, "../../../config/config.textproto"), "utf8");
    expect(config).not.toContain("account_users");
    expect(config).not.toContain("api_keys");
    expect(config).toContain("accounts");
    expect(config).toContain("bills");
    expect(config).toContain("payments");
    expect(config).toContain("account_holidays");
  });
});
