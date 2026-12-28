/**
 * Normalize a user-configured server endpoint before it is used as an address, a log detail or a
 * SecretStorage key. `https://user:token@host` embeds a credential in the URL: SecretStorage keys
 * are not encrypted, and the raw string also reaches the Output channel and error banners.
 */
export interface NormalizedEndpoint {
  /** Endpoint without userinfo; safe to log and to use as a storage key. */
  baseUrl: string;
  /** Password embedded in userinfo, used as a fallback when no password was stored explicitly. */
  password?: string;
}

/** A `%` that starts no escape is part of the password as the user wrote it. */
function decodePassword(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function normalizeEndpoint(raw: string): NormalizedEndpoint {
  try {
    const url = new URL(raw);
    const password = url.password ? decodePassword(url.password) : undefined;
    url.username = "";
    url.password = "";
    // Keep the existing shape of the setting (no trailing slash), so concrete endpoints compare
    // equal to what the managed server writes into its Connection.
    return { baseUrl: url.toString().replace(/\/$/, ""), password };
  } catch {
    // A malformed endpoint is rejected later by the HTTP client; never let its userinfo leak into
    // a key or a log line in the meantime.
    return { baseUrl: raw.replace(/\/\/[^/@]*@/, "//***@") };
  }
}

/**
 * True when a password sent to `baseUrl` would cross the network in clear text: plain `http:` to a
 * host that is not loopback. The extension sends the password as HTTP Basic auth on every request.
 */
export function isInsecureEndpoint(baseUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const loopback = host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host);
  return !loopback;
}
