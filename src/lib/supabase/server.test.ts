import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock next/headers
vi.mock("next/headers", () => ({
  cookies: vi.fn(() =>
    Promise.resolve({
      get: vi.fn((name: string) => ({ name, value: "test-cookie-value" })),
      getAll: vi.fn(() => []),
      set: vi.fn(),
    })
  ),
}));

// Mock environment variables
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test-project.supabase.co");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");

describe("createServerClient", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("should create a Supabase server client", async () => {
    const { createClient } = await import("./server");
    const client = await createClient();

    expect(client).toBeDefined();
    expect(client.auth).toBeDefined();
  });

  it("should create a new client instance on each call (not singleton)", async () => {
    const { createClient } = await import("./server");
    const client1 = await createClient();
    const client2 = await createClient();

    // Server clients should be created fresh for each request
    expect(client1).not.toBe(client2);
  });
});
