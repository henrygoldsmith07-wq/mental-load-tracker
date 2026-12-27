import test from "node:test";
import assert from "node:assert/strict";
import { apiRouteLabel } from "../src/lib/server/telemetry.ts";

/**
 * Every route the API serves has a bounded diagnostic label.
 *
 * `recordApiDiagnostic` logs slow requests (>= 1s) and errors with the label
 * `apiRouteLabel` returns. A real route that falls through to "unknown" cannot
 * be told apart from any other unlabelled path in the log, so a slow export or
 * a failing password change is invisible as a route.
 *
 * The table is the route shapes from `src/app/api/[...path]/route.ts`, with
 * dynamic ids in place of real values.
 */
const ROUTES = [
  [["health"], "GET", "health"],
  [["auth", "register"], "POST", "auth-register"],
  [["auth", "login"], "POST", "auth-login"],
  [["auth", "session"], "GET", "auth-session"],
  [["auth", "recovery", "complete"], "POST", "auth-recovery-complete"],
  [["auth", "recovery"], "POST", "auth-recovery"],
  [["auth", "recovery-status"], "GET", "auth-recovery-status"],
  [["auth", "logout"], "POST", "auth-logout"],
  [["auth", "password"], "POST", "auth-password"],
  [["auth", "account"], "GET", "auth-account"],
  [["auth", "account"], "DELETE", "auth-account"],
  [["memberships"], "GET", "memberships"],
  [["households"], "POST", "household-create"],
  [["households", "accept"], "POST", "household-accept"],
  [["households", "claim-legacy"], "POST", "household-claim-legacy"],
  [["households", "household-secret"], "DELETE", "household-delete"],
  [["households", "household-secret", "invitations"], "GET", "household-invitations"],
  [["households", "household-secret", "invitations"], "POST", "household-invitations"],
  [["households", "household-secret", "invitations", "invite-secret"], "DELETE", "household-invitation"],
  [["households", "household-secret", "members"], "GET", "household-members"],
  [["households", "household-secret", "members", "user-secret"], "DELETE", "household-member"],
  [["households", "household-secret", "transfer"], "POST", "household-transfer"],
  [["households", "household-secret", "leave"], "POST", "household-leave"],
  [["households", "household-secret", "rename"], "PATCH", "household-rename"],
  [["households", "household-secret", "profile"], "PATCH", "household-profile"],
  [["households", "household-secret", "audit"], "GET", "household-audit"],
  [["households", "household-secret", "history"], "GET", "household-history"],
  [["households", "household-secret", "study"], "POST", "household-study"],
  [["households", "household-secret", "signals"], "POST", "household-signal"],
  [["households", "household-secret", "items"], "GET", "household-items"],
  [["households", "household-secret", "items"], "POST", "household-items"],
  [["households", "household-secret", "responsibilities"], "GET", "household-responsibilities"],
  [["households", "household-secret", "export"], "GET", "household-export"],
  [["items", "item-secret", "resolved"], "PATCH", "item-resolved"],
  [["items", "item-secret", "attribution"], "PATCH", "item-attribution"],
  [["items", "item-secret", "attribution"], "DELETE", "item-attribution"],
  [["items", "item-secret", "carrying"], "PATCH", "item-carrying"],
  [["items", "item-secret", "retracted"], "PATCH", "item-retracted"],
  [["households", "household-secret", "responsibilities", "Groceries", "carrying"], "PATCH", "household-responsibility-carrying"],
];

test("every API route has a bounded diagnostic label, never the unknown fallback", () => {
  for (const [segments, method, expected] of ROUTES) {
    const label = apiRouteLabel(segments, method);
    assert.equal(label, expected, `${method} /${segments.join("/")}`);
    assert.notEqual(label, "unknown", `${method} /${segments.join("/")} fell through to unknown`);
  }
});

test("a route label never carries a dynamic identifier from the path", () => {
  for (const [segments, method] of ROUTES) {
    const label = apiRouteLabel(segments, method);
    for (const segment of segments) {
      if (segment === "household-secret" || segment === "item-secret" || segment === "user-secret" || segment === "invite-secret" || segment === "Groceries") {
        assert.ok(!label.includes(segment), `${label} leaked ${segment}`);
      }
    }
  }
});

test("a path that is not a route still reads as unknown", () => {
  assert.equal(apiRouteLabel(["not-a-route"], "GET"), "unknown");
  assert.equal(apiRouteLabel(["households", "household-secret", "not-a-route"], "GET"), "unknown");
  assert.equal(apiRouteLabel(["items", "item-secret", "not-a-route"], "PATCH"), "unknown");
});
