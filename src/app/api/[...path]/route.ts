import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDatabase } from "@/lib/server/db";
import { BackendError } from "@/lib/server/errors";
import { assertRateLimit, rateLimitKey, requestFingerprint } from "@/lib/server/rateLimit";
import { CLIENT_SIGNAL_NAMES, recordProductSignal } from "@/lib/server/signals";
import { requireMember } from "@/lib/server/membership";
import { apiRouteLabel, recordApiDiagnostic } from "@/lib/server/telemetry";
import { listAuditEvents, listHouseholdHistory } from "@/lib/server/auditLog";
import { SESSION_DAYS, authenticateSession, createSession, hashPassword, registerUser, revokeSession, verifyPassword } from "@/lib/server/auth";
import {
  acceptInvitation,
  createInvitation,
  listInvitations,
  revokeInvitation,
} from "@/lib/server/invitations";
import {
  clearItemResolutionScope,
  createItem,
  listItems,
  setItemCarriedBy,
  setItemResolutionScope,
  setItemResolved,
  setItemRetracted,
} from "@/lib/server/items";
import {
  accountDeletionRequirements,
  changePassword,
  claimLegacyHousehold,
  createHousehold,
  deleteAccount,
  deleteHousehold,
  enrollStudy,
  leaveHousehold,
  listHouseholdMembers,
  listMemberships,
  removeMember,
  renameHousehold,
  transferOwnership,
  updateMembershipProfile,
} from "@/lib/server/noticed";
import { completePasswordRecovery, requestPasswordRecovery, recoveryEnabled } from "@/lib/server/recovery";
import {
  listResponsibilityCarries,
  setResponsibilityCarried,
} from "@/lib/server/responsibilities";
import { buildHouseholdExport } from "@/lib/server/export";
import { requirePassword } from "@/lib/server/validation";
import { etagForItems, etagMatches } from "@/lib/connection.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SESSION_COOKIE = "noticed_session";
/** Defence in depth: reject an oversized body before JSON parsing it. */
const MAX_BODY_BYTES = 16 * 1024;

type Context = { params: Promise<{ path: string[] }> };

function sessionCookie(token: string, expires: Date) {
  const configuredOrigin = process.env.NOTICED_APP_ORIGIN;
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    secure: configuredOrigin ? configuredOrigin.startsWith("https://") : process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires,
  };
}

/**
 * Reject cross-origin writes without rejecting legitimate ones.
 *
 * The subtle part is what "this origin" means. request.nextUrl.origin is NOT
 * a reliable answer: Next builds it from its own notion of the host, which in
 * practice comes back as "localhost" (or the bound port) rather than the
 * host:port the browser actually addressed. Comparing Origin against it made
 * every sign-up fail with "Request origin is not allowed" on anything that was
 * not served from exactly that spelling of the host.
 *
 * So when no origin is configured, compare the authority the request arrived
 * on, which is the Host header. That is also precisely the comparison the
 * browser itself makes when deciding whether a request is same-origin, and it
 * stays safe: an attacker who could set Host on a forged request would also
 * have to set Origin, and a browser will not let a cross-origin page choose
 * its own Origin value.
 *
 * Behind a TLS-terminating proxy, set NOTICED_APP_ORIGIN to the public origin
 * and that takes precedence.
 */
function assertSameOrigin(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site") throw new BackendError(403, "cross_site_request", "Cross-site request blocked");

  const origin = request.headers.get("origin");
  if (!origin) return;

  const configured = process.env.NOTICED_APP_ORIGIN;
  if (configured) {
    if (origin !== configured) {
      throw new BackendError(403, "invalid_origin", "Request origin is not allowed");
    }
    return;
  }

  const host = request.headers.get("host");
  if (!host) {
    throw new BackendError(403, "invalid_origin", "Request origin is not allowed");
  }

  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new BackendError(403, "invalid_origin", "Request origin is not allowed");
  }

  if (originHost.toLowerCase() !== host.toLowerCase()) {
    throw new BackendError(403, "invalid_origin", "Request origin is not allowed");
  }
}

async function body(request: NextRequest): Promise<Record<string, unknown>> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new BackendError(413, "payload_too_large", "Request body is too large");
  }
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) {
      throw new BackendError(413, "payload_too_large", "Request body is too large");
    }
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof BackendError) throw error;
    throw new BackendError(400, "invalid_json", "A JSON object body is required");
  }
}

function authenticated(request: NextRequest) {
  const user = authenticateSession(getDatabase(), request.cookies.get(SESSION_COOKIE)?.value);
  if (!user) throw new BackendError(401, "authentication_required", "Sign in to continue");
  return user;
}

function okay(data: unknown, status = 200) {
  return NextResponse.json({ data }, { status, headers: { "Cache-Control": "no-store" } });
}

async function dispatch(request: NextRequest, context: Context) {
  const segments = (await context.params).path;
  const db = getDatabase();
  const method = request.method;

  if (method !== "GET") assertSameOrigin(request);

  if (segments[0] === "health" && method === "GET") {
    db.prepare("SELECT 1").get();
    return okay({ status: "ok", service: "noticed", time: new Date().toISOString() });
  }

  if (segments[0] === "auth" && segments[1] === "register" && segments.length === 2 && method === "POST") {
    const input = await body(request);
    const fingerprint = requestFingerprint(request);
    assertRateLimit("register:global", 50, 60_000);
    assertRateLimit(`register:${fingerprint}`, 5, 10 * 60_000);
    const user = await registerUser(db, input.email, input.password);
    const session = createSession(db, user.id, SESSION_DAYS);
    const response = okay({ session: { user }, user }, 201);
    response.cookies.set(sessionCookie(session.token, session.expiresAt));
    return response;
  }
  if (segments[0] === "auth" && segments[1] === "login" && segments.length === 2 && method === "POST") {
    const input = await body(request);
    const fingerprint = requestFingerprint(request);
    const emailKey = rateLimitKey("login-email", String(input.email ?? "").trim().toLowerCase());
    assertRateLimit(`login:${fingerprint}`, 30, 10 * 60_000);
    assertRateLimit(emailKey, 10, 10 * 60_000);
    const user = await verifyPassword(db, input.email, input.password);
    const session = createSession(db, user.id, SESSION_DAYS);
    const response = okay({ session: { user }, user });
    response.cookies.set(sessionCookie(session.token, session.expiresAt));
    return response;
  }
  if (segments[0] === "auth" && segments[1] === "session" && segments.length === 2 && method === "GET") {
    const user = authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
    return okay({ session: user ? { user } : null });
  }
  // The completion endpoint is a distinct route, not a recovery REQUEST with
  // extra segments. While recovery is off it answers 501; once an operator has
  // configured a transport it consumes the emailed token and sets the new
  // password. Without this branch the prefix rule below would email a reset
  // link instead of redeeming it.
  if (segments[0] === "auth" && segments[1] === "recovery" && segments[2] === "complete" && segments.length === 3) {
    if (!recoveryEnabled()) {
      return NextResponse.json(
        { error: { code: "recovery_unavailable", message: "Password recovery is not configured on this server." } },
        { status: 501 },
      );
    }
    if (method !== "POST") return new NextResponse(null, { status: 404 });
    const input = await body(request);
    const fingerprint = requestFingerprint(request);
    assertRateLimit(`recovery-complete:${fingerprint}`, 10, 60 * 60_000);
    // rateLimitKey digests the value: the bearer token never enters a map key.
    assertRateLimit(
      rateLimitKey("recovery-complete-token", String(input.token ?? "")),
      10,
      60 * 60_000,
    );
    const newPasswordHash = await hashPassword(requirePassword(input.newPassword));
    await completePasswordRecovery(db, input.token, newPasswordHash);
    return okay(true);
  }
  if (segments[0] === "auth" && segments[1] === "recovery" && segments.length === 2 && method === "POST") {
    const input = await body(request);
    const fingerprint = requestFingerprint(request);
    // Respond identically whether or not the address exists: a different
    // answer for a known account would turn this into an enumeration oracle.
    assertRateLimit(`recovery:${fingerprint}`, 10, 60 * 60_000);
    assertRateLimit(
      rateLimitKey("recovery-email", String(input.email ?? "").trim().toLowerCase()),
      5,
      60 * 60_000,
    );
    return okay(await requestPasswordRecovery(db, input.email), 202);
  }
  if (segments[0] === "auth" && segments[1] === "recovery-status" && segments.length === 2 && method === "GET") {
    // Lets the UI hide a control that genuinely cannot work, instead of
    // offering a recovery screen that silently does nothing.
    return okay({ enabled: recoveryEnabled() });
  }
  if (segments[0] === "auth" && segments[1] === "logout" && segments.length === 2 && method === "POST") {
    const user = authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
    revokeSession(db, user?.sessionId);
    const response = new NextResponse(null, { status: 204 });
    response.cookies.set({ ...sessionCookie("", new Date(0)), maxAge: 0 });
    return response;
  }

  const user = authenticated(request);

  if (segments[0] === "auth" && segments[1] === "password" && segments.length === 2 && method === "POST") {
    const input = await body(request);
    const fingerprint = requestFingerprint(request);
    assertRateLimit(`password:${fingerprint}`, 10, 60 * 60_000);
    assertRateLimit(rateLimitKey("password-user", user.id), 5, 60 * 60_000);
    // Requires the current password even though the caller is signed in, so an
    // unattended or borrowed session cannot take the account over.
    const nextPassword = requirePassword(input.newPassword);
    const result = await changePassword(
      db,
      user.id,
      user.sessionId,
      input.currentPassword,
      nextPassword,
    );
    const response = okay({
      revokedSessions: result.revokedSessions,
      session: { user },
    });
    // A credential change ends every session that predates it, including this
    // one; the fresh token below is the replacement.
    response.cookies.set(sessionCookie(result.session.token, result.session.expiresAt));
    return response;
  }

  if (segments[0] === "auth" && segments[1] === "account" && segments.length === 2 && method === "GET") {
    return okay(accountDeletionRequirements(db, user.id));
  }

  if (segments[0] === "auth" && segments[1] === "account" && segments.length === 2 && method === "DELETE") {
    const input = await body(request);
    const fingerprint = requestFingerprint(request);
    assertRateLimit(`account-delete:${fingerprint}`, 5, 60 * 60_000);
    assertRateLimit(rateLimitKey("account-delete-user", user.id), 3, 60 * 60_000);
    // Ownership constraints are enforced server-side in deleteAccount; the
    // flag only expresses which of the two documented choices was made. The
    // response is deliberately empty — this endpoint's caller is about to be
    // signed out, and there is nothing on the far side to show a summary to.
    deleteAccount(db, user.id, { deleteHouseholds: input.deleteHouseholds === true });
    revokeSession(db, user.sessionId);
    // Clear the cookie as well as the row: the row alone would still leave a
    // stale token in the browser until it expires, on an account that no
    // longer exists to be matched against.
    const cleared = new NextResponse(null, { status: 204 });
    cleared.cookies.set({ ...sessionCookie("", new Date(0)), maxAge: 0 });
    return cleared;
  }

  if (segments[0] === "memberships" && method === "GET") {
    return okay(listMemberships(db, user.id, request.nextUrl.searchParams.get("householdId")));
  }
  if (segments[0] === "households" && segments.length === 1 && method === "POST") {
    const input = await body(request);
    return okay(createHousehold(db, user.id, input.displayName, input.color), 201);
  }
  if (segments[0] === "households" && segments[1] === "accept" && segments.length === 2 && method === "POST") {
    const input = await body(request);
    // The only invitation route reachable with a token rather than an id, and
    // therefore the only one an attacker can spray without holding anything.
    // The token is 32 bytes so guessing it is hopeless, but every attempt
    // still costs a SHA-256 and a database lookup, and nothing here used to
    // bound how many attempts a session could make. Two limits, because they
    // guard different things: per user stops one account looping, and per
    // request fingerprint stops many accounts from one host sharing the budget.
    assertRateLimit(rateLimitKey("invitation-accept", user.id), 20, 60_000);
    assertRateLimit(`invitation-accept-fp:${requestFingerprint(request)}`, 60, 60_000);
    return okay(acceptInvitation(db, user.id, input.token, input.displayName, input.color));
  }
  if (segments[0] === "households" && segments[1] === "claim-legacy" && segments.length === 2 && method === "POST") {
    if (process.env.NOTICED_ENABLE_LEGACY_CLAIM !== "1") {
      throw new BackendError(404, "legacy_claim_disabled", "Legacy household migration is disabled");
    }
    const input = await body(request);
    assertRateLimit(rateLimitKey("legacy-claim", user.id), 5, 60 * 60_000);
    // Hash the candidate code too, so one account cannot enumerate codes and
    // the limiter map never stores raw legacy codes.
    assertRateLimit(
      rateLimitKey("legacy-code", String(input.legacyCode ?? "").trim().toLowerCase()),
      10,
      60 * 60_000,
    );
    return okay(claimLegacyHousehold(db, user.id, input.legacyCode, input.displayName, input.color));
  }

  const householdId = segments[1];
  if (segments[0] === "households" && householdId) {
    if (segments.length === 2 && method === "DELETE") return okay(deleteHousehold(db, user.id, householdId));
    if (segments[2] === "invitations" && segments.length === 3 && method === "GET") {
      return okay(listInvitations(db, user.id, householdId));
    }
    if (segments[2] === "invitations" && segments.length === 3 && method === "POST") {
      // The service already bounds this per household with a 60-second cooldown
      // and a cap of five live invitations. This is the layer above it, so a
      // compromised owner session cannot turn the cooldown into a bulk token
      // generator by walking a list of household ids.
      assertRateLimit(rateLimitKey("invitation-create", user.id), 10, 60_000);
      return okay(createInvitation(db, user.id, householdId), 201);
    }
    if (segments[2] === "invitations" && segments[3] && method === "DELETE") {
      assertRateLimit(rateLimitKey("invitation-revoke", user.id), 30, 60_000);
      return okay(revokeInvitation(db, user.id, householdId, segments[3]));
    }
    if (segments[2] === "members" && segments.length === 3 && method === "GET") {
      return okay(listHouseholdMembers(db, user.id, householdId));
    }
    if (segments[2] === "members" && segments[3] && method === "DELETE") {
      return okay(removeMember(db, user.id, householdId, segments[3]));
    }
    if (segments[2] === "transfer" && method === "POST") {
      const input = await body(request);
      return okay(transferOwnership(db, user.id, householdId, String(input.userId || "")));
    }
    if (segments[2] === "leave" && method === "POST") return okay(leaveHousehold(db, user.id, householdId));
    if (segments[2] === "rename" && method === "PATCH") {
      const input = await body(request);
      assertRateLimit(rateLimitKey("household-rename", user.id), 30, 60_000);
      return okay(renameHousehold(db, user.id, householdId, input.name));
    }
    if (segments[2] === "profile" && method === "PATCH") {
      const input = await body(request);
      assertRateLimit(rateLimitKey("household-profile", user.id), 60, 60_000);
      const updated = updateMembershipProfile(db, user.id, householdId, input.displayName, input.color);
      return okay({
        household_id: updated.household_id,
        household_name: updated.household_name,
        user_id: updated.user_id,
        role: updated.role,
        display_name: updated.display_name,
        color: updated.color,
      });
    }
    if (segments[2] === "audit" && method === "GET") return okay(listAuditEvents(db, user.id, householdId));
    if (segments[2] === "history" && method === "GET") return okay(listHouseholdHistory(db, user.id, householdId));
    if (segments[2] === "study" && method === "POST") return okay(enrollStudy(db, user.id, householdId));
    // Product signals from the review layer. Three properties here matter:
    // membership is proven (not just the household id in the URL), the name
    // is from the closed client-side subset (capture and membership events
    // are written server-side and cannot be claimed over HTTP), and a write
    // is idempotent per week for weekly events — retrying a lost request
    // cannot inflate engagement. The name is content-free; a client cannot
    // submit arbitrary text.
    if (segments[2] === "signals" && method === "POST") {
      const input = await body(request);
      requireMember(db, householdId, user.id);
      assertRateLimit(rateLimitKey("signal", user.id), 30, 60_000);
      const name = String(input.name ?? "");
      if (CLIENT_SIGNAL_NAMES.has(name)) {
        recordProductSignal(db, { householdId, name, userId: user.id });
      }
      // Deliberately the same answer for accepted and ignored names: the
      // endpoint is instrumentation, not an oracle for which names exist.
      return okay(true);
    }
    if (segments[2] === "items" && method === "GET") {
      // The board polls this endpoint every twenty seconds, and most of those
      // polls find nothing. Answering with the whole list every time spends
      // somebody's mobile data on a copy of a screen they are not looking at,
      // so the list carries a validator and the client may ask "has this
      // changed since <validator>?" — answered with an empty response.
      //
      // The validator travels as a query parameter rather than in an
      // `If-None-Match` header, because a browser silently drops that header
      // when it is set by script: it is on the Fetch specification's list of
      // forbidden request headers. A query parameter is never stripped, and
      // nothing is stored in a cache to be revalidated by the browser either.
      //
      // Membership is checked before the rows are read, so a guessed
      // household id is denied exactly as everywhere else.
      const items = listItems(db, user.id, householdId);
      const etag = etagForItems(items);
      const asked = request.nextUrl.searchParams.get("ifChangedSince");
      if (asked && etagMatches(asked, etag)) {
        return new NextResponse(null, {
          status: 304,
          headers: { ETag: etag, "Cache-Control": "no-store" },
        });
      }
      return NextResponse.json(
        { data: items },
        { status: 200, headers: { "Cache-Control": "no-store", ETag: etag } },
      );
    }
    if (segments[2] === "items" && method === "POST") {
      const input = await body(request);
      return okay(createItem(db, user.id, householdId, input.text, input.clientNonce), 201);
    }
    // Standing responsibilities this household has said somebody has. Read-only
    // and membership-scoped, so a guessed household id is denied by
    // `requireMember` inside the service rather than answered with an empty
    // list that would confirm the id exists.
    if (segments[2] === "responsibilities" && method === "GET") {
      return okay(listResponsibilityCarries(db, user.id, householdId));
    }
    // The household's whole record, in a form they keep. This is a file
    // download rather than an API response, so it deliberately does NOT use
    // `okay()` — a `{ data: ... }` envelope around a CSV would be a corrupt
    // file, not a JSON body the client could unwrap.
    //
    // Membership is enforced inside the service, before any row is read, so a
    // guessed household id gets the same denial as everywhere else rather than
    // an empty download that confirms the id exists.
    if (segments[2] === "export" && segments.length === 3 && method === "GET") {
      const requested = request.nextUrl.searchParams.get("format") ?? "json";
      // Anything unrecognised falls back to JSON rather than erroring: the
      // export is a take-away, and a person clicking a link should never hit a
      // failure page because of a hand-edited query string.
      const format: "json" | "csv" = requested === "csv" ? "csv" : "json";
      const result = buildHouseholdExport(db, user.id, householdId, format);
      return new NextResponse(result.body, {
        status: 200,
        headers: {
          "Content-Type": result.contentType,
          "Content-Disposition": `attachment; filename="${result.filename}"`,
          // A file download must not be cached by a proxy: it is the only
          // endpoint on this route whose contents are a complete copy of the
          // household, so a shared cache must never be able to hold it.
          "Cache-Control": "no-store, private",
        },
      });
    }
  }
  if (segments[0] === "items" && segments[1] && segments[2] === "resolved" && method === "PATCH") {
    const input = await body(request);
    assertRateLimit(rateLimitKey("item-resolve", user.id), 120, 60_000);
    return okay(setItemResolved(db, user.id, segments[1], input.resolved));
  }

  // Optional, low-friction attribution: who actually did the work, in the
  // household's own words. Separate from the done mark on purpose — asking
  // every time would be exactly the friction that turns a shared memory into
  // a chore rota — and it never assigns, schedules or notifies.
  if (segments[0] === "items" && segments[1] && segments[2] === "attribution" && method === "PATCH") {
    const input = await body(request);
    assertRateLimit(rateLimitKey("item-attribution", user.id), 120, 60_000);
    return okay(setItemResolutionScope(db, user.id, segments[1], input.scope));
  }
  if (segments[0] === "items" && segments[1] && segments[2] === "attribution" && method === "DELETE") {
    return okay(clearItemResolutionScope(db, user.id, segments[1]));
  }

  // Carrying a thing right now: self-declared and nothing else.
  //
  // Note what this route does NOT accept. There is no userId, no target, no
  // assignee, no due date — the body carries a single boolean, and the carrier
  // is always the signed-in member. There is deliberately no sibling route
  // that could name somebody else, which is what makes an assignment or a rota
  // impossible through this API rather than merely unavailable in the UI.
  if (segments[0] === "items" && segments[1] && segments[2] === "carrying" && method === "PATCH") {
    const input = await body(request);
    assertRateLimit(rateLimitKey("item-carrying", user.id), 120, 60_000);
    return okay(setItemCarriedBy(db, user.id, segments[1], input.carrying));
  }

  // Withdrawing a capture that was wrong.
  //
  // Same shape as the carrying route on purpose: the body carries one boolean
  // and the actor is always the signed-in member. There is no target, so no
  // client can retract somebody else's observation even if it wanted to; the
  // service layer additionally requires the capturer to be the caller.
  if (segments[0] === "items" && segments[1] && segments[2] === "retracted" && method === "PATCH") {
    const input = await body(request);
    assertRateLimit(rateLimitKey("item-retraction", user.id), 60, 60_000);
    return okay(setItemRetracted(db, user.id, segments[1], input.retracted));
  }

  // Carrying a whole RESPONSIBILITY — "groceries are on me" — rather than one
  // item. This is the standing thing, so it survives the next "buy milk" and
  // gives a household the continuity they never had.
  //
  // The same guarantee as the two routes above, and it is the load-bearing part:
  // the body is one boolean, the carrier is always the signed-in member, and
  // there is no target anywhere. Nothing in this API can put a responsibility on
  // somebody else. A shared load moves because the person holding it puts it
  // down and the other person picks it up — never because one of them assigned
  // it. Adding a `userId` here would turn Noticed into a rota, which is the one
  // thing this product must not become.
  if (
    segments[0] === "households" &&
    segments[1] &&
    segments[2] === "responsibilities" &&
    segments[3] &&
    segments[4] === "carrying" &&
    method === "PATCH"
  ) {
    const input = await body(request);
    assertRateLimit(rateLimitKey("responsibility-carrying", user.id), 120, 60_000);
    return okay(
      setResponsibilityCarried(db, user.id, segments[1], segments[3], input.carrying),
    );
  }

  throw new BackendError(404, "not_found", "Route not found");
}

async function handler(request: NextRequest, context: Context) {
  const startedAt = Date.now();
  const requestId = randomUUID();
  const route = apiRouteLabel((await context.params).path, request.method);

  try {
    const response = await dispatch(request, context);
    const durationMs = Date.now() - startedAt;
    if (durationMs >= 1_000) {
      recordApiDiagnostic({
        requestId,
        route,
        method: request.method,
        status: response.status,
        code: "slow_request",
        durationMs,
      });
    }
    response.headers.set("X-Request-ID", requestId);
    return response;
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    if (error instanceof BackendError) {
      recordApiDiagnostic({
        requestId,
        route,
        method: request.method,
        status: error.status,
        code: error.code,
        durationMs,
      });
      const response = NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
      response.headers.set("X-Request-ID", requestId);
      return response;
    }

    recordApiDiagnostic({
      requestId,
      route,
      method: request.method,
      status: 500,
      code: "internal_error",
      durationMs,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    const response = NextResponse.json(
      { error: { code: "internal_error", message: "An unexpected error occurred" } },
      { status: 500 },
    );
    response.headers.set("X-Request-ID", requestId);
    return response;
  }
}

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const DELETE = handler;
