import { describe, expect, it } from "vitest";
import { isInsecureEndpoint, normalizeEndpoint } from "../../src/server/endpoint";

describe("external endpoint normalization", () => {
  it("strips userinfo and keeps it as a password fallback", () => {
    const normalized = normalizeEndpoint("https://user:my-secret@opencode.example.com:8443/api/");
    expect(normalized.baseUrl).toBe("https://opencode.example.com:8443/api");
    expect(normalized.baseUrl).not.toContain("my-secret");
    expect(normalized.password).toBe("my-secret");
  });

  it("accepts a password with a percent sign written as it is", () => {
    expect(normalizeEndpoint("http://user:50%off@localhost:4096")).toEqual({ baseUrl: "http://localhost:4096", password: "50%off" });
  });

  it("leaves a plain endpoint untouched", () => {
    expect(normalizeEndpoint("http://127.0.0.1:4096")).toEqual({ baseUrl: "http://127.0.0.1:4096", password: undefined });
  });

  it("redacts userinfo even when the URL cannot be parsed", () => {
    const normalized = normalizeEndpoint("not a url://user:token@host");
    expect(normalized.baseUrl).not.toContain("token");
  });
});

describe("insecure endpoint detection", () => {
  it("flags plain http to a remote host", () => {
    expect(isInsecureEndpoint("http://opencode.example.com:4096")).toBe(true);
    expect(isInsecureEndpoint("http://192.168.1.20:4096")).toBe(true);
  });

  it("accepts https and loopback hosts", () => {
    expect(isInsecureEndpoint("https://opencode.example.com")).toBe(false);
    expect(isInsecureEndpoint("http://127.0.0.1:4096")).toBe(false);
    expect(isInsecureEndpoint("http://localhost:4096")).toBe(false);
    expect(isInsecureEndpoint("http://app.localhost:4096")).toBe(false);
    expect(isInsecureEndpoint("http://[::1]:4096")).toBe(false);
  });

  it("does not flag an unparsable endpoint", () => {
    expect(isInsecureEndpoint("not a url")).toBe(false);
  });
});
