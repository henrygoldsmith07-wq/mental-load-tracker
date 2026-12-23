import { assert } from "./errors";

/**
 * Input validation shared by every domain module, so a rule is written once
 * and cannot drift apart between two call sites.
 */

const COLOR = /^#[0-9a-f]{6}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Capture text is one short sentence. Longer is rejected, never truncated. */
export const ITEM_TEXT_MAX = 280;
/** Bound for the per-user client nonce that makes offline retries idempotent. */
export const NONCE_MAX = 100;
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;
export const EMAIL_MAX = 254;
export const DISPLAY_NAME_MAX = 30;
/** Audit detail is stored as JSON; keep it small enough to stay reviewable. */
export const AUDIT_DETAIL_MAX = 512;
/** Defence in depth against an oversized body reaching a handler. */
export const REQUEST_BODY_MAX = 16 * 1024;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && COLOR.test(value);
}

export function requireEmail(value: unknown): string {
  assert(
    typeof value === "string" && EMAIL.test(value.trim()) && value.length <= EMAIL_MAX,
    400,
    "invalid_email",
    "Enter a valid email address",
  );
  return value.trim().toLowerCase();
}

export function requirePassword(value: unknown): string {
  assert(
    typeof value === "string" && value.length >= PASSWORD_MIN && value.length <= PASSWORD_MAX,
    400,
    "invalid_password",
    `Password must be between ${PASSWORD_MIN} and ${PASSWORD_MAX} characters`,
  );
  return value;
}

export function requireIdentity(displayName: unknown, color: unknown) {
  assert(
    typeof displayName === "string" &&
      displayName.trim().length >= 1 &&
      displayName.trim().length <= DISPLAY_NAME_MAX,
    400,
    "invalid_display_name",
    `Display name must be between 1 and ${DISPLAY_NAME_MAX} characters`,
  );
  assert(
    typeof color === "string" && COLOR.test(color),
    400,
    "invalid_color",
    "Color must be a six-digit hex color",
  );
  return { displayName: displayName.trim(), color };
}

export function requireItemText(value: unknown): string {
  assert(
    typeof value === "string" &&
      value.trim().length >= 1 &&
      value.trim().length <= ITEM_TEXT_MAX,
    400,
    "invalid_item",
    `Item text must be between 1 and ${ITEM_TEXT_MAX} characters`,
  );
  return value.trim();
}

export function optionalNonce(value: unknown): string | null {
  assert(
    value === null ||
      value === undefined ||
      (typeof value === "string" && value.length <= NONCE_MAX),
    400,
    "invalid_nonce",
    "Client nonce is invalid",
  );
  // An empty or whitespace-only string is not a nonce. Treating it as one made
  // every capture sent with `clientNonce: ""` share a single idempotency key:
  // the first was stored with `client_nonce = ''`, and every later capture
  // returned that first row instead of being saved. Absent is the honest
  // reading, and it keeps the retry contract for real nonces intact.
  if (typeof value !== "string") return null;
  return value.trim().length > 0 ? value : null;
}
