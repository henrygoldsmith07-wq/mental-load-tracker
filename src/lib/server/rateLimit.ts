import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { BackendError } from "./errors";

type Bucket = { count: number; resetAt: number };
const globalStore = globalThis as typeof globalThis & {
  noticedRateLimits?: Map<string, Bucket>;
};

function store() {
  if (!globalStore.noticedRateLimits) globalStore.noticedRateLimits = new Map();
  return globalStore.noticedRateLimits;
}

export function rateLimitKey(scope: string, value: string): string {
  const digest = createHash("sha256").update(value).digest("hex").slice(0, 24);
  return `${scope}:${digest}`;
}

export function requestFingerprint(request: NextRequest): string | null {
  // Forwarded IP headers are only trustworthy when the operator explicitly
  // controls the reverse proxy in front of Noticed. Otherwise a client could
  // spoof them and evade or poison an IP bucket.
  if (process.env.NOTICED_TRUST_PROXY !== "1") return null;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();
  const value = forwarded || realIp;
  return value ? rateLimitKey("ip", value) : null;
}

export function assertRateLimit(key: string, limit: number, windowMs: number, now = Date.now()) {
  const buckets = store();

  // The limiter is intentionally process-local for a single-instance SQLite
  // deployment. Opportunistically prune expired buckets so arbitrary clients
  // cannot make the map grow without bound.
  if (buckets.size > 1_000) {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(bucketKey);
    }
  }

  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  if (current.count >= limit) {
    throw new BackendError(429, "rate_limited", "Too many attempts. Please wait and try again.");
  }
  current.count += 1;
}

export function resetRateLimitsForTests() {
  store().clear();
}
