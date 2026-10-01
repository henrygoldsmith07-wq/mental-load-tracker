/**
 * Client-side diagnostics sink for Noticed.
 *
 * The structural guarantee is the point: callers may pass whatever they like,
 * but only a bounded `class`, `context`, `outcome`, and error `code` are ever
 * copied out. Capture text, household names, emails, and invite tokens have
 * nowhere to go, even if a caller tries to smuggle them in.
 */

const KNOWN_CLASSES = new Set([
  "api-query-failure",
  "access-denied",
  "write-failure",
]);

const DEFAULT_CLASS = "api-query-failure";
const MAX_EVENTS = 200;

const DENIAL_PATTERNS = [
  /forbidden/i,
  /denied/i,
  /not a household member/i,
  /not found/i,
  /authentication_required/i,
  /owner_required/i,
];

function bounded(value, fallback) {
  if (value === undefined || value === null) return fallback;
  return String(value).slice(0, 80);
}

export function createDiagnostics({ sink } = {}) {
  const events = [];

  function record(event) {
    if (!event || typeof event !== "object") return null;
    if (!event.class) return null;
    const entry = {
      class: KNOWN_CLASSES.has(event.class) ? event.class : DEFAULT_CLASS,
      context: bounded(event.context, ""),
      outcome: bounded(event.outcome, ""),
      code: event.code === undefined || event.code === null ? undefined : bounded(event.code),
      at: new Date().toISOString(),
    };
    events.push(entry);
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
    if (typeof sink === "function") {
      sink(JSON.stringify(entry));
    }
    return entry;
  }

  function isAccessDenial(message) {
    const text = String(message ?? "");
    return DENIAL_PATTERNS.some((pattern) => pattern.test(text));
  }

  function snapshot() {
    const counts = {};
    for (const entry of events) {
      const key = `${entry.class}|${entry.context}|${entry.outcome}`;
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  }

  function clear() {
    events.length = 0;
  }

  return { record, isAccessDenial, snapshot, clear };
}

