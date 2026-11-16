import { createHash } from "node:crypto";

/**
 * Hash a client address for the process-local rate limiter.
 *
 * The raw address never enters a bucket key (keys are digests) and is never
 * logged. A reverse proxy in front of the app appends the address it saw to
 * `X-Forwarded-For`, so the RIGHTMOST entry is the hop the proxy observed and
 * the leftmost is whatever the caller put there. Using the rightmost entry
 * means a caller cannot mint fresh rate-limit buckets by inventing values in
 * its own header; a client behind a proxy that overwrites the header entirely
 * is simply a single entry, which is used as-is.
 *
 * The digest keeps the address out of the map key and out of diagnostics. The
 * per-IP buckets are a best-effort abuse control: the authoritative limits on
 * registration, login, invitations and password change are keyed on the
 * account, email or a global counter in the route, so a misconfigured proxy
 * cannot remove those. See docs/operations.md.
 */
export function ipFingerprint(headers: Headers): string {
  const chain = headers.get("x-forwarded-for");
  const lastHop = chain?.split(",").map((part) => part.trim()).filter(Boolean).at(-1) ?? "";
  const address = lastHop || headers.get("x-real-ip")?.trim() || "unknown";
  const digest = createHash("sha256").update(address).digest("hex").slice(0, 24);
  return `ip:${digest}`;
}
