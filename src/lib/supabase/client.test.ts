import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock environment variables
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test-project.supabase.co");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");

describe("createBrowserClient", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("should create a Supabase client with correct URL and key", async () => {
    const { createClient } = await import("./client");
    const client = createClient();

    expect(client).toBeDefined();
    expect(client.auth).toBeDefined();
  });

  it("should return the same client instance when called multiple times (singleton)", async () => {
    const { createClient } = await import("./client");
    const client1 = createClient();
    const client2 = createClient();

    expect(client1).toBe(client2);
  });

  it("should throw error when environment variables are missing", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");

    vi.resetModules();

    const { createClient } = await import("./client");
    expect(() => createClient()).toThrow(
      "Missing Supabase environment variables"
    );
  });
});
