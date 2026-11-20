import { describe, it, expect, beforeEach, afterEach, afterAll, mock } from "bun:test";
import { existsSync, unlinkSync, mkdirSync, writeFileSync, mkdtempSync, rmSync, statSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Isolate tests config directory so it doesn't delete or override the user's actual config
const tempConfigDir = mkdtempSync(join(tmpdir(), "hornbill-test-"));
process.env.XDG_CONFIG_HOME = tempConfigDir;

afterAll(() => {
  try {
    rmSync(tempConfigDir, { recursive: true, force: true });
  } catch (err) {
    console.error("Failed to clean up temp config dir:", err);
  }
});

import { resolveConfig, loadConfig, saveConfig, getConfigPath, getConfigDir } from "./config";
import { checkStatus, checkAuth, listBills, listPayments, payPayment, login, createApiKey, listAccounts, createBill, updatePayment, createPayment, updateBill, getAccount, createAccount, updateAccount, deleteAccount, exportAccount, importAccount, getBill, deleteBill, getPayment, deletePayment } from "./api";
import type { Bill, Payment, Account, ExportPayload } from "@hornbill/core";

// Helper to set mock fetch without TypeScript typing errors or any keyword
function setMockFetch(fn: (input: unknown, init?: unknown) => Promise<Response>): void {
  global.fetch = fn as unknown as typeof fetch;
}

describe("CLI Config", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    // Clear config environment variables
    delete process.env.HORNBILL_API_URL;
    delete process.env.HORNBILL_API_KEY;
    
    // Clean up config file if exists
    const path = getConfigPath();
    if (existsSync(path)) {
      unlinkSync(path);
    }
  });

  afterEach(() => {
    // Restore environment variables
    process.env = { ...originalEnv };
    const path = getConfigPath();
    if (existsSync(path)) {
      unlinkSync(path);
    }
  });

  it("should load empty config if file doesn't exist", () => {
    const config = loadConfig();
    expect(config).toEqual({});
  });

  it("should load empty config if file contains invalid JSON", () => {
    const path = getConfigPath();
    const configDir = getConfigDir();
    if (!existsSync(configDir)) {
      mkdirSync(configDir, { recursive: true });
    }
    writeFileSync(path, "invalid-json-content", "utf-8");
    const config = loadConfig();
    expect(config).toEqual({});
  });

  it("should save and load config values", () => {
    const testConfig = { url: "http://test-server:1234", key: "hb_pat_test123" };
    saveConfig(testConfig);

    const loaded = loadConfig();
    expect(loaded).toEqual(testConfig);
  });

  it("should resolve config using priority: CLI options > Env > File > Default", () => {
    // 1. Default fallback
    let resolved = resolveConfig({});
    expect(resolved.url).toBe("http://localhost:3000");
    expect(resolved.key).toBe("");

    // 2. File config fallback
    saveConfig({ url: "http://from-file:3000", key: "key-from-file" });
    resolved = resolveConfig({});
    expect(resolved.url).toBe("http://from-file:3000");
    expect(resolved.key).toBe("key-from-file");

    // 3. Environment variable override
    process.env.HORNBILL_API_URL = "http://from-env:3000";
    process.env.HORNBILL_API_KEY = "key-from-env";
    resolved = resolveConfig({});
    expect(resolved.url).toBe("http://from-env:3000");
    expect(resolved.key).toBe("key-from-env");

    // 4. CLI Option override (highest priority)
    resolved = resolveConfig({ url: "http://from-cli:3000", key: "key-from-cli" });
    expect(resolved.url).toBe("http://from-cli:3000");
    expect(resolved.key).toBe("key-from-cli");
  });
});

describe("CLI Config Permissions", () => {
  const originalXdgConfigHome = process.env.XDG_CONFIG_HOME;
  let permissionsTempDir = "";

  beforeEach(() => {
    // Dedicated config home so the real user config is never touched
    permissionsTempDir = mkdtempSync(join(tmpdir(), "hornbill-perms-test-"));
    process.env.XDG_CONFIG_HOME = permissionsTempDir;
  });

  afterEach(() => {
    process.env.XDG_CONFIG_HOME = originalXdgConfigHome;
    if (permissionsTempDir) {
      rmSync(permissionsTempDir, { recursive: true, force: true });
      permissionsTempDir = "";
    }
  });

  it.skipIf(process.platform === "win32")("should create the config dir and file with owner-only permissions", () => {
    saveConfig({ url: "http://perm-server:1234", key: "hb_pat_perm" });

    expect(statSync(getConfigDir()).mode & 0o777).toBe(0o700);
    expect(statSync(getConfigPath()).mode & 0o777).toBe(0o600);
  });

  it.skipIf(process.platform === "win32")("should tighten permissions of an existing world-readable config", () => {
    const configDir = getConfigDir();
    mkdirSync(configDir, { recursive: true });
    chmodSync(configDir, 0o755);
    writeFileSync(getConfigPath(), JSON.stringify({ key: "hb_pat_perm" }), {
      encoding: "utf-8",
      mode: 0o644,
    });
    chmodSync(getConfigPath(), 0o644);

    expect(statSync(getConfigPath()).mode & 0o777).toBe(0o644);

    saveConfig({ url: "http://perm-server:1234", key: "hb_pat_perm" });

    expect(statSync(getConfigPath()).mode & 0o777).toBe(0o600);
    expect(statSync(configDir).mode & 0o777).toBe(0o700);
  });
});

describe("CLI API Client", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("should successfully retrieve server status", async () => {
    const mockStatus = { status: "ok", registration_enabled: true };
    
    setMockFetch(
      mock(() => {
        return Promise.resolve(
          new Response(JSON.stringify(mockStatus), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const status = await checkStatus("http://mock-server");
    expect(status).toEqual(mockStatus);
  });

  it("should check authorization and return true if successful", async () => {
    setMockFetch(
      mock(() => {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const isAuthed = await checkAuth("http://mock-server", "hb_pat_123");
    expect(isAuthed).toBe(true);
  });

  it("should check authorization and return false if 401 Unauthorized", async () => {
    setMockFetch(
      mock(() => {
        return Promise.resolve(
          new Response(JSON.stringify({ error: "Unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const isAuthed = await checkAuth("http://mock-server", "hb_pat_invalid");
    expect(isAuthed).toBe(false);
  });

  it("should throw APIError for other error statuses", async () => {
    setMockFetch(
      mock(() => {
        return Promise.resolve(
          new Response(JSON.stringify({ error: "Internal Server Error" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    expect(checkAuth("http://mock-server", "hb_pat_error")).rejects.toThrow(
      "Internal Server Error"
    );
  });

  it("should fetch active bills list", async () => {
    const mockBills: Bill[] = [
      {
        id: "bill-1",
        account_id: "acc-1",
        name: "Netflix",
        currency: "USD",
        amount_cents: 1599,
        active: true,
        start_date: "2026-06-01",
        recurrence: { type: "monthly", monthly: { day: 1 } },
        created_at: 1717142404,
        updated_at: 1717142404,
      },
    ];

    setMockFetch(
      mock(() => {
        return Promise.resolve(
          new Response(JSON.stringify(mockBills), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const bills = await listBills("http://mock-server", "hb_pat_123");
    expect(bills).toEqual(mockBills);
  });

  it("should fetch payments list with billId option", async () => {
    const mockPayments: Payment[] = [
      {
        id: "payment-1",
        bill_id: "bill-1",
        due_date: "2026-06-01",
        amount_cents: 1599,
        paid_at: null,
        created_at: 1717142404,
        updated_at: 1717142404,
      },
    ];

    let calledUrl = "";
    setMockFetch(
      mock((url) => {
        calledUrl = (url as string | URL).toString();
        return Promise.resolve(
          new Response(JSON.stringify(mockPayments), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const payments = await listPayments("http://mock-server", "hb_pat_123", { billId: "bill-1" });
    expect(payments).toEqual(mockPayments);
    expect(calledUrl).toContain("billId=bill-1");
  });

  it("should pay payment cycle successfully", async () => {
    const mockUpdatedPayment: Payment = {
      id: "payment-1",
      bill_id: "bill-1",
      due_date: "2026-06-01",
      amount_cents: 1599,
      paid_at: 1717142500,
      created_at: 1717142404,
      updated_at: 1717142404,
    };

    let calledBody = "";
    setMockFetch(
      mock((_, init) => {
        calledBody = (init as RequestInit)?.body?.toString() || "";
        return Promise.resolve(
          new Response(JSON.stringify(mockUpdatedPayment), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await payPayment("http://mock-server", "hb_pat_123", "payment-1", {
      paidAt: "2026-06-01T10:00:00Z",
      amountCents: 1599,
    });
    
    expect(result).toEqual(mockUpdatedPayment);
    expect(calledBody).toContain("paid_at");
    expect(calledBody).toContain("amount_cents");
  });

  it("should successfully log in", async () => {
    const mockAuthResult = { auth_token: "jwt-token-abc", csrf_token: "csrf-token-xyz" };
    let calledBody = "";
    
    setMockFetch(
      mock((_, init) => {
        calledBody = (init as RequestInit)?.body?.toString() || "";
        return Promise.resolve(
          new Response(JSON.stringify(mockAuthResult), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await login("http://mock-server", "test@example.com", "mypassword");
    expect(result).toEqual(mockAuthResult);
    expect(calledBody).toContain("test@example.com");
    expect(calledBody).toContain("mypassword");
  });

  it("should successfully create an API key", async () => {
    const mockKeyResult = {
      id: "key-1",
      user_id: "user-1",
      name: "hornbill-cli@test",
      token: "hb_pat_token123",
    };
    
    let calledHeader = "";
    let calledBody = "";
    setMockFetch(
      mock((_, init) => {
        const headers = (init as RequestInit)?.headers as Headers;
        calledHeader = (headers && "get" in headers ? headers.get("Authorization") : "") || "";
        calledBody = (init as RequestInit)?.body?.toString() || "";
        return Promise.resolve(
          new Response(JSON.stringify(mockKeyResult), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await createApiKey("http://mock-server", "jwt-token-abc", "hornbill-cli@test");
    expect(result).toEqual(mockKeyResult);
    expect(calledHeader).toBe("Bearer jwt-token-abc");
    expect(calledBody).toContain("hornbill-cli@test");
  });

  it("should list accounts", async () => {
    const mockAccounts: Account[] = [
      {
        id: "acc-1",
        name: "Primary Wallet",
        upcoming_threshold_days: 7,
        currencies: ["USD"],
        default_currency: "USD",
        archived: false,
        notification_provider: { type: "console", config: {} },
        notification_reminder: { enabled: false, days_before_due: 3, time: "09:00", timezone: "UTC", last_reminded_date: null },
        created_at: 1717142404,
        updated_at: 1717142404,
      },
    ];

    setMockFetch(
      mock(() => {
        return Promise.resolve(
          new Response(JSON.stringify(mockAccounts), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await listAccounts("http://mock-server", "hb_pat_123");
    expect(result).toEqual(mockAccounts);
  });

  it("should create a bill", async () => {
    const mockCreatedBill: Bill = {
      id: "bill-1",
      account_id: "acc-1",
      name: "Netflix",
      currency: "USD",
      amount_cents: 1599,
      active: true,
      start_date: "2026-06-01",
      recurrence: { type: "monthly", monthly: { day: 1 } },
      created_at: 1717142404,
      updated_at: 1717142404,
    };

    let calledBody = "";
    setMockFetch(
      mock((_, init) => {
        calledBody = (init as RequestInit)?.body?.toString() || "";
        return Promise.resolve(
          new Response(JSON.stringify(mockCreatedBill), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await createBill("http://mock-server", "hb_pat_123", { name: "Netflix" });
    expect(result).toEqual(mockCreatedBill);
    expect(calledBody).toContain("Netflix");
  });

  it("should update a payment", async () => {
    const mockUpdatedPayment: Payment = {
      id: "payment-1",
      bill_id: "bill-1",
      due_date: "2026-06-15",
      amount_cents: 1599,
      paid_at: null,
      created_at: 1717142404,
      updated_at: 1717142404,
    };

    let calledBody = "";
    setMockFetch(
      mock((_, init) => {
        calledBody = (init as RequestInit)?.body?.toString() || "";
        return Promise.resolve(
          new Response(JSON.stringify(mockUpdatedPayment), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await updatePayment("http://mock-server", "hb_pat_123", "payment-1", { due_date: "2026-06-15" });
    expect(result).toEqual(mockUpdatedPayment);
    expect(calledBody).toContain("2026-06-15");
  });

  it("should update a bill", async () => {
    const mockUpdatedBill: Bill = {
      id: "bill-1",
      account_id: "acc-1",
      name: "Netflix Premium",
      currency: "USD",
      amount_cents: 1999,
      active: false,
      start_date: "2026-06-01",
      recurrence: { type: "monthly", monthly: { day: 15 } },
      created_at: 1717142404,
      updated_at: 1717228804,
    };

    let calledUrl = "";
    let calledMethod = "";
    let calledBody = "";
    setMockFetch(
      mock((input, init) => {
        calledUrl = input as string;
        calledMethod = (init as RequestInit)?.method || "GET";
        calledBody = (init as RequestInit)?.body?.toString() || "";
        return Promise.resolve(
          new Response(JSON.stringify(mockUpdatedBill), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await updateBill("http://mock-server", "hb_pat_123", "bill-1", {
      name: "Netflix Premium",
      amount_cents: 1999,
      active: false,
    });
    expect(result).toEqual(mockUpdatedBill);
    expect(calledUrl).toContain("/api/v1/bills/bill-1");
    expect(calledMethod).toBe("PATCH");
    expect(calledBody).toContain("Netflix Premium");
    expect(calledBody).toContain("1999");
    expect(calledBody).toContain("\"active\":false");
  });

  it("should create a payment", async () => {
    const mockCreatedPayment: Payment = {
      id: "payment-1",
      bill_id: "bill-1",
      due_date: "2026-06-01",
      amount_cents: 1599,
      paid_at: null,
      created_at: 1717142404,
      updated_at: 1717142404,
    };

    let calledBody = "";
    setMockFetch(
      mock((_, init) => {
        calledBody = (init as RequestInit)?.body?.toString() || "";
        return Promise.resolve(
          new Response(JSON.stringify(mockCreatedPayment), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await createPayment("http://mock-server", "hb_pat_123", { bill_id: "bill-1", amount_cents: 1599, due_date: "2026-06-01" });
    expect(result).toEqual(mockCreatedPayment);
    expect(calledBody).toContain("bill-1");
  });

  it("should get an account", async () => {
    const mockAccount: Account = {
      id: "acc-1",
      name: "Primary Wallet",
      upcoming_threshold_days: 7,
      currencies: ["USD"],
      default_currency: "USD",
      archived: false,
      notification_provider: { type: "console", config: {} },
      notification_reminder: { enabled: false, days_before_due: 3, time: "09:00", timezone: "UTC", last_reminded_date: null },
      created_at: 1717142404,
      updated_at: 1717142404,
    };

    setMockFetch(
      mock(() => {
        return Promise.resolve(
          new Response(JSON.stringify(mockAccount), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await getAccount("http://mock-server", "hb_pat_123", "acc-1");
    expect(result).toEqual(mockAccount);
  });

  it("should create an account", async () => {
    const mockCreatedAccount: Account = {
      id: "acc-1",
      name: "New Wallet",
      upcoming_threshold_days: 7,
      currencies: ["USD"],
      default_currency: "USD",
      archived: false,
      notification_provider: { type: "console", config: {} },
      notification_reminder: { enabled: false, days_before_due: 3, time: "09:00", timezone: "UTC", last_reminded_date: null },
      created_at: 1717142404,
      updated_at: 1717142404,
    };

    let calledBody = "";
    setMockFetch(
      mock((_, init) => {
        calledBody = (init as RequestInit)?.body?.toString() || "";
        return Promise.resolve(
          new Response(JSON.stringify(mockCreatedAccount), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await createAccount("http://mock-server", "hb_pat_123", { name: "New Wallet" });
    expect(result).toEqual(mockCreatedAccount);
    expect(calledBody).toContain("New Wallet");
  });

  it("should update an account", async () => {
    const mockUpdatedAccount: Account = {
      id: "acc-1",
      name: "Updated Wallet",
      upcoming_threshold_days: 7,
      currencies: ["USD"],
      default_currency: "USD",
      archived: true,
      notification_provider: { type: "console", config: {} },
      notification_reminder: { enabled: false, days_before_due: 3, time: "09:00", timezone: "UTC", last_reminded_date: null },
      created_at: 1717142404,
      updated_at: 1717142404,
    };

    let calledBody = "";
    setMockFetch(
      mock((_, init) => {
        calledBody = (init as RequestInit)?.body?.toString() || "";
        return Promise.resolve(
          new Response(JSON.stringify(mockUpdatedAccount), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await updateAccount("http://mock-server", "hb_pat_123", "acc-1", { name: "Updated Wallet", archived: true });
    expect(result).toEqual(mockUpdatedAccount);
    expect(calledBody).toContain("Updated Wallet");
    expect(calledBody).toContain("true");
  });

  it("should delete an account", async () => {
    let calledUrl = "";
    let calledMethod = "";
    setMockFetch(
      mock((url, init) => {
        calledUrl = url as string;
        calledMethod = (init as RequestInit)?.method || "GET";
        return Promise.resolve(
          new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await deleteAccount("http://mock-server", "hb_pat_123", "acc-1");
    expect(result).toEqual({ success: true });
    expect(calledUrl).toContain("/api/v1/accounts/acc-1");
    expect(calledMethod).toBe("DELETE");
  });

  it("should export an account backup", async () => {
    const mockBackup = {
      version: 1,
      exported_at: 1717142500,
      account: {
        id: "acc-1",
        name: "Primary Wallet",
        upcoming_threshold_days: 7,
        currencies: ["USD"],
        default_currency: "USD",
        archived: false,
        notification_provider: { type: "console", config: {} },
        notification_reminder: { enabled: false, days_before_due: 3, time: "09:00", timezone: "UTC", last_reminded_date: null },
        created_at: 1717142404,
        updated_at: 1717142404,
      },
      bills: [],
      payments: [],
    };

    let calledUrl = "";
    setMockFetch(
      mock((url) => {
        calledUrl = url as string;
        return Promise.resolve(
          new Response(JSON.stringify(mockBackup), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await exportAccount("http://mock-server", "hb_pat_123", "acc-1");
    expect(result).toEqual(mockBackup as unknown as ExportPayload);
    expect(calledUrl).toContain("/api/v1/accounts/acc-1/export");
  });

  it("should import an account backup", async () => {
    const mockAccount: Account = {
      id: "acc-1",
      name: "Primary Wallet",
      upcoming_threshold_days: 7,
      currencies: ["USD"],
      default_currency: "USD",
      archived: false,
      notification_provider: { type: "console", config: {} },
      notification_reminder: { enabled: false, days_before_due: 3, time: "09:00", timezone: "UTC", last_reminded_date: null },
      created_at: 1717142404,
      updated_at: 1717142404,
    };

    const mockBackup = {
      version: 1,
      exported_at: 1717142500,
      account: mockAccount,
      bills: [],
      payments: [],
    };

    let calledUrl = "";
    let calledBody = "";
    setMockFetch(
      mock((url, init) => {
        calledUrl = url as string;
        calledBody = (init as RequestInit)?.body?.toString() || "";
        return Promise.resolve(
          new Response(JSON.stringify(mockAccount), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await importAccount("http://mock-server", "hb_pat_123", mockBackup as unknown as ExportPayload, true);
    expect(result).toEqual(mockAccount);
    expect(calledUrl).toContain("/api/v1/accounts/import?regenerate_ids=true");
    expect(calledBody).toContain("exported_at");
  });

  it("should get a bill", async () => {
    const mockBill: Bill & { payments: Payment[] } = {
      id: "bill-1",
      account_id: "acc-1",
      name: "Netflix",
      currency: "USD",
      amount_cents: 1599,
      active: true,
      start_date: "2026-06-01",
      recurrence: { type: "monthly", monthly: { day: 1 } },
      created_at: 1717142404,
      updated_at: 1717142404,
      payments: [],
    };

    setMockFetch(
      mock(() => {
        return Promise.resolve(
          new Response(JSON.stringify(mockBill), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await getBill("http://mock-server", "hb_pat_123", "bill-1");
    expect(result).toEqual(mockBill);
  });

  it("should delete a bill", async () => {
    let calledUrl = "";
    let calledMethod = "";
    setMockFetch(
      mock((url, init) => {
        calledUrl = url as string;
        calledMethod = (init as RequestInit)?.method || "GET";
        return Promise.resolve(
          new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await deleteBill("http://mock-server", "hb_pat_123", "bill-1");
    expect(result).toEqual({ success: true });
    expect(calledUrl).toContain("/api/v1/bills/bill-1");
    expect(calledMethod).toBe("DELETE");
  });

  it("should get a payment", async () => {
    const mockPayment: Payment = {
      id: "payment-1",
      bill_id: "bill-1",
      due_date: "2026-06-01",
      amount_cents: 1599,
      paid_at: null,
      created_at: 1717142404,
      updated_at: 1717142404,
    };

    setMockFetch(
      mock(() => {
        return Promise.resolve(
          new Response(JSON.stringify(mockPayment), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await getPayment("http://mock-server", "hb_pat_123", "payment-1");
    expect(result).toEqual(mockPayment);
  });

  it("should delete a payment", async () => {
    let calledUrl = "";
    let calledMethod = "";
    setMockFetch(
      mock((url, init) => {
        calledUrl = url as string;
        calledMethod = (init as RequestInit)?.method || "GET";
        return Promise.resolve(
          new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      })
    );

    const result = await deletePayment("http://mock-server", "hb_pat_123", "payment-1");
    expect(result).toEqual({ success: true });
    expect(calledUrl).toContain("/api/v1/payments/payment-1");
    expect(calledMethod).toBe("DELETE");
  });
});


