/**
 * The household's whole record, in a form they keep.
 *
 * Everything Noticed knows about a household already leaves over the API, in
 * fragments, one screen's worth at a time. What does not exist is a way to take
 * it away — and for a product whose whole pitch is "this is the record of our
 * life together", not being able to leave with your own data is a real gap.
 *
 * Two formats, deliberately:
 *
 *   JSON   the complete record, machine-readable, lossless. Every field the
 *          database holds about this household, and nothing about anybody
 *          else's.
 *   CSV    the same captures in a spreadsheet, because the realistic use is
 *          "show this to my partner in a browser tab" or "paste it somewhere
 *          else", not "write me a parser".
 *
 * ── What is deliberately excluded ──────────────────────────────────────────
 *
 *   * Sessions, password hashes, email addresses and invitation token hashes.
 *     A data export is not a credential dump: the endpoint cannot be asked for
 *     anything that would let somebody else sign in.
 *   * Product signals. They are household-keyed and content-free, so they carry
 *     nothing exportable, and including them would make the file look more
 *     complete than it is.
 *   * Anything belonging to another household. Scoped by `requireMember`, so a
 *     guessed household id gets the same denial as everywhere else rather than
 *     an empty file that confirms the id exists.
 *
 * Retracted captures ARE included, with their `retracted_at` intact. They are
 * the record of what was noticed and then withdrawn, and silently dropping them
 * would make the export disagree with the audit trail — the same reason they are
 * retained rather than deleted in the first place.
 */

import type { Database } from "./db";
import { requireMember } from "./membership";

export type ExportFormat = "json" | "csv";

type ExportRow = Record<string, string | number | null>;

/**
 * Everything about one household, as plain rows.
 *
 * Column order is fixed here rather than inferred from `PRAGMA table_info`, so
 * the CSV shape is part of the contract: a consumer can rely on column one
 * being the capture id, and adding a column later cannot silently reorder the
 * ones before it.
 */
function readHouseholdRows(db: Database, householdId: string) {
  const items = db
    .prepare(
      `SELECT id, text, noticed_by, noticed_by_color, created_by, created_at,
              resolved, resolved_by, resolved_by_user_id, resolved_at,
              resolution_scope, carried_by_user_id, carried_at,
              retracted_at, retracted_by_user_id, client_nonce
         FROM items
        WHERE household_id = ?
        ORDER BY created_at ASC, id ASC`,
    )
    .all(householdId) as ExportRow[];

  const carries = db
    .prepare(
      `SELECT label, carried_by_user_id, carried_at, created_at
         FROM responsibility_carries
        WHERE household_id = ?
        ORDER BY label ASC`,
    )
    .all(householdId) as ExportRow[];

  // display_name and color live on the MEMBERSHIP, not on users — a person can
  // be called something different in each household they belong to, and that
  // per-household name is what the record is actually written in.
  //
  // The users table is joined for nothing here, and deliberately not joined at
  // all: `email` and `password_hash` live there, and a data export has no
  // reason to bring a credential anywhere near a file that leaves the household.
  const members = db
    .prepare(
      `SELECT user_id, role, display_name, color, created_at
         FROM household_memberships
        WHERE household_id = ?
        ORDER BY created_at ASC`,
    )
    .all(householdId) as ExportRow[];

  const household = db
    .prepare(`SELECT id, name, created_at FROM households WHERE id = ?`)
    .get(householdId) as ExportRow | undefined;

  return { household: household ?? null, members, items, carries };
}

/**
 * CSV field escaping, per RFC 4180.
 *
 * Written out rather than pulled from a library because the whole file is one
 * function: a household capture is free text written by two people in a hurry,
 * so commas, quotes and newlines are the normal case rather than the edge one.
 * A spreadsheet that silently mis-reads "School run, plus Sam's form" as two
 * columns would corrupt the record the export exists to preserve.
 */
export function csvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  // The guard that matters for CSV injection: a cell beginning =, +, - or @
  // is executed as a formula by Excel and Sheets. A household capture is user
  // input, so it gets a leading apostrophe rather than being trusted.
  const guarded = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

/**
 * Captures as CSV.
 *
 * One row per capture, including retracted ones. The header is written by hand
 * for the same reason the column order is: consumers depend on it.
 */
export function itemsToCsv(items: ExportRow[]): string {
  // Keep in step with `readHouseholdRows`: CSV is the same record as JSON,
  // just spreadsheet-shaped, so it carries the same item fields. Adding a
  // column here is the contract change; append rather than reorder.
  const columns = [
    "id",
    "text",
    "noticed_by",
    "noticed_by_color",
    "created_by",
    "created_at",
    "resolved",
    "resolved_by",
    "resolved_by_user_id",
    "resolved_at",
    "resolution_scope",
    "carried_by_user_id",
    "carried_at",
    "retracted_at",
    "retracted_by_user_id",
    "client_nonce",
  ];
  const lines = [columns.join(",")];
  for (const item of items) {
    lines.push(columns.map((column) => csvField(item[column])).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

/**
 * Build the export payload. Membership is checked FIRST, before any row is
 * read, so a non-member cannot learn anything from timing either.
 *
 * @param {"json"|"csv"} format
 */
export function buildHouseholdExport(
  db: Database,
  userId: string,
  householdId: string,
  format: ExportFormat = "json",
): { body: string; contentType: string; filename: string } {
  requireMember(db, householdId, userId);
  const { household, members, items, carries } = readHouseholdRows(db, householdId);

  // The stamp is the newest timestamp the record itself contains, not the
  // clock: two downloads of an unchanged household are then byte-identical,
  // which is what makes an export diffable, and the file says how current it is.
  const exportedAt = newestTimestamp({ household, members, items, carries });
  const filename = `noticed-household-${exportId(householdId)}.${
    format === "csv" ? "csv" : "json"
  }`;

  if (format === "csv") {
    return {
      body: itemsToCsv(items),
      contentType: "text/csv; charset=utf-8",
      filename,
    };
  }

  const payload = {
    format: "noticed-household-export",
    // A version, so a consumer can tell whether it understands the file rather
    // than guessing from which keys happen to be present.
    version: 1,
    exportedAt,
    exportedBy: userId,
    household,
    members,
    items,
    responsibilityCarries: carries,
  };
  return {
    body: JSON.stringify(payload, null, 2),
    contentType: "application/json; charset=utf-8",
    filename,
  };
}

/**
 * The newest timestamp in the exported record.
 *
 * Every table the export reads records its own `*_at` columns, so the latest
 * of them is the moment the record last changed. Using it as the export stamp
 * instead of the clock is what makes two downloads of an unchanged household
 * identical files, and what makes a diff of two exports mean "the household
 * changed" rather than "the file was downloaded twice".
 */
function newestTimestamp(parts: Array<Record<string, unknown> | Record<string, unknown>[] | null>): string {
  let newest = "";
  for (const part of parts) {
    const rows = Array.isArray(part) ? part : part ? [part] : [];
    for (const row of rows) {
      for (const [key, value] of Object.entries(row)) {
        if (key.endsWith("_at") && typeof value === "string" && value > newest) newest = value;
      }
    }
  }
  return newest || new Date().toISOString();
}

/**
 * A short, non-reversible handle for the filename.
 *
 * Not the household id: an export file leaves the household, and a filename
 * that travels is a filename that ends up in a screenshot, a support thread or
 * someone's downloads folder. The id is inside the JSON body for anyone who is
 * already entitled to it.
 */
function exportId(householdId: string): string {
  let hash = 0;
  for (const character of householdId) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return hash.toString(36);
}