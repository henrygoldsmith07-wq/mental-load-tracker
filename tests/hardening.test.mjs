import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function source(relativePath) {
  return readFile(path.join(appRoot, relativePath), "utf8");
}

test("study consent is explicit, persisted, and revocable", async () => {
  const consent = await import("../src/lib/studyConsent.mjs");
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  assert.equal(consent.readStudyConsent(storage), "undecided");

  consent.decideStudyConsent(storage, "granted");
  assert.equal(consent.readStudyConsent(storage), "granted");

  consent.withdrawStudyConsent(storage);
  assert.equal(consent.readStudyConsent(storage), "undecided");

  consent.decideStudyConsent(storage, "declined");
  assert.equal(consent.readStudyConsent(storage), "declined");

  // Unreadable storage degrades to undecided instead of throwing.
  const hostile = {
    getItem: () => {
      throw new Error("quota");
    },
    setItem: () => {
      throw new Error("quota");
    },
    removeItem: () => {
      throw new Error("quota");
    },
  };
  assert.equal(consent.readStudyConsent(hostile), "undecided");
});

test("the board enrols only after granted consent and forgets on leave", async () => {
  const board = await source("src/components/Board.tsx");
  assert.match(board, /readStudyConsent/);
  assert.match(board, /consentStatus !== "granted"\) return;/);
  assert.match(board, /forgetParticipantMembership/);

  // The old dead-flag read must not survive anywhere.
  assert.doesNotMatch(
    board,
    /localStorage\.getItem\("noticed\.study-consent/,
  );
});

test("monthly patterns stay hidden until the weekly check-in settles", async () => {
  const digest = await source("src/components/WeeklyDigest.tsx");
  assert.match(digest, /studyArm !== "control" && !pulsePending/);

  // The advisory wording from the old soft gate must be gone.
  assert.doesNotMatch(digest, /answer the check-in first/);
});

test("item writes are attribution-locked at the database boundary", async () => {
  const schema = await source("supabase/schema.sql");

  const insertStart = schema.indexOf('create policy "Members can insert items"');
  const updateStart = schema.indexOf('create policy "Members can update items"');
  const grantsStart = schema.indexOf("-- Table grants are least-privilege");
  assert.ok(insertStart > -1 && updateStart > insertStart && grantsStart > updateStart);

  // New inserts belong to the caller; the legacy null-creator allowance is
  // gone so anonymous-looking rows cannot be minted by browsers.
  const insertPolicy = schema.slice(insertStart, updateStart);
  assert.match(insertPolicy, /created_by = auth\.uid\(\)/);
  assert.doesNotMatch(insertPolicy, /created_by is null/);

  // Updates require creator identity in both USING and WITH CHECK.
  const updatePolicy = schema.slice(updateStart, grantsStart);
  const creatorChecks = updatePolicy.match(/created_by = auth\.uid\(\)/g) ?? [];
  assert.equal(creatorChecks.length, 2);

  // The integrity trigger owns attribution and resolution honesty.
  assert.match(schema, /items_enforce_integrity/);
  assert.match(schema, /item attribution must match your household membership/);
  assert.match(schema, /item attribution is immutable/);
  assert.match(schema, /item resolution must go through set_item_resolved/);

  const [schemaSql, migration] = await Promise.all([
    source("supabase/schema.sql"),
    source("supabase/migrations/20260820000000_secure_households.sql"),
  ]);
  assert.equal(migration, schemaSql);
});
