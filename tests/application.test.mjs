import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function source(relativePath) {
  return readFile(path.join(appRoot, relativePath), "utf8");
}

/**
 * Concatenated contents of the server service layer.
 *
 * The service layer is split into focused domain modules (auth, households,
 * invitations, items, audit, study, membership, validation, recovery) behind
 * a barrel. These tests assert invariants that hold across the whole layer
 * rather than in one file, so they read the layer as a unit. That keeps them
 * honest through future refactors instead of pinning them to a filename.
 */
async function serverLayer() {
  const files = [
    "src/lib/server/auth.ts",
    "src/lib/server/households.ts",
    "src/lib/server/invitations.ts",
    "src/lib/server/items.ts",
    "src/lib/server/audit.ts",
    "src/lib/server/auditLog.ts",
    "src/lib/server/study.ts",
    "src/lib/server/membership.ts",
    "src/lib/server/validation.ts",
    "src/lib/server/recovery.ts",
  ];
  const parts = await Promise.all(files.map((file) => source(file)));
  return parts.join("\n");
}

test("the browser does not carry the old household-code authorization model", async () => {
  const [page, board, household, identity] = await Promise.all([
    source("src/app/page.tsx"),
    source("src/components/Board.tsx"),
    source("src/lib/household.ts"),
    readFile(path.join(appRoot, "src/lib/identity.ts"), "utf8").catch(() => ""),
  ]);

  assert.doesNotMatch(page, /useStoredIdentity|householdCode|joinCode/);
  assert.doesNotMatch(board, /household code|useStoredIdentity/iu);
  assert.doesNotMatch(household, /from\("households"\).*\.eq\("code"/su);
  assert.equal(identity, "", "the deleted local identity module must stay deleted");
});

test("item writes use the membership-aware local backend", async () => {
  const [items, backend, route] = await Promise.all([
    source("src/lib/items.ts"),
    serverLayer(),
    source("src/app/api/[...path]/route.ts"),
  ]);
  assert.match(items, /\/api\/households\/\$\{householdId\}\/items/);
  assert.match(items, /\/api\/items\/\$\{id\}\/resolved/);
  assert.match(items, /\/api\/items\/\$\{id\}\/attribution/);
  assert.match(backend, /requireMember\(db, householdId, userId\)/);
  assert.match(route, /createItem\(db, user\.id/);
  assert.match(route, /setItemResolved\(db, user\.id/);
  assert.doesNotMatch(items, /supabase/iu);
});

test("the client only receives a raw invitation token at creation time", async () => {
  const household = await source("src/lib/household.ts");
  const invitePanel = await source("src/components/InvitePanel.tsx");
  const [backend, schema] = await Promise.all([
    serverLayer(),
    source("backend/migrations/001_initial.sql"),
  ]);

  assert.match(household, /\/invitations/);
  assert.match(invitePanel, /invite=.*encodeURIComponent/);
  assert.match(schema, /token_hash TEXT NOT NULL UNIQUE/i);
  assert.match(backend, /sha256\(token\)/);
  assert.doesNotMatch(schema, /\btoken TEXT\b/i);
});

test("a failed invitation sign-up keeps the household intent", async () => {
  const [auth, page] = await Promise.all([
    source("src/components/AuthForm.tsx"),
    source("src/app/page.tsx"),
  ]);

  // The account is already created when a join fails. If the failure drops
  // the intent, OnboardingForm reopens in "start" mode and the only remaining
  // path is creating a household — a one-way door for someone who wanted to
  // join their partner.
  assert.match(auth, /phase: "failed"; intent: HouseholdIntent/);
  assert.equal((auth.match(/phase: "failed",\s*intent,/g) ?? []).length, 3);
  assert.match(page, /firstRun\.phase === "deferred" \|\| firstRun\.phase === "failed"/);
});

test("claiming a standing responsibility keeps focus and announces the change", async () => {
  const [drift, unpicked, board, items] = await Promise.all([
    source("src/components/ResponsibilityDrift.tsx"),
    source("src/components/UnpickedPanel.tsx"),
    source("src/components/Board.tsx"),
    source("src/lib/items.ts"),
  ]);
  for (const panel of [drift, unpicked]) {
    assert.match(panel, /headingRef\.current\?\.focus\(\)/);
    assert.match(panel, /onAnnounce\?\.\(`You have got this:/);
    assert.match(panel, /aria-label=\{`I have got this:/);
    assert.match(panel, /min-h-11/);
  }
  assert.ok((board.match(/onAnnounce=\{announce\}/g) ?? []).length >= 2);
  // Both carry writers report success so the panel only moves focus and
  // announces a claim the server actually saved.
  assert.equal((items.match(/async \(id: string, carrying: boolean\): Promise<boolean>/g) ?? []).length, 1);
  assert.match(items, /async \(label: string, carrying: boolean\): Promise<boolean>/);
});

test("the unpicked panel reads the same standing carries as the feed and the review", async () => {
  const [board, panel] = await Promise.all([
    source("src/components/Board.tsx"),
    source("src/components/UnpickedPanel.tsx"),
  ]);
  // A row covered by a standing responsibility is held, not unpicked. The
  // feed and the review already read the carries; the panel must too, or one
  // screen says "nobody's picked up yet" about an arrangement the panel above
  // says somebody has got.
  assert.match(board, /<UnpickedPanel[\s\S]*?carries=\{responsibilityCarries\}[\s\S]*?\/>/);
  assert.match(panel, /buildUnpicked\(items, gate, now, carries\)/);
});

test("no dark-mode surface resolves to the light-theme accent token", async () => {
  // globals.css maps --color-zinc-900 to --accent, which FLIPS to near-white
  // in dark mode. Using dark:bg-zinc-900 therefore painted cards white with
  // grey text. Surfaces must use zinc-950 (--surface) instead.
  const files = await Promise.all(
    [
      "Board.tsx", "AuthForm.tsx", "OnboardingForm.tsx", "InvitePanel.tsx",
      "InvisibleWorkMemory.tsx", "HouseholdSettings.tsx", "UnpickedPanel.tsx",
      "ResponsibilityDrift.tsx", "LongitudinalNoticeBalance.tsx", "LoadKinds.tsx",
      "ItemsFeed.tsx",
    ].map((name) => source(`src/components/${name}`)),
  );
  for (const file of files) {
    assert.doesNotMatch(file, /dark:bg-zinc-900/);
  }
});

test("the check-in's only controls are labelled once and thumb-sized", async () => {
  const pulse = await source("src/components/ReviewPulse.tsx");
  // The fieldset legend already says the question; repeating it in every
  // option's aria-label announced it twice.
  assert.doesNotMatch(pulse, /aria-label=\{`\$\{question\.text\}/);
  assert.match(pulse, /aria-label=\{label\}/);
  // Both controls that can appear only on the quiz/summary paths escape the
  // touch-target e2e fixture, so assert their size here.
  assert.match(pulse, /onClick=\{\(\) => setQuizAnswered\(true\)\}[\s\S]{0,120}min-h-11/);
  assert.match(pulse, /onClick=\{copyHistory\}[\s\S]{0,120}min-h-11/);
});

test("the review's two headline sentences are legible in the light theme", async () => {
  const [review, css] = await Promise.all([
    source("src/components/WeeklyReview.tsx"),
    source("src/app/globals.css"),
  ]);
  // zinc-800 is aliased to --line (#dcdce1 in light mode) — a border colour.
  // It made the conversation prompt and closing answer near-invisible on white.
  assert.doesNotMatch(review, /text-zinc-800/);
  assert.match(css, /--color-zinc-700: var\(--ink-2\)/);
});

test("settings forms distinguish a failed save from a success", async () => {
  const panels = await Promise.all([
    source("src/components/HouseholdNamePanel.tsx"),
    source("src/components/ProfilePanel.tsx"),
    source("src/components/PasswordPanel.tsx"),
  ]);
  for (const panel of panels) {
    assert.match(panel, /role=\{note\.error \? "alert" : "status"\}/);
    assert.match(panel, /note\.error \? "text-red-700/);
    // Reopening a panel clears the last answer; a stale "Saved." would read as
    // a fresh result for an edit that has not been submitted yet.
    assert.match(panel, /function toggle\(\) \{[\s\S]{0,300}setNote\(null\)/);
  }
});

test("a revoked or accepted invitation retires the copyable link", async () => {
  const panel = await source("src/components/InvitePanel.tsx");
  assert.match(panel, /setInviteId\(result\.data\.invitationId\)/);
  assert.match(panel, /invitationStatus\(shownInvite, now\)/);
  assert.match(panel, /inviteUrl && inviteUsable && \(/);
  assert.match(panel, /inviteUrl && !inviteUsable/);
});

test("the documented backup and retention commands can actually run", async () => {
  const [dockerfile, readme, ops, fold] = await Promise.all([
    source("Dockerfile"),
    source("README.md"),
    source("docs/operations.md"),
    source("scripts/fold-signals.mjs"),
  ]);

  // `docker compose exec noticed npm run backup` is the prescribed path; the
  // runtime image needs the script and the npm entry, not just the server.
  assert.match(dockerfile, /\/app\/scripts \.\/scripts/);
  assert.match(dockerfile, /\/app\/package\.json \.\/package\.json/);
  assert.match(readme, /docker compose exec noticed npm run backup/);
  // A `#` in the example command comments out the path in a shell.
  assert.doesNotMatch(ops, /backup:verify --\s+#/);
  assert.match(ops, /backup:verify -- path\/to\/backup\.db/);
  assert.match(ops, /\/app\/data\/noticed\.db/);
  // A failed retention run must fail the cron job.
  assert.match(fold, /throwOnError: true/);
  assert.match(fold, /process\.exitCode = 1/);
});

test("SQLite migrations are tracked and idempotent", async () => {
  const [schema, database] = await Promise.all([
    source("backend/migrations/001_initial.sql"),
    source("src/lib/server/db.ts"),
  ]);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS users/i);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS household_memberships/i);
  assert.match(database, /CREATE TABLE IF NOT EXISTS _migrations/);
  assert.match(database, /BEGIN IMMEDIATE/);
  assert.match(database, /applied\.has\(name\)/);
});

test("the documented recovery-completion route is not treated as a recovery request", async () => {
  const route = await source("src/app/api/[...path]/route.ts");
  // Operations docs promise 501 for this path. A bare prefix match used to
  // fall into the recovery-request branch and, once recovery was enabled,
  // send a reset email instead of refusing.
  assert.match(route, /segments\[2\] === "complete"/);
  assert.match(route, /status: 501/);
  const recovery = route.match(/segments\[1\] === "recovery" &&[^\n]+method === "POST"/);
  assert.ok(recovery, "recovery request branch must still exist");
  assert.match(recovery[0], /segments\.length === 2/);

  // Once enabled, completion must redeem the token rather than sending mail.
  assert.match(route, /completePasswordRecovery\(db, input\.token, newPasswordHash\)/);
  assert.match(route, /hashPassword\(requirePassword\(input\.newPassword\)\)/);
  assert.match(route, /recovery-complete-token/);
  const ops = await source("docs/operations.md");
  assert.match(ops, /token, newPassword/);
});

test("the audit trail is write-protected and owner-readable only", async () => {
  const [backend, route] = await Promise.all([
    serverLayer(),
    source("src/app/api/[...path]/route.ts"),
  ]);
  assert.match(backend, /function recordEvent\(/);
  assert.match(backend, /Buffer\.byteLength\(encoded\) <= AUDIT_DETAIL_MAX/);
  assert.match(backend, /listAuditEvents[\s\S]*requireOwner/);
  assert.doesNotMatch(route, /recordEvent/);
});

test("membership lifecycle operations enforce ownership inside the backend", async () => {
  const backend = await serverLayer();
  for (const fn of ["removeMember", "transferOwnership", "leaveHousehold", "deleteHousehold"]) {
    assert.match(backend, new RegExp(`export function ${fn}`));
  }
  assert.match(backend, /transferOwnership[\s\S]*requireOwner/);
  assert.match(backend, /deleteHousehold[\s\S]*requireOwner/);
});

test("abuse limits and idempotent writes are enforced server-side", async () => {
  const [backend, schema] = await Promise.all([
    serverLayer(),
    source("backend/migrations/001_initial.sql"),
  ]);
  assert.match(backend, /Rate limit exceeded: too many items created/);
  assert.match(backend, /Invitation limit reached/);
  assert.match(backend, /Please wait before creating another invitation/);
  assert.match(backend, /SELECT \* FROM items WHERE created_by = \? AND client_nonce = \?/);
  assert.match(schema, /items_creator_nonce_idx/);
});

test("membership and item state converge through authenticated polling", async () => {
  const [memberships, items, connection] = await Promise.all([
    source("src/lib/membership.ts"),
    source("src/lib/items.ts"),
    source("src/lib/connection.mjs"),
  ]);
  assert.match(memberships, /setInterval/);
  assert.match(items, /RESPONSIVE_POLL_MS/);
  assert.match(items, /visibilitychange/);
  // A failing or offline server must widen the gap between polls instead of
  // retrying on a fixed 20s timer forever; back off on failure, snap back on
  // success, and never poll a backgrounded tab.
  assert.match(items, /nextBackoffMs\(attempt, RESPONSIVE_POLL_MS/);
  assert.match(items, /MAX_BACKOFF_MS/);
  // Full jitter's lower bound is zero, so a bare nextBackoffMs could schedule
  // an immediate re-poll on a fast-failing fetch. The failure delay is floored
  // at the responsive interval (never faster than a normal poll) and capped.
  assert.match(items, /RESPONSIVE_POLL_MS \+ nextBackoffMs\(attempt, RESPONSIVE_POLL_MS/);
  assert.match(items, /document\.visibilityState === "hidden"/);
  // A metered connection cannot afford a full copy of the board every twenty
  // seconds. The saving is paid in bytes, not in latency: the poll asks
  // whether anything has changed, and an unchanged board is answered with an
  // empty response. The interval itself must not move — a partner's capture
  // has to appear, and the product's own e2e suite holds the board to
  // twenty-five seconds.
  assert.match(items, /nextPollPlan/);
  assert.doesNotMatch(connection, /IDLE_POLL_MS/);
  assert.doesNotMatch(connection, /QUIET_POLLS_BEFORE_IDLE/);
  assert.match(items, /apiConditional/);
  assert.match(items, /ifChangedSince/);
  assert.match(items, /notModified/);
  assert.match(connection, /etagForItems/);
  assert.match(connection, /etagMatches/);
  // A confirmed nonce only matters while its capture is still queued.
  assert.match(items, /pruneConfirmedNonces/);
  assert.doesNotMatch(`${memberships}\n${items}`, /channel\(|postgres_changes|supabase/iu);
});

test("connection primitives converge state under duplicate, delayed, and out-of-order events", async () => {
  const connection = await import("../src/lib/connection.mjs");

  assert.equal(connection.shouldResubscribe("CHANNEL_ERROR"), true);
  assert.equal(connection.shouldResubscribe("TIMED_OUT"), true);
  assert.equal(connection.shouldResubscribe("SUBSCRIBED"), false);

  // nextBackoffMs applies FULL jitter -- it returns a uniform sample from
  // [0, ceiling), where the ceiling is the capped exponential. Comparing two
  // such samples is not a property that holds: attempt 10 draws from [0, 5000)
  // and attempt 1 from [0, 200), so attempt 10 comes out lower roughly 2% of
  // the time. Measured over 200k runs: 1.99%, which is exactly 200/(2*5000).
  // That is what made this test fail intermittently in CI.
  //
  // Assert the two properties that are actually guaranteed, and pin the
  // ceiling deterministically instead of sampling it.
  const attempts = [0, 1, 2, 10];

  const realRandom = Math.random;
  let ceilings;
  try {
    // Math.random() is in [0, 1), so the largest representable draw recovers
    // the ceiling to within one millisecond after the floor.
    Math.random = () => 1 - Number.EPSILON / 2;
    ceilings = attempts.map((attempt) => connection.nextBackoffMs(attempt, 100, 5_000) + 1);
  } finally {
    Math.random = realRandom;
  }

  assert.deepEqual(ceilings, [100, 200, 400, 5_000], "ceiling doubles per attempt, capped");
  assert.ok(ceilings[3] > ceilings[1], "backoff ceiling grows with attempts");

  // And the jittered sample always lands inside that ceiling.
  for (const attempt of attempts) {
    for (let i = 0; i < 100; i += 1) {
      const ms = connection.nextBackoffMs(attempt, 100, 5_000);
      assert.ok(ms >= 0 && ms <= 5_000, `backoff ${ms} out of range for attempt ${attempt}`);
    }
  }

  assert.equal(connection.isRetryableWriteError("Fetch failed: network down"), true);
  assert.equal(connection.isRetryableWriteError("item text must be between 1 and 280"), false);

  const server = [
    { id: "b", created_at: "2026-01-02T00:00:00Z", text: "second" },
    { id: "a", created_at: "2026-01-01T00:00:00Z", text: "first" },
  ];
  const pending = [
    { nonce: "n1", text: "unsaved", createdAt: "2026-01-03T00:00:00Z", noticedBy: "A", color: "#6366f1" },
  ];
  const merged = connection.convergeItems(server, pending, new Set());
  assert.deepEqual(merged.map((item) => item.id), ["pending:n1", "b", "a"]);
  assert.equal(merged[0].pending, true);

  const confirmed = connection.convergeItems(server, pending, new Set(["n1"]));
  assert.deepEqual(confirmed.map((item) => item.id), ["b", "a"]);

  // Out-of-order arrival still converges to the same list.
  const shuffled = connection.convergeItems(
    [server[1], server[0]],
    [...pending].reverse(),
    new Set(),
  );
  assert.deepEqual(shuffled.map((item) => item.id), merged.map((item) => item.id));

  const coalescer = connection.createEventCoalescer(500);
  assert.equal(coalescer(1_000), true);
  assert.equal(coalescer(1_200), false, "duplicate events inside the window coalesce");
  assert.equal(coalescer(1_600), true);

  const sequence = connection.createSequenceTracker();
  assert.equal(sequence(1), "in-order");
  assert.equal(sequence(1), "duplicate");
  assert.equal(sequence(0), "out-of-order");
  assert.equal(sequence(2), "in-order");
});

test("diagnostics structurally cannot record user content", async () => {
  const { createDiagnostics } = await import("../src/lib/diagnostics.mjs");

  const lines = [];
  const diagnostics = createDiagnostics({
    sink: (line) => lines.push(JSON.parse(line)),
  });

  const recorded = diagnostics.record({
    class: "write-failure",
    context: "items:create",
    outcome: "queued",
    // Attempted content smuggling — every one of these must be dropped.
    text: "secret task contents",
    payload: { token: "invite-token-value" },
    message: "household name leak",
  });

  assert.ok(recorded);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, undefined);
  assert.equal(lines[0].payload, undefined);
  assert.equal(lines[0].message, undefined);
  assert.equal(lines[0].class, "write-failure");

  assert.equal(diagnostics.record({ context: "no-class" }), null);
  assert.equal(diagnostics.record({ class: "unknown-class", context: "x" }).class, "api-query-failure");

  assert.equal(diagnostics.isAccessDenial("request forbidden"), true);
  assert.equal(diagnostics.isAccessDenial("not a household member"), true);
  assert.equal(diagnostics.isAccessDenial("network timeout"), false);

  diagnostics.record({ class: "access-denied", context: "items:refresh" });
  assert.deepEqual(diagnostics.snapshot(), {
    "write-failure|items:create|queued": 1,
    "api-query-failure|x|": 1,
    "access-denied|items:refresh|": 1,
  });
});

test("the board surfaces offline and unsynced states to the user", async () => {
  const board = await source("src/components/Board.tsx");
  const items = await source("src/lib/items.ts");

  assert.match(board, /role="status"/);
  assert.match(board, /waiting to sync/);
  assert.match(items, /flushPendingWrites/);
  assert.match(items, /clientNonce/);
  assert.match(items, /visibilitychange/);
  assert.match(items, /addEventListener\("online"/);
});

test("categories are inferred locally from the item's own words", async () => {
  const { inferCategory } = await import("../src/lib/categories.mjs");

  assert.deepEqual(inferCategory("School trip form needs signing Friday."), {
    id: "school",
    label: "School & kids",
  });
  assert.equal(inferCategory("Bins go out tonight").id, "home");
  assert.equal(inferCategory("Dentist appointment for Leo").id, "health");
  assert.equal(inferCategory("Passport renewal form").id, "paperwork");
  assert.equal(inferCategory("Buy milk and nappies").id, "shopping");
  assert.equal(inferCategory("Book Biscuit into the groomers").id, "pets");

  // The most specific category wins: "form" and "signing" must not drag a
  // school capture into paperwork.
  assert.notEqual(inferCategory("Permission slip needs signing").id, "paperwork");

  // Word boundaries hold: "redesign" is not "sign".
  assert.equal(inferCategory("Redesign the garden borders").id, "home");
  // Both spellings are the same household keyword, not two different provinces.
  assert.equal(inferCategory("mold in the bathroom").id, "home");
  assert.equal(inferCategory("mould in the bathroom").id, "home");

  // Absence stays honest — no keyword, no category, never a guess.
  assert.equal(inferCategory("Call Marta on Saturday morning"), null);
  assert.equal(inferCategory(""), null);

  // Inference never leaves the client: no network, no model, no storage APIs.
  const categories = await source("src/lib/categories.mjs");
  assert.doesNotMatch(categories, /fetch|supabase|localStorage|XMLHttpRequest/iu);
});

test("the weekly review counts noticed, resolved, recurring, open, and themes", async () => {
  const { summarizeWeek, normalizeNoticedText } = await import("../src/lib/weekly.mjs");

  // Fixed clock: Wednesday 2026-08-26, so weeks run Sunday 23rd – Saturday 29th.
  const now = new Date("2026-08-26T12:00:00Z");
  const daysAgo = (days) =>
    new Date(now.getTime() - days * 86_400_000).toISOString();

  let nextId = 0;
  const item = (over) => ({
    household_id: "h",
    noticed_by: "A",
    noticed_by_color: "#000000",
    id: `item-${(nextId += 1)}`,
    ...over,
  });

  const school = [
    "School trip form needs signing Friday.",
    "Uniform order for September",
    "Parents' evening on Thursday",
    "Reading book needs changing",
    "Homework project due Friday",
    "Nursery visit forms",
  ].map((text) => item({ text, created_at: daysAgo(2), resolved: true, resolved_at: daysAgo(1) }));

  const home = [
    item({ text: "Bins go out tonight", created_at: daysAgo(2) }),
    item({ text: "Boiler service is due", created_at: daysAgo(1), resolved: true, resolved_at: daysAgo(1) }),
    item({ text: "Bins go out tonight", created_at: daysAgo(1) }),
  ];
  const shopping = [
    item({ text: "Buy milk and nappies", created_at: daysAgo(2), resolved: true, resolved_at: daysAgo(1) }),
    item({ text: "Restock dishwasher tablets", created_at: daysAgo(1) }),
  ];
  const unlabelled = [
    "Call Marta about Sunday lunch",
    "Move the summer coats upstairs",
    "Water the plants while away",
    "Find the spare keys",
  ].map((text) => item({ text, created_at: daysAgo(1) }));
  const recurringThisWeek = item({
    text: "Book the dentist",
    created_at: daysAgo(1),
    resolved: true,
    resolved_at: daysAgo(1),
  });

  const earlier = [
    item({ text: "Replace hallway lightbulb", created_at: daysAgo(8), resolved: true, resolved_at: daysAgo(2) }),
    item({ text: "Renew car insurance", created_at: daysAgo(9), resolved: true, resolved_at: daysAgo(1) }),
    // Prior occurrence that makes this week's dentist capture recur.
    item({ text: "Book the dentist", created_at: daysAgo(8) }),
  ];

  const items = [...school, ...home, ...shopping, ...unlabelled, recurringThisWeek, ...earlier];
  const summary = summarizeWeek(items, now);

  assert.equal(summary.noticed, 16);
  assert.equal(summary.resolved, 11);
  assert.equal(summary.recurring, 3);
  assert.equal(summary.stillOpen, 7);

  assert.deepEqual(summary.themes, [
    { id: "school", label: "School & kids", count: 6 },
    { id: "home", label: "Home", count: 3 },
    { id: "shopping", label: "Shopping", count: 2 },
    { id: "health", label: "Health", count: 1 },
    { id: "meals", label: "Meals & cooking", count: 1 },
  ]);

  // Repeats count as recurring regardless of casing, spacing, punctuation.
  assert.equal(normalizeNoticedText("  BINS   go out TONIGHT! "), "bins go out tonight");

  assert.deepEqual(summarizeWeek([], now), {
    noticed: 0,
    resolved: 0,
    recurring: 0,
    stillOpen: 0,
    themes: [],
  });
});

test("the monthly patterns name who carries what, trends, and loose ends", async () => {
  const { buildMonthlyReview } = await import("../src/lib/patterns.mjs");

  // Fixed clock: Wednesday 2026-08-26.
  const now = new Date("2026-08-26T12:00:00Z");
  const daysAgo = (days) =>
    new Date(now.getTime() - days * 86_400_000).toISOString();

  let nextId = 0;
  const item = (text, noticed_by, createdDaysAgo, over) => ({
    household_id: "h",
    id: `item-${(nextId += 1)}`,
    text,
    noticed_by,
    noticed_by_color: noticed_by === "Alex" ? "#6366f1" : "#ec4899",
    created_at: daysAgo(createdDaysAgo),
    ...over,
  });

  const items = [
    // School administration this month: 5 notices, almost all by Alex.
    item("School photos on Monday", "Alex", 16),
    item("Uniform swap at school", "Alex", 14),
    item("Nursery fees due", "Alex", 12),
    item("Homework diaries need signing", "Alex", 10),
    item("Sports day kit list from school", "Sam", 8),

    // Meal planning: evenly split this month, all Alex last month.
    item("Plan meals for next week", "Alex", 4),
    item("Cooking for the weekend crowd", "Sam", 3),
    item("Meal planning for the week", "Alex", 2),
    item("What's for dinner tomorrow", "Sam", 1),
    item("Meal plan for the holiday week", "Alex", 38),
    item("Plan meals for exam week", "Alex", 36),
    item("Batch cooking Sunday", "Alex", 34),

    // A responsibility that was done and came right back.
    item("Chase the school trip form!", "Alex", 23, {
      resolved: true,
      resolved_at: daysAgo(21),
    }),
    item("Chase the school trip form", "Sam", 6),

    // Never resolved despite repeat notices.
    item("Bins rota needs sorting", "Sam", 9),
    item("Bins rota needs sorting", "Sam", 5),
  ];

  const review = buildMonthlyReview(items, now);

  const concentration = review.insights.find((i) => i.kind === "concentration");
  // The two "chase the school trip form" notices are school too: 5 + 2 = 7,
  // of which Alex noticed 5 (~71%, past the concentration gate).
  assert.match(concentration.sentence, /School & kids was noticed 7 times this month — mostly by Alex\./);
  // A capture count is a fact about writes, not about who did the work.
  assert.doesNotMatch(`${concentration.sentence} ${concentration.starter}`, /responsible|does most|carried/iu);

  const trend = review.insights.find((i) => i.kind === "trend");
  assert.match(
    trend.sentence,
    /^Meals & cooking has been noticed more evenly between you than last month\.$/,
  );
  const meals = review.themes.find((theme) => theme.id === "meals");
  assert.equal(meals.previousCount, 3);
  assert.equal(meals.balance, 1);
  assert.equal(meals.previousBalance, 0);

  const openLooseEnds = review.insights.find((i) => i.kind === "recurring-open");
  assert.match(
    openLooseEnds.sentence,
    /^3 recurring responsibilities keep coming back without sticking/,
  );

  // Three, not two: the shared engine groups by topic similarity, so the
  // meal-planning rhythm is recognised here too. Previously this panel used a
  // stricter exact-wording matcher and silently disagreed with the forecast,
  // which already saw that rhythm. One engine means one answer.
  assert.equal(review.recurringOpen.length, 3);

  // Labelled by the most recent wording the household used, not the shortest:
  // "Meal planning for the week" is what they would recognise now.
  assert.equal(review.recurringOpen[0].text, "Meal planning for the week");

  const [, binsRota, formChase] = review.recurringOpen;
  assert.equal(binsRota.text, "Bins rota needs sorting");
  assert.equal(binsRota.bounced, false);
  assert.deepEqual(
    formChase.noticedBy.map(([name]) => name).sort(),
    ["Alex", "Sam"],
  );
  assert.equal(formChase.bounced, true, "resolved-then-renoticed counts as bounced");

  // Every insight offers words, never a verdict: starters must exist.
  for (const insight of review.insights) {
    assert.ok(insight.starter.length > 10);
    assert.doesNotMatch(insight.starter, /\bscore|points|blame\b/iu);
  }

  // Solo noticing is invisible work too — but "mostly by one person" is a
  // meaningless claim about a one-person household, so it must stay silent.
  const solo = buildMonthlyReview(
    [
      item("School photos order", "Alex", 3),
      item("School club payment", "Alex", 2),
      item("School trip payment", "Alex", 1),
    ],
    now,
  );
  assert.ok(!solo.insights.some((insight) => insight.kind === "concentration"));
});

test("solo-carry outranks concentration and recurrences show their age", async () => {
  const { buildMonthlyReview } = await import("../src/lib/patterns.mjs");

  const now = new Date("2026-08-26T12:00:00Z");
  const daysAgo = (days) =>
    new Date(now.getTime() - days * 86_400_000).toISOString();

  let nextId = 0;
  const item = (text, noticed_by, createdDaysAgo, over) => ({
    household_id: "h",
    id: `item-${(nextId += 1)}`,
    text,
    noticed_by,
    noticed_by_color: noticed_by === "Alex" ? "#6366f1" : "#ec4899",
    created_at: daysAgo(createdDaysAgo),
    ...over,
  });
  const resolvedBy = (name, atDaysAgo) => ({
    resolved: true,
    resolved_by: name,
    resolved_at: daysAgo(atDaysAgo),
  });

  const items = [
    // School: Alex notices nearly everything and closes it all himself.
    item("School photos on Monday", "Alex", 16, resolvedBy("Alex", 7)),
    item("Uniform swap at school", "Alex", 14, resolvedBy("Alex", 6)),
    item("Nursery fees due", "Alex", 12, resolvedBy("Alex", 5)),
    item("Homework diaries need signing", "Alex", 10),
    item("Sports day kit list from school", "Sam", 8),

    // Meal planning: balanced this month, all Alex last month.
    item("Plan meals for the week", "Alex", 4),
    item("Cooking tonight after work", "Sam", 3),
    item("Meal planning Sunday session", "Alex", 36),
    item("Meal plan before shopping run", "Alex", 34),

    // A bounced recurrence first noticed a month ago.
    item("Chase the pharmacy repeat prescription", "Alex", 30, resolvedBy("Sam", 28)),
    item("Chase the pharmacy repeat prescription", "Sam", 2),
  ];

  const review = buildMonthlyReview(items, now);

  // The whole-loop observation replaces plain concentration.
  assert.equal(review.insights[0].kind, "solo-carry");
  assert.ok(!review.insights.some((i) => i.kind === "concentration"));
  // Every clause names a stored fact: who captured, and who marked it done.
  // "starts and ends" and "closed" both claimed more than the record holds.
  assert.match(
    review.insights[0].sentence,
    /^School & kids runs end to end through Alex right now: Alex noticed most of the 5, and marked 3 of the 3 done\.$/,
  );
  assert.doesNotMatch(
    `${review.insights[0].sentence} ${review.insights[0].starter}`,
    /\bhandl(ed|es|ing)\b|\bcarried\b|\bclosed\b|\bfinish(ed|es)\b/i,
    "no insight may imply who did the work",
  );

  // Trend slot still filled independently.
  const trend = review.insights.find((i) => i.kind === "trend");
  assert.match(
    trend.sentence,
    /Meals & cooking has been noticed more evenly between you than last month\./,
  );

  // Aging: a month-old bouncing responsibility reports its weeks back.
  //
  // The shared rhythm engine groups by topic similarity rather than exact
  // wording, so meal planning is correctly seen as recurring too. That is the
  // whole point of having one engine: the forecast and the memory ritual now
  // agree about which responsibilities come back, instead of the monthly
  // panel using a stricter matcher and contradicting them.
  //
  // The age is measured in whole elapsed days now (34 days -> 4 weeks), not
  // from the engine's `weeksBack`, which clamps to at least 1 and rounds — so
  // a responsibility first seen two days ago used to report "back for over a
  // week".
  const looseEnds = review.insights.find((i) => i.kind === "recurring-open");
  assert.match(
    looseEnds.sentence,
    /2 recurring responsibilities keep coming back without sticking — the oldest, “Plan meals for the week”, has been back for 4 weeks\./,
  );
  // Ordered most-recently-seen first, so [0] is the pharmacy pair (first
  // seen 4 weeks back); the meal rhythm behind it goes back 5.
  assert.equal(review.recurringOpen[0].weeksBack, 4);

  // A one-person household never gets the solo-carry claim either: there is
  // nobody to redistribute to.
  const soloHousehold = buildMonthlyReview(
    [
      item("School photos order", "Alex", 3, resolvedBy("Alex", 2)),
      item("School club payment", "Alex", 3, resolvedBy("Alex", 2)),
      item("School trip payment", "Alex", 2, resolvedBy("Alex", 1)),
      item("School uniform order", "Alex", 1),
    ],
    now,
  );
  assert.ok(
    !soloHousehold.insights.some((i) => i.kind === "solo-carry"),
  );
});

test("quiet hand-offs are recognised and upcoming load is parsed conservatively", async () => {
  const { buildMonthlyReview, findUpcoming, parseUpcomingDay } = await import(
    "../src/lib/patterns.mjs"
  );

  const now = new Date("2026-08-26T12:00:00Z"); // Wednesday
  const daysAgo = (days) =>
    new Date(now.getTime() - days * 86_400_000).toISOString();

  // Cross-hand-off: noticed by one person, closed by the other.
  const handoffReview = buildMonthlyReview(
    [
      {
        household_id: "h",
        id: "a",
        text: "Book the dentist",
        noticed_by: "Alex",
        created_at: daysAgo(10),
        resolved: true,
        resolved_by: "Sam",
        resolved_at: daysAgo(9),
      },
      {
        household_id: "h",
        id: "b",
        text: "Order new bins sticker",
        noticed_by: "Sam",
        created_at: daysAgo(8),
        resolved: true,
        resolved_by: "Alex",
        resolved_at: daysAgo(7),
      },
    ],
    now,
  );
  const handoff = handoffReview.insights.find((i) => i.kind === "handoff");
  // "Finished" claimed who did the work; the record only says who closed it.
  assert.match(handoff.sentence, /^2 things were noticed by one of you and marked done by the other\.$/);
  assert.doesNotMatch(`${handoff.sentence} ${handoff.starter}`, /finished/i);

  // Day parsing is explicit-only: weekdays, today, tomorrow — nothing vague.
  assert.deepEqual(parseUpcomingDay("Sign the form by Friday", now), {
    label: "Friday",
    daysAhead: 2,
  });
  assert.deepEqual(parseUpcomingDay("call plumber tomorrow", now), {
    label: "tomorrow",
    daysAhead: 1,
  });
  assert.deepEqual(parseUpcomingDay("school run monday", now), {
    label: "Monday",
    daysAhead: 5,
  });
  assert.equal(parseUpcomingDay("someday fix the shed roof", now), null);
  assert.equal(parseUpcomingDay("", now), null);

  const items = [
    { text: "Buy washing powder", created_at: daysAgo(1) },
    { text: "School form due Friday", created_at: daysAgo(1), resolved: true },
    { text: "Bins go out tomorrow", created_at: daysAgo(0) },
    { text: "Call plumber about Thursday", created_at: daysAgo(2), pending: true },
  ];
  // Resolved and pending items are excluded; soonest first; capped at three.
  const horizon = findUpcoming(items, now);
  assert.deepEqual(horizon, [{ text: "Bins go out tomorrow", label: "tomorrow", daysAhead: 1 }]);
});

test("an empty client nonce is treated as absent, not as a shared idempotency key", async () => {
  const [items, validation] = await Promise.all([
    source("src/lib/server/items.ts"),
    source("src/lib/server/validation.ts"),
  ]);

  // `optionalNonce` existed but was never used, and returned "" unchanged; the
  // inline copy in `createItem` did the same. A capture sent with
  // `clientNonce: ""` was stored with `client_nonce = ''`, and every later
  // capture with the same empty string returned that first row instead of
  // being saved — silent data loss for any client that serialises an optional
  // nonce as an empty string.
  assert.match(items, /import \{ optionalNonce \} from "\.\/validation"/);
  assert.match(items, /const nonce = optionalNonce\(nonceInput\)/);
  assert.match(items, /if \(nonce\) \{/);
  assert.match(validation, /return value\.trim\(\)\.length > 0 \? value : null;/);
  assert.doesNotMatch(items, /typeof nonceInput === "string" && nonceInput\.length <= 100/);
});

test("the check-in is atomic: missing never becomes zero, skip is durable", async () => {
  const pulse = await import("../src/lib/reviewPulse.mjs");
  const study = await import("../src/lib/study.mjs");
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  const weekOne = new Date("2026-08-05T12:00:00Z");
  const weekTwo = new Date("2026-08-12T12:00:00Z");

  pulse.recordReviewOpened(storage, weekOne);
  pulse.recordReviewOpened(storage, weekOne); // idempotent per week
  let records = pulse.recordReviewOpened(storage, weekTwo);
  assert.equal(records.length, 2);
  assert.ok(pulse.needsPulse(records, weekTwo));

  // Partial submission must throw and write NOTHING — no followThrough=0.
  const before = store.get("noticed.review-pulse.v1");
  assert.throws(() =>
    pulse.submitCheckIn(storage, { clarity: 3 }, weekTwo),
  );
  records = pulse.recordReviewOpened(storage, weekOne);
  assert.equal(store.get("noticed.review-pulse.v1"), before, "partial submit mutated storage");
  const untouched = records.find((r) => r.week === pulse.weekKey(weekTwo));
  assert.equal(untouched.clarity, undefined);
  assert.ok(pulse.needsPulse(records, weekTwo), "week still needs its check-in");

  // Out-of-range is rejected too: 0 is a real answer, not a default.
  assert.throws(() => pulse.submitCheckIn(storage, { clarity: 9, followThrough: 1 }, weekTwo));

  // Atomic submit persists one coherent record with submission-time versions.
  records = pulse.submitCheckIn(storage, { clarity: 3, followThrough: 0 }, weekTwo);
  const entry = records.find((r) => r.week === pulse.weekKey(weekTwo));
  assert.equal(entry.clarity, 3);
  assert.equal(entry.followThrough, 0); // genuine zero, preserved
  assert.equal(entry.studyVersion, "noticed-review-v4");
  assert.ok(typeof entry.patternEngineVersion === "string");
  assert.ok(!pulse.needsPulse(records, weekTwo));
  // Reload simulation: the submitted week does not reappear.
  assert.ok(!pulse.needsPulse(records, weekTwo));

  // Durable weekly skip: survives reload, classified as skipped ≠ answered.
  pulse.recordReviewOpened(storage, weekOne); // ensure opened
  records = pulse.skipCheckIn(storage, weekOne);
  const skippedEntry = records.find((r) => r.week === pulse.weekKey(weekOne));
  assert.ok(skippedEntry.skippedAt && skippedEntry.clarity === undefined);
  assert.ok(!pulse.needsPulse(records, weekOne));
  const classified = study.classifyWeek(
    records,
    pulse.weekKey(weekOne),
  );
  assert.equal(classified.state, "skipped");

  // summarize still works over answered weeks only.
  const summary = pulse.summarizePulse(records);
  assert.equal(summary.weeksAnswered, 1);

  // Version preservation: an old stamped record keeps its old engine.
  const old = [
    { week: "2026-01-04", openedAt: "x", clarity: 2, followThrough: 2, patternEngineVersion: "patterns-v2" },
  ];
  const exported = study.buildResearchExport(
    old,
    new Date("2026-08-26T12:00:00Z"),
  );
  assert.equal(exported.weeks[0].patternEngineVersion, "patterns-v2", "history lost its engine version");
  assert.equal(exported.patternEngineVersion, study.PATTERN_ENGINE_VERSION, "generator stamps itself at top level");

  // Injection: junk second argument cannot smuggle fields or override keys.
  const injected = JSON.stringify(
    study.buildResearchExport(old, { rawItem: "SECRET-TASK-TEXT", schemaVersion: 99 }),
  );
  assert.ok(!injected.includes("SECRET"));
  assert.ok(!injected.includes("rawItem"));
  assert.ok(injected.includes('"schemaVersion":3'));
});

test("the product stays a scoreboard-free zone", async () => {
  const sources = [
    "src/components/Board.tsx",
    "src/components/CaptureBar.tsx",
    "src/components/ItemsFeed.tsx",
    "src/components/WeeklyReview.tsx",
    "src/components/MonthlyPatterns.tsx",
    "src/components/ReviewPulse.tsx",
    "src/components/InvisibleWorkMemory.tsx",
    "src/lib/patterns.mjs",
    "src/lib/weekly.mjs",
    "src/lib/categories.mjs",
    "src/lib/reviewPulse.mjs",
    "src/lib/forecast.mjs",
    "src/lib/study.mjs",
  ];

  for (const relative of sources) {
    const text = await source(relative);
    assert.doesNotMatch(
      text,
      /\bwinner\b|\bwinning\b|\bpoints\b|\branking\b|\boutperform|\bbeat (your|their)/iu,
      `${relative} must not introduce competitive framing`,
    );
  }
  // The disclaimer itself may name the word once.
  const review = await source("src/components/WeeklyReview.tsx");
  assert.match(review, /No score, no leaderboard/);
});

test("category inference stays precise on a realistic labelled corpus", async () => {
  const { inferCategory } = await import("../src/lib/categories.mjs");

  const corpus = {
    school: [
      "Permission slip needs signing",
      "Nursery fees are due",
      "Homework diary needed",
      "Uniform for September",
      "School photos on Monday",
    ],
    health: [
      "Dentist check-up booking",
      "Pick up prescription",
      "GP referral letter",
    ],
    pets: ["Flea treatment for the cat", "Vet appointment reminder"],
    paperwork: [
      "Car insurance renewal quote",
      "Council tax email",
      "Sign the passport forms",
    ],
    meals: ["Meal plan for the week", "Batch cook chilli", "What's for dinner?"],
    shopping: [
      "Buy washing powder",
      "We're out of toilet rolls",
      "Order the air filter",
    ],
    home: ["Put the bins out", "Bleeding radiator", "Garden waste collection"],
  };
  const unmatched = [
    "Fix bike brake",
    "Call grandmother",
    "Sort the garage shelves",
    "Weekend trip planning",
    "Water the plants",
  ];

  let matched = 0;
  for (const [expectedId, phrases] of Object.entries(corpus)) {
    for (const phrase of phrases) {
      const result = inferCategory(phrase);
      assert.equal(
        result?.id,
        expectedId,
        `"${phrase}" should be ${expectedId}, got ${result?.id ?? "nothing"}`,
      );
      matched += 1;
    }
  }
  for (const phrase of unmatched) {
    assert.equal(inferCategory(phrase), null, `"${phrase}" must stay unmatched`);
  }
  // Perfect precision on this corpus; recall is honestly incomplete by design.
  assert.equal(matched, 22);
});

test("patterns respect month boundaries and ignore broken or future data", async () => {
  const { buildMonthlyReview } = await import("../src/lib/patterns.mjs");
  const now = new Date(2026, 7, 15); // local 15 Aug 2026

  const review = buildMonthlyReview(
    [
      { household_id: "h", id: "1", text: "School photos day", noticed_by: "A", created_at: new Date(2026, 6, 31, 23, 59).toISOString() },
      { household_id: "h", id: "2", text: "School photos retakes", noticed_by: "B", created_at: new Date(2026, 7, 1, 0, 0).toISOString() },
      { household_id: "h", id: "3", text: "Future school thing", noticed_by: "A", created_at: new Date(2026, 11, 1).toISOString() },
      { household_id: "h", id: "4", text: "No timestamp school thing", noticed_by: "B" },
    ],
    now,
  );

  const school = review.themes.find((theme) => theme.id === "school");
  assert.equal(school.count, 1); // only the August item
  assert.equal(school.people[0].name, "B");
});

test("the awareness quiz has deterministic ground truth or stays silent", async () => {
  const { makeAwarenessQuestion, scoreAwarenessAnswer } = await import(
    "../src/lib/patterns.mjs"
  );

  const recurringQuiz = makeAwarenessQuestion({
    recurringOpen: [
      { text: "Chase the school form", occurrences: 4 },
      { text: "Bins rota", occurrences: 2 },
      { text: "Laundry coins", occurrences: 1 },
    ],
    themes: [],
  });
  assert.equal(recurringQuiz.correctId, "Chase the school form");
  assert.equal(recurringQuiz.options.length, 3);
  assert.equal(scoreAwarenessAnswer(recurringQuiz, "Bins rota"), false);
  assert.equal(scoreAwarenessAnswer(recurringQuiz, null), null);

  // Partner mode: ground truth comes from the OTHER member's activity, and
  // the two partners face different questions over the same history.
  const twoPersonReview = {
    recurringOpen: [
      { text: "Chase school forms", occurrences: 4, noticedBy: [["Alex", 3], ["Sam", 1]] },
      { text: "Bins rota", occurrences: 5, noticedBy: [["Sam", 5]] },
      { text: "Laundry coins", occurrences: 2, noticedBy: [["Alex", 2]] },
    ],
    themes: [],
  };
  const forAlex = makeAwarenessQuestion(twoPersonReview, "Alex");
  assert.equal(forAlex.correctId, "Bins rota", "Alex should be quizzed on Sam's burden");
  assert.match(forAlex.prompt, /your partner/);
  const forSam = makeAwarenessQuestion(twoPersonReview, "Sam");
  assert.equal(forSam.correctId, "Chase school forms", "Sam should be quizzed on Alex's burden");
  // No reviewer → household-generic phrasing, never partner claims.
  assert.doesNotMatch(makeAwarenessQuestion(twoPersonReview).prompt, /partner/);

  // Tied evidence must never be quizzed.
  assert.equal(
    makeAwarenessQuestion({
      recurringOpen: [
        { text: "A thing", occurrences: 2 },
        { text: "B thing", occurrences: 2 },
        { text: "C thing", occurrences: 1 },
      ],
      themes: [],
    }),
    null,
  );

  // Theme fallback requires a strict top and enough options.
  const themeQuiz = makeAwarenessQuestion({
    recurringOpen: [],
    themes: [
      { id: "school", label: "School & kids", count: 6 },
      { id: "home", label: "Home", count: 3 },
      { id: "meals", label: "Meals & cooking", count: 1 },
    ],
  });
  assert.equal(themeQuiz.correctId, "school");
  assert.equal(
    makeAwarenessQuestion({
      recurringOpen: [],
      themes: [
        { id: "a", label: "A", count: 3 },
        { id: "b", label: "B", count: 3 },
        { id: "c", label: "C", count: 1 },
      ],
    }),
    null,
  );
});

test("three self-report weeks cannot produce a directional secondary verdict", async () => {
  const study = await import("../src/lib/study.mjs");
  const week = (offsetWeeks) =>
    new Date(Date.UTC(2026, 6, 5 + offsetWeeks * 7, 12)).toISOString().slice(0, 10);
  const at = new Date(Date.UTC(2026, 7, 16));
  const records = [
    { week: week(0), clarity: 1, followThrough: 1 },
    { week: week(1), clarity: 1, followThrough: 1 },
    { week: week(2), clarity: 3, followThrough: 3 },
  ];

  // With a minimum of three, splitHalves made the late half a SINGLE week, so
  // one anomalous answer decided the direction — the false pattern the study
  // layer exists to avoid.
  const evidence = study.analyseEvidence(study.buildStudyTimeline(records, at));
  assert.equal(evidence.subjectiveClarity.verdict, "earlyPatternOnly");
});

test("the study layer gates claims and exports without content leakage", async () => {
  const study = await import("../src/lib/study.mjs");
  assert.equal(study.STUDY_VERSION, "noticed-review-v4");

  const week = (offsetWeeks) =>
    new Date(Date.UTC(2026, 6, 5 + offsetWeeks * 7, 12)).toISOString().slice(0, 10);
  const at = new Date(Date.UTC(2026, 7, 16));

  // REQUIRED #1: six self-report weeks, ZERO probes → primary insufficient.
  const selfReportOnly = Array.from({ length: 6 }, (_, i) => ({
    week: week(i),
    clarity: Math.min(3, i + 1),
    followThrough: Math.min(3, i + 1),
  }));
  const noProbes = study.analyseEvidence(study.buildStudyTimeline(selfReportOnly, at));
  assert.equal(noProbes.objectiveAwareness.verdict, "insufficient");
  assert.equal(noProbes.overall, "insufficient");

  // REQUIRED #2: subjective up + objective down = mixed, never "supported".
  const mixedRun = Array.from({ length: 6 }, (_, i) => ({
    week: week(i),
    clarity: Math.min(3, i),
    followThrough: Math.min(3, i),
    awarenessCorrect: i < 3, // early correct, late wrong
    awarenessOffered: true,
  }));
  const mixed = study.analyseEvidence(study.buildStudyTimeline(mixedRun, at));
  assert.equal(mixed.subjectiveClarity.verdict, "improved");
  assert.equal(mixed.objectiveAwareness.verdict, "worsened");
  assert.equal(mixed.overall, "mixed");
  assert.ok(!["supported"].includes(study.conclude(study.buildStudyTimeline(mixedRun, at))));

  // REQUIRED #3: objective improvement with flat self-reports stays visible.
  const objectiveOnly = Array.from({ length: 6 }, (_, i) => ({
    week: week(i),
    clarity: 2,
    followThrough: 2,
    awarenessCorrect: i >= 3,
    awarenessOffered: true,
  }));
  const objUp = study.analyseEvidence(study.buildStudyTimeline(objectiveOnly, at));
  assert.equal(objUp.objectiveAwareness.verdict, "improved");
  assert.equal(objUp.subjectiveClarity.verdict, "unchanged");
  assert.equal(objUp.overall, "consistent");

  // REQUIRED #4/#5: middle weeks matter; one anomalous latest cannot dominate.
  const stableThenBlip = Array.from({ length: 6 }, (_, i) => ({
    week: week(i),
    clarity: 1,
    followThrough: 1,
    awarenessCorrect: i === 5,
    awarenessOffered: true,
  }));
  const blip = study.analyseEvidence(study.buildStudyTimeline(stableThenBlip, at));
  // Early half all wrong (acc 0), late half has one lucky hit (acc 0.5).
  assert.equal(blip.objectiveAwareness.earlyAccuracy, 0);
  assert.equal(blip.objectiveAwareness.lateAccuracy, 1 / 3); // window mean of six probes, not the last value
  const smooth = Array.from({ length: 6 }, (_, i) => ({
    week: week(i),
    clarity: [0, 0, 0, 1, 1, 1][i],
    followThrough: 1,
    awarenessOffered: false,
  }));
  assert.equal(
    study.analyseEvidence(study.buildStudyTimeline(smooth, at)).subjectiveClarity.verdict,
    "improved",
  );
  const frontLoaded = Array.from({ length: 6 }, (_, i) => ({
    week: week(i),
    clarity: [3, 1, 1, 1, 1, 1][i], // high first week only
    followThrough: 1,
    awarenessOffered: false,
  }));
  assert.equal(
    study.analyseEvidence(study.buildStudyTimeline(frontLoaded, at)).subjectiveClarity.verdict,
    "worsened",
  );

  // REQUIRED #6/#44: probe states stay distinct — skipped ≠ wrong ≠ notOffered.
  const gappy = [
    { week: week(0), openedAt: week(0), clarity: 2, followThrough: 2, awarenessOffered: true, awarenessCorrect: true },
    { week: week(1), openedAt: week(1), clarity: 2, followThrough: 2, awarenessOffered: true, awarenessCorrect: null, awarenessSkipped: true },
    { week: week(2), openedAt: week(2), clarity: 2, followThrough: 2 }, // no quiz generated
  ];
  const gapTimeline = study.buildStudyTimeline(gappy, new Date(Date.UTC(2026, 6, 26)));
  assert.deepEqual(
    gapTimeline.weeks.map((w) => w.probe),
    // answered / participant-skipped / no-quiz-generated / never-opened
    ["answered", "skipped", "notOffered", "notOffered"],
  );

  // Denominators in the export summary.
  const exported = study.buildResearchExport(gappy, new Date(Date.UTC(2026, 6, 26)), {
    participantId: "PARTICIPANT-1",
    householdId: "HOUSEHOLD-1",
    arm: "insight",
  });
  assert.equal(exported.summary.probeAnsweredWeeks, 1);
  assert.equal(exported.summary.selfReportAnsweredWeeks, 3);
  assert.equal(exported.evidence.objectiveAwareness.verdict, "insufficient");

  // REQUIRED #7: v1-stamped history keeps its version under a v2 export.
  assert.equal(exported.weeks[0].studyVersion, "legacy"); // unstamped → legacy
  const legacyV1 = [{ week: week(0), openedAt: week(0), clarity: 2, followThrough: 2, studyVersion: "noticed-review-v1", patternEngineVersion: "patterns-v2" }];
  const v2Export = study.buildResearchExport(legacyV1, new Date(Date.UTC(2026, 7, 16)));
  assert.equal(v2Export.weeks[0].studyVersion, "noticed-review-v1", "history relabelled as v2");

  // REQUIRED #10/#11: aggregate counts participants and households separately.
  const agg = study.aggregateStudyExports([
    exported,
    { ...exported, participantId: "PARTICIPANT-2", arm: "control" },
    { ...exported, participantId: null, householdId: "HOUSEHOLD-1" },
  ]);
  assert.equal(agg.participants, 2);
  assert.equal(agg.households, 1);
  assert.deepEqual(agg.armSizes, { insight: 2, control: 1 });

  // Injection guard still holds under the richer schema.
  const poisoned = [
    {
      week: week(0), openedAt: week(0), clarity: 2, followThrough: 2,
      itemText: "call school about SECRET-CHILD",
      householdName: "The SECRET-HOUSEHOLD family",
      probeQuestion: "SECRET-QUESTION-TEXT",
    },
  ];
  const leaky = JSON.stringify(study.buildResearchExport(poisoned, at, { rawItem: "SECRET-EXTRA" }));
  for (const secret of ["SECRET-CHILD", "SECRET-HOUSEHOLD", "SECRET-QUESTION-TEXT", "SECRET-EXTRA", "itemText"]) {
    assert.ok(!leaky.includes(secret), `${secret} leaked into research export`);
  }
});

test("the board is an inbox and the weekly review is the product", async () => {
  const [captureBar, itemsFeed, board] = await Promise.all([
    source("src/components/CaptureBar.tsx"),
    source("src/components/ItemsFeed.tsx"),
    source("src/components/Board.tsx"),
  ]);

  // Empty board invites one thing, with no categories up front: inference
  // lives only in the review layer (weekly.mjs / patterns.mjs).
  assert.match(captureBar, /Add what you noticed this week/);
  assert.doesNotMatch(captureBar, /inferCategory|Filed under/);
  assert.doesNotMatch(itemsFeed, /inferCategory/);
  assert.match(itemsFeed, /Empty board — add what you noticed this week/);

  // The board names itself as the inbox; the review is the product. The
  // tagline that said so was cut (unslop rule 2: the heading already says it).
  assert.match(itemsFeed, /aria-label="Inbox"/);
  assert.match(itemsFeed, /Inbox\s*<\/h2>/);
  assert.doesNotMatch(itemsFeed, /the weekly review is the product/);

  // Categories still exist — but only derived in the review, never picked.
  const weekly = await source("src/lib/weekly.mjs");
  const patterns = await source("src/lib/patterns.mjs");
  assert.match(weekly, /inferCategory/);
  assert.match(patterns, /inferCategory/);

  // The product line is kept, extended with the assignment boundary.
  const review = await source("src/components/WeeklyReview.tsx");
  assert.match(review, /No score, no leaderboard/);
  assert.match(review, /No\s+assignments, no due dates, no badges/);

  // No assignment / due-date / badge controls anywhere in the capture,
  // feed, review, or invite surfaces.
  for (const [name, text] of [
    ["CaptureBar", captureBar],
    ["ItemsFeed", itemsFeed],
    ["WeeklyReview", review],
    ["MonthlyPatterns", await source("src/components/MonthlyPatterns.tsx")],
    ["InvitePanel", await source("src/components/InvitePanel.tsx")],
  ]) {
    assert.doesNotMatch(
      text,
      /assign to|assignee|set (a )?due|dueDate|due_date|addBadge|streak|leaderboard(?! — just what showed up)/iu,
      `${name} must not grow assignment, due-date, or badge controls`,
    );
  }
  void board;
});

test("capturing and marking done stay two distinct marks, and neither claims who did it", async () => {
  const itemsFeed = await source("src/components/ItemsFeed.tsx");

  assert.match(itemsFeed, /Mark as done/);
  assert.match(itemsFeed, /Marked done/);
  assert.match(itemsFeed, /this exists/);

  // "Mark as I did this" was a verdict: clicking it asserted that the clicker
  // did the work, which is frequently false and was the root of the board's
  // overclaiming. The mark now says only that the item is dealt with, and who
  // actually did it is a separate, optional answer.
  assert.doesNotMatch(itemsFeed, /Mark as I did this/);
  assert.doesNotMatch(itemsFeed, /Marked as I did this/);
  assert.match(itemsFeed, /marked it done/);
  assert.doesNotMatch(itemsFeed, /resolved it/);

  // The optional attribution is present, and is not an assignment surface.
  assert.match(itemsFeed, /Who did it\?/);
  for (const control of ["Assign", "Owner", "Due", "Schedule", "Priority"]) {
    assert.doesNotMatch(itemsFeed, new RegExp(control, "i"));
  }
});

test("the invitation email explains one link, one household, and expiry", async () => {
  const invitePanel = await source("src/components/InvitePanel.tsx");

  assert.match(invitePanel, /buildInviteEmail/);
  assert.match(invitePanel, /One link lets one person join this one household/);
  assert.match(invitePanel, /expires/);
  assert.match(invitePanel, /7 days/);
  assert.match(invitePanel, /stops working once accepted or revoked/);
  assert.match(invitePanel, /copy-invite-email/);
  assert.match(invitePanel, /mailto:/);
  assert.match(invitePanel, /Open in email app/);
});

test("the quiet forecast names weekday clusters in plain language", async () => {
  const { findQuietForecast, buildMonthlyReview } = await import(
    "../src/lib/patterns.mjs"
  );

  // Fixed clock: Wednesday 2026-08-26. Sundays are 23rd, 16th, 9th, 2nd.
  const now = new Date("2026-08-26T12:00:00Z");
  const sundayAt = (daysAgoSunday, hour) => {
    // 2026-08-23 was a Sunday; step back in whole weeks, then set the hour.
    const d = new Date(Date.UTC(2026, 7, 23 - daysAgoSunday, hour, 15));
    return d.toISOString();
  };
  const item = (text, created_at) => ({
    household_id: "h",
    id: `forecast-${text}-${created_at}`,
    text,
    noticed_by: "Alex",
    noticed_by_color: "#6366f1",
    created_at,
  });

  const clustered = [
    item("Put the bins out", sundayAt(0, 20)),
    item("Put the bins out", sundayAt(7, 19)),
    item("Pack the packed lunches", sundayAt(7, 20)),
    item("Put the bins out", sundayAt(14, 18)),
    item("Pack the packed lunches", sundayAt(21, 20)),
    item("Call Marta on Saturday morning", new Date("2026-08-25T10:00:00Z").toISOString()),
  ];
  const forecast = findQuietForecast(clustered, now);
  assert.ok(forecast, "a clear Sunday-evening cluster should forecast");
  assert.equal(forecast.weekday, "Sunday");
  assert.match(forecast.sentence, /cluster on Sunday night\./);
  assert.doesNotMatch(forecast.sentence, /\bscore|points|ranking|assign|must|should\b/iu);

  // Thin evidence stays silent.
  assert.equal(findQuietForecast(clustered.slice(0, 2), now), null);
  assert.equal(findQuietForecast([], now), null);

  // An even spread across days is not a cluster.
  const spread = [0, 1, 2, 3, 4, 5].map((dayOffset) =>
    item(
      `Spread item ${dayOffset}`,
      new Date(now.getTime() - dayOffset * 86_400_000).toISOString(),
    ),
  );
  assert.equal(findQuietForecast(spread, now), null);

  // The monthly review carries the forecast into the product surface.
  const review = buildMonthlyReview(clustered, now);
  assert.equal(review.forecast?.weekday, "Sunday");

  // Future-dated captures cannot create a forecast.
  const future = clustered.map((entry) => ({
    ...entry,
    created_at: new Date(now.getTime() + 86_400_000).toISOString(),
  }));
  assert.equal(findQuietForecast(future, now), null);
});

test("study enrolment is household-authoritative with personal participant ids", async () => {
  const { getOrCreateHouseholdAssignment, getParticipantMembership } = await import(
    "../src/lib/studyEnrolment.mjs"
  );

  // Shared backend stub: one row per household, insert-if-absent.
  let row = null;
  let inserts = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
      if (!row) {
        inserts += 1;
        row = {
          household_study_id: "hs-fixed",
          arm: "insight",
          assigned_at: "2026-08-05T12:00:00Z",
          study_version: "noticed-review-v4",
        };
      }
      return { ok: true, json: async () => ({ data: row }) };
  };

  const partnerADevice = new Map();
  const partnerBDevice = new Map();
  const storageOf = (m) => ({
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
  });

  // Partner A enrols the household; partner B joins on another device.
  const aAssignment = await getOrCreateHouseholdAssignment("hh-uuid-1");
  const bAssignment = await getOrCreateHouseholdAssignment("hh-uuid-1");
  globalThis.fetch = originalFetch;
  assert.equal(inserts, 1, "household arm was randomised twice");
  assert.equal(aAssignment.arm, bAssignment.arm);
  assert.equal(aAssignment.householdStudyId, bAssignment.householdStudyId);
  assert.equal(aAssignment.studyVersion, "noticed-review-v4");

  const aId = getParticipantMembership(storageOf(partnerADevice), aAssignment).participantStudyId;
  const bId = getParticipantMembership(storageOf(partnerBDevice), bAssignment).participantStudyId;
  assert.notEqual(aId, bId, "partners must not share participant ids");

  // Reload stability + no raw household ids or arms in local identity store.
  const aReload = getParticipantMembership(storageOf(partnerADevice), aAssignment);
  assert.equal(aReload.participantStudyId, aId);
  const rawA = JSON.stringify([...partnerADevice.values()]);
  assert.ok(!rawA.includes("hh-uuid-1"), "raw household id leaked into participant store");
  assert.ok(!rawA.includes("insight"), "arm leaked into participant store");

  // Control arm never receives the insight layer (source-level guarantee).
  // The review surfaces render only when the study is inactive or the
  // household was assigned to the insight arm.
  const reviewSource = await source("src/components/WeeklyReview.tsx");
  assert.match(reviewSource, /!studyActive \|\| studyArm === "insight"/);
});
;

test("the invisible-work memory ritual detects rhythms and keeps the reveal gated", async () => {
  const [memory, panel, board, feed, readme] = await Promise.all([
    source("src/lib/memory.ts"),
    source("src/components/InvisibleWorkMemory.tsx"),
    source("src/components/Board.tsx"),
    source("src/components/ItemsFeed.tsx"),
    source("README.md"),
  ]);

  assert.match(memory, /detectRecurringWork/);
  // Named for the stored fact: the partner MARKED these done. "Handled"
  // implied who did the work, which the board does not record.
  assert.match(memory, /markedDoneByOtherThisWeek/);
  assert.doesNotMatch(memory, /handledByOtherThisWeek/);
  assert.match(memory, /scoreRecallGuess/);
  assert.match(panel, /What do you think your partner got done this week\?/);
  assert.match(panel, /Reveal this week/);
  assert.match(panel, /That gap is not a\s+grade/);
  assert.match(board, /memoryExperienceEnabled && !memoryRevealed/);
  assert.match(board, /hiddenCount/);
  assert.match(feed, /tucked behind this week/);
  assert.match(readme, /invisible-work memory panel/);
});

test("the memory check reads the screen's week and never wipes a half-typed answer", async () => {
  const [board, panel] = await Promise.all([
    source("src/components/Board.tsx"),
    source("src/components/InvisibleWorkMemory.tsx"),
  ]);

  // The memory check is about THIS week, so the board must read the same
  // screen clock as every panel below it. Board used to render the provider
  // as its own child and call `markedDoneByOtherThisWeek` with no clock at
  // all, memoised on the item list alone — so the hidden set stayed frozen at
  // the real time of the last item change. A tab left open across Sunday
  // midnight kept hiding last week's partner-done rows behind a memory check
  // that had already moved on to the new week. The provider now sits above
  // the body that calls `useClock()`.
  assert.match(board, /<ClockProvider>/);
  assert.match(board, /<BoardContent/);
  assert.match(board, /function BoardContent\(/);
  assert.match(board, /useClock\(\)/);
  assert.match(
    board,
    /markedDoneByOtherThisWeek\(\s*confirmedItems,\s*membership\.user_id,\s*membership\.display_name,\s*new Date\(/,
  );
  assert.match(board, /\[confirmedItems, currentWeek, membership\.display_name, membership\.user_id\]/);

  // The hydration effect used to depend on `actual`, whose identity changed
  // on every fifteen-second clock tick (a new Date object) and every poll
  // that changed the board, and each run reset `guess` from storage —
  // erasing a half-written memory answer mid-sentence. It now runs only when
  // the week (or the viewer) changes, and the revealed comparison is derived.
  const hydrationStart = panel.indexOf("useEffect(");
  assert.ok(hydrationStart >= 0, "the hydration effect must be present");
  const hydration = panel.slice(hydrationStart, panel.indexOf("function revealReview"));
  assert.match(hydration, /setGuess\(stored\?\.guess \?\? ""\)/);
  assert.match(hydration, /\}, \[onReviewChange, storageKey\]\);/);
  assert.doesNotMatch(hydration, /\[actual, onReviewChange, storageKey\]/);
  assert.match(panel, /const result = useMemo\(/);
  assert.doesNotMatch(panel, /setResult\(/);
});

test("the quiet forecast projects recent rhythms without inventing deadlines", async () => {
  const { forecastUpcomingWork, formatForecastWhen } = await import(
    "../src/lib/forecast.mjs"
  );
  const now = new Date(2026, 7, 26, 12); // Wednesday
  const capture = (daysAgo, text, extra = {}) => {
    const date = new Date(now);
    date.setDate(date.getDate() - daysAgo);
    return { text, created_at: date.toISOString(), ...extra };
  };

  const forecast = forecastUpcomingWork([
    capture(3, "Check school requirements"), // Sunday
    capture(10, "School requirements"),
    capture(17, "Check school requirements for next week"),
    capture(2, "Book a dentist appointment"), // one-off, not a rhythm
    capture(10, "Buy washing powder", { pending: true }),
    capture(-4, "Future school requirements"),
  ], now);

  assert.equal(forecast.length, 1);
  // Labelled by the most recent wording, which is the one the household is
  // using now — previously it was the shortest tied phrase, which could name
  // a rhythm after a one-off.
  assert.equal(forecast[0].label, "Check school requirements");
  assert.equal(forecast[0].typicalDay, "Sunday");
  assert.equal(forecast[0].daysUntil, 4);
  assert.equal(forecast[0].weeksSeen, 3);
  assert.equal(forecast[0].consistency, 1);
  assert.equal(formatForecastWhen(forecast[0].nextDate, now), "Sunday");

  // A forecast stays quiet when its only evidence is pending, future, or stale.
  const silent = forecastUpcomingWork([
    capture(100, "Old school requirements"),
    capture(107, "Old school requirements"),
    capture(10, "Pending supplies", { pending: true }),
    capture(-7, "Future supplies"),
  ], now);
  assert.deepEqual(silent, []);

  // A rhythm whose typical day is TODAY must not project a eighth-day item
  // under a seven-day horizon. The "already captured today" branch used to
  // set daysUntil = 7 and the `> horizon` guard let it through.
  const sunday = new Date(2026, 7, 23, 12); // Sunday
  const onSunday = (daysAgo, text) => {
    const date = new Date(sunday);
    date.setDate(date.getDate() - daysAgo);
    return { text, created_at: date.toISOString() };
  };
  const sameDay = forecastUpcomingWork([
    onSunday(0, "Put the bins out"),
    onSunday(7, "Put the bins out"),
    onSunday(14, "Put the bins out"),
  ], sunday);
  assert.deepEqual(sameDay, []);

  const [review, board, readme] = await Promise.all([
    source("src/components/WeeklyReview.tsx"),
    source("src/components/Board.tsx"),
    source("README.md"),
  ]);
  assert.match(review, /Nothing is assigned, added, or sent/);
  assert.match(review, /What may surface next/);
  assert.match(board, /<WeeklyReview/);
  assert.match(readme, /quiet forecast/);
});

test("the board is ordered capture, noticed, reflection, then secondary panels", async () => {
  const [board, disclosure] = await Promise.all([
    source("src/components/Board.tsx"),
    source("src/components/Disclosure.tsx"),
  ]);

  // Order matters as much as presence: the primary action has to come first,
  // and the shared record before the review layer. This used to be wrong for
  // the first item, with two admin panels sitting above the capture box.
  //
  // Matched as JSX tags, for the same reason the disclosure check below is:
  // the import statements at the top of the file would otherwise satisfy the
  // check without proving anything. The capture bar used to be found by its
  // tag followed by its first prop, which made the check fail when the props
  // were reordered — a formatting change, not a change of order.
  const levels = [
    ["capture", "<CaptureBar"],
    ["noticed", 'aria-labelledby="board-noticed"'],
    ["reflection", 'aria-labelledby="board-reflection"'],
    ["secondary", "<Disclosure"],
  ].map(([name, needle]) => [name, board.indexOf(needle)]);

  for (const [name, index] of levels) {
    assert.ok(index >= 0, `the ${name} level must be present`);
  }
  for (let i = 1; i < levels.length; i += 1) {
    assert.ok(
      levels[i][1] > levels[i - 1][1],
      `"${levels[i][0]}" must come after "${levels[i - 1][0]}"`,
    );
  }

  // Administration, invitations and research consent all live inside the
  // disclosure rather than competing with the board for attention.
  // Matched as JSX tags, not bare names: the import statements at the top of
  // the file would otherwise satisfy the check without proving anything.
  const disclosureAt = board.indexOf("<Disclosure");
  for (const admin of ["<InvitePanel", "<HouseholdSettings", "<StudyPanel"]) {
    assert.ok(
      board.indexOf(admin) > disclosureAt,
      `${admin} must live inside the disclosure`,
    );
  }

  // Each level is a labelled landmark region, so the page can be navigated by
  // heading rather than walked element by element.
  assert.match(board, /<section aria-labelledby="board-capture"/);

  // The disclosure must be a real accessible control, not a styled div.
  assert.match(disclosure, /aria-expanded=\{open\}/);
  assert.match(disclosure, /aria-controls=\{panelId\}/);
  assert.match(disclosure, /useId/);
  assert.match(disclosure, /hidden=\{!open\}/);
  assert.match(disclosure, /type="button"/);
  // Touch target: the whole row is the control, not just the arrow.
  assert.match(disclosure, /min-h-11/);
});

test("the review ends on its closing question, and no step is a heading over nothing", async () => {
  const [review, panel, memory] = await Promise.all([
    source("src/components/WeeklyReview.tsx"),
    source("src/components/InvisibleWorkMemory.tsx"),
    source("src/lib/memory.ts"),
  ]);

  // The optional check-in is a survey of the week. It used to sit between the
  // closing question and the button that ends the review, which put a rating
  // scale between the ritual's last word and its finish. The review ends on
  // the only part of it that asks for a decision.
  const checkIn = review.indexOf("<ReviewPulse");
  const closing = review.indexOf('data-testid="next-week-change"');
  assert.ok(checkIn >= 0, "the optional check-in must be present");
  assert.ok(closing >= 0, "the closing step must be present");
  assert.ok(
    checkIn < closing,
    "the check-in must come before the closing question, not after it",
  );

  // No step is a heading over nothing. Every step says something when the
  // evidence is thin; the third one used to be the exception, because the
  // memory panel decides for itself whether it has anything to ask.
  assert.match(review, /Nothing looks like it went unnoticed yet\./);

  // One answer, two readers: the panel and the step cannot disagree about
  // whether there is anything to recall, because they ask the same question.
  assert.match(review, /hasInvisibleWorkToRecall/);
  assert.match(panel, /hasInvisibleWorkToRecall/);
  assert.match(memory, /export function hasInvisibleWorkToRecall/);
});

/**
 * A margin is not a space.
 *
 * Several rows draw a suffix beside their text — "· open since March",
 * "· leaves no trace", "saving…" — and separate the two with a Tailwind
 * margin. A margin exists only in CSS, so the accessible text and the copied
 * text had the two welded together: "Admin· leaves no trace",
 * "Bins go out on Tuesdaysaving…", "1What happened".
 *
 * The same defect appeared in six places, so it gets one guard rather than six
 * assertions: any span whose only separation from what precedes it is an
 * `ml-` margin must be preceded by an explicit text space.
 */
test("no row separates a suffix from its text with a margin alone", async () => {
  const components = await readdir(path.join(appRoot, "src/components"));

  const offenders = [];
  let inspected = 0;

  for (const file of components.filter((name) => name.endsWith(".tsx"))) {
    const raw = await source(`src/components/${file}`);
    // JSX comments may sit between the space and the span; they are not text.
    const text = raw.replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

    for (const match of text.matchAll(/<span\s+className="ml-[0-9]/g)) {
      const before = text.slice(Math.max(0, match.index - 80), match.index);
      // Only spans that follow something. A span that opens a block has no
      // preceding text to weld to.
      if (!/[}>]\s*$/.test(before)) continue;
      inspected += 1;
      if (!/\{" "\}/.test(before)) {
        offenders.push(`${file}:${text.slice(0, match.index).split("\n").length}`);
      }
    }
  }

  // A guard that inspects nothing passes for the wrong reason.
  assert.ok(inspected >= 6, `expected to inspect the spaced spans, saw ${inspected}`);
  assert.deepEqual(
    offenders,
    [],
    `these spans are separated by a margin and not by a space: ${offenders.join(", ")}`,
  );
});

test("a withdrawn capture's row stops reading as open", async () => {
  const [feed, filter] = await Promise.all([
    source("src/components/ItemsFeed.tsx"),
    source("src/lib/boardFilter.mjs"),
  ]);

  // A withdrawn capture is excluded from every derived surface, so its own row
  // must not keep saying "this exists", "open for N weeks", or offer the done
  // mark and the carry control — those would treat it as open load again.
  assert.match(feed, /if \(retracted\) return "";/);
  assert.match(feed, /!resolved && !pending && !retracted \? openAgePhrase\(item, now\) : null/);
  assert.match(feed, /disabled=\{pending \|\| saving \|\| retracted\}/);
  assert.match(feed, /onCarry && !retracted/);
  assert.match(feed, /"Withdrawn \\u2014 put it back first"/);

  // And the board filters agree: neither "Still open" nor "Done" nor "Someone
  // on it" may count a withdrawn row.
  assert.match(filter, /filter === "open" && \(item\.resolved \|\| item\.retracted_at\)/);
  assert.match(filter, /filter === "done" && \(!item\.resolved \|\| item\.retracted_at\)/);
  assert.match(
    filter,
    /item\.retracted_at \|\| \(!item\.carried_by_user_id && !item\.responsibility_carried_by\)/,
  );
});

test("weekly review engagement joins opens to the member-week that captured", async () => {
  const metrics = await source("src/lib/server/productMetrics.ts");

  // The numerator used to count every weekly_review_opened row, while the
  // denominator counted only member-weeks where that member captured — so an
  // open by someone who did not capture that week pushed the "proportion"
  // above 1 (a household where one person captures and the other opens the
  // review scored 2.0). The open must be joined to the same member-week.
  assert.match(
    metrics,
    /r\.name = 'weekly_review_opened' AND r\.member_seat IS NOT NULL\s+AND EXISTS \(/,
  );
  assert.match(metrics, /capture\.household_id = r\.household_id/);
  assert.match(metrics, /capture\.member_seat = r\.member_seat/);
  assert.match(metrics, /capture\.week_key = r\.week_key/);
});
