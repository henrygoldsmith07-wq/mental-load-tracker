import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { BackendError } from "./errors";
import { ipFingerprint } from "./ipFingerprint";

type Bucket = { count: number; resetAt: number };

/** Beyond this many keys, the oldest insertion is evicted regardless of expiry. */
const MAX_BUCKETS = 2_000;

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

export function requestFingerprint(request: NextRequest): string {
  return ipFingerprint(request.headers);
}

export function assertRateLimit(key: string, limit: number, windowMs: number, now = Date.now()) {
  const buckets = store();

  // Process-local for a single-instance SQLite deployment. Expired buckets are
  // pruned opportunistically; the hard cap also bounds memory when a caller
  // sends a stream of distinct keys inside one window, none of which are
  // expired and which a prune-only sweep would never remove.
  if (buckets.size > 1_000) {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(bucketKey);
    }
  }
  while (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next();
    if (oldest.done) break;
    buckets.delete(oldest.value);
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

export function rateLimiterSizeForTests() {
  return store().size;
}
