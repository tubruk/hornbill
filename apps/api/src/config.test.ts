import { describe, expect, test } from "bun:test";
import { isLoopbackUrl } from "./config";

describe("isLoopbackUrl", () => {
  test("accepts loopback hosts", () => {
    expect(isLoopbackUrl("http://localhost:4000")).toBe(true);
    expect(isLoopbackUrl("http://127.0.0.1:4000")).toBe(true);
    expect(isLoopbackUrl("http://127.0.0.1")).toBe(true);
    expect(isLoopbackUrl("http://[::1]:4000")).toBe(true);
    expect(isLoopbackUrl("http://api.localhost:4000")).toBe(true);
  });

  test("rejects hosts that are reachable from other machines", () => {
    expect(isLoopbackUrl("http://10.0.0.5:4000")).toBe(false);
    expect(isLoopbackUrl("http://192.168.1.10:4000")).toBe(false);
    expect(isLoopbackUrl("http://trailbase:4000")).toBe(false);
    expect(isLoopbackUrl("https://db.example.com")).toBe(false);
  });

  test("rejects malformed urls", () => {
    expect(isLoopbackUrl("not-a-url")).toBe(false);
    expect(isLoopbackUrl("")).toBe(false);
  });
});
