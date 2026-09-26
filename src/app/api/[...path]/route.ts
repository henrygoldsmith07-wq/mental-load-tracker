import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDatabase } from "@/lib/server/db";
import { BackendError } from "@/lib/server/errors";
import { assertRateLimit, rateLimitKey, requestFingerprint } from "@/lib/server/rateLimit";
import {
  acceptInvitation,
  authenticateSession,
  claimLegacyHousehold,
  createHousehold,
  createInvitation,
  createItem,
  createSession,
  deleteHousehold,
  getStudyStatus,
  leaveHousehold,
  listAuditEvents,
  listHouseholdMembers,
  listInvitations,
  listItems,
  listMemberships,
  registerUser,
  removeMember,
  resetPassword,
  revokeInvitation,
  revokeSession,
  setItemResolved,
  setStudyConsent,
  transferOwnership,
  verifyPassword,
} from "@/lib/server/noticed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SESSION_COOKIE = "noticed_session";
const SESSION_DAYS = 30;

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

function assertSameOrigin(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site") throw new BackendError(403, "cross_site_request", "Cross-site request blocked");
  const origin = request.headers.get("origin");
  if (!origin) return;
  const expected = process.env.NOTICED_APP_ORIGIN || request.nextUrl.origin;
  if (origin !== expected) throw new BackendError(403, "invalid_origin", "Request origin is not allowed");
}

async function body(request: NextRequest): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch {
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
  if (segments[0] === "config" && method === "GET") {
    return okay({
      legacyClaimEnabled: process.env.NOTICED_ENABLE_LEGACY_CLAIM === "1",
    });
  }

  if (segments[0] === "auth" && segments[1] === "register" && method === "POST") {
    const input = await body(request);
    const fingerprint = requestFingerprint(request);
    assertRateLimit("register:global", 50, 60_000);
    if (fingerprint) assertRateLimit(`register:${fingerprint}`, 5, 10 * 60_000);
    const user = await registerUser(db, input.email, input.password);
    const session = createSession(db, user.id, SESSION_DAYS);
    const response = okay({ session: { user }, user }, 201);
    response.cookies.set(sessionCookie(session.token, session.expiresAt));
    return response;
  }
  if (segments[0] === "auth" && segments[1] === "login" && method === "POST") {
    const input = await body(request);
    const fingerprint = requestFingerprint(request);
    const emailKey = rateLimitKey("login-email", String(input.email ?? "").trim().toLowerCase());
    if (fingerprint) assertRateLimit(`login:${fingerprint}`, 30, 10 * 60_000);
    assertRateLimit(emailKey, 10, 10 * 60_000);
    const user = await verifyPassword(db, input.email, input.password);
    const session = createSession(db, user.id, SESSION_DAYS);
    const response = okay({ session: { user }, user });
    response.cookies.set(sessionCookie(session.token, session.expiresAt));
    return response;
  }
  if (segments[0] === "auth" && segments[1] === "reset-password" && method === "POST") {
    const input = await body(request);
    const fingerprint = requestFingerprint(request);
    if (fingerprint) assertRateLimit(`password-reset:${fingerprint}`, 10, 15 * 60_000);
    assertRateLimit(
      rateLimitKey("password-reset-token", String(input.token ?? "")),
      5,
      15 * 60_000,
    );
    return okay(await resetPassword(db, input.token, input.password));
  }
  if (segments[0] === "auth" && segments[1] === "session" && method === "GET") {
    const user = authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
    return okay({ session: user ? { user } : null });
  }
  if (segments[0] === "auth" && segments[1] === "logout" && method === "POST") {
    const user = authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
    revokeSession(db, user?.sessionId);
    const response = new NextResponse(null, { status: 204 });
    response.cookies.set({ ...sessionCookie("", new Date(0)), maxAge: 0 });
    return response;
  }

  const user = authenticated(request);

  if (segments[0] === "memberships" && method === "GET") {
    return okay(listMemberships(db, user.id, request.nextUrl.searchParams.get("householdId")));
  }
  if (segments[0] === "households" && segments.length === 1 && method === "POST") {
    const input = await body(request);
    return okay(createHousehold(db, user.id, input.displayName, input.color), 201);
  }
  if (segments[0] === "households" && segments[1] === "accept" && method === "POST") {
    const input = await body(request);
    return okay(acceptInvitation(db, user.id, input.token, input.displayName, input.color));
  }
  if (segments[0] === "households" && segments[1] === "claim-legacy" && method === "POST") {
    if (process.env.NOTICED_ENABLE_LEGACY_CLAIM === "0") {
      throw new BackendError(404, "legacy_claim_disabled", "Legacy household migration is disabled");
    }
    assertRateLimit(rateLimitKey("legacy-claim", user.id), 5, 60 * 60_000);
    const input = await body(request);
    return okay(claimLegacyHousehold(db, user.id, input.legacyCode, input.displayName, input.color));
  }

  const householdId = segments[1];
  if (segments[0] === "households" && householdId) {
    if (segments.length === 2 && method === "DELETE") return okay(deleteHousehold(db, user.id, householdId));
    if (segments[2] === "invitations" && segments.length === 3 && method === "GET") {
      return okay(listInvitations(db, user.id, householdId));
    }
    if (segments[2] === "invitations" && segments.length === 3 && method === "POST") {
      return okay(createInvitation(db, user.id, householdId), 201);
    }
    if (segments[2] === "invitations" && segments[3] && method === "DELETE") {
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
    if (segments[2] === "audit" && method === "GET") return okay(listAuditEvents(db, user.id, householdId));
    if (segments[2] === "study" && method === "GET") {
      return okay(getStudyStatus(db, user.id, householdId));
    }
    if (segments[2] === "study" && method === "POST") {
      return okay(setStudyConsent(db, user.id, householdId, true));
    }
    if (segments[2] === "study" && method === "DELETE") {
      return okay(setStudyConsent(db, user.id, householdId, false));
    }
    if (segments[2] === "items" && method === "GET") return okay(listItems(db, user.id, householdId));
    if (segments[2] === "items" && method === "POST") {
      const input = await body(request);
      return okay(createItem(db, user.id, householdId, input.text, input.clientNonce), 201);
    }
  }
  if (segments[0] === "items" && segments[1] && segments[2] === "resolved" && method === "PATCH") {
    const input = await body(request);
    return okay(setItemResolved(db, user.id, segments[1], input.resolved));
  }

  throw new BackendError(404, "not_found", "Route not found");
}

async function handler(request: NextRequest, context: Context) {
  const requestId = randomUUID();
  try {
    const response = await dispatch(request, context);
    response.headers.set("X-Request-Id", requestId);
    return response;
  } catch (error) {
    if (error instanceof BackendError) {
      const response = NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
      response.headers.set("X-Request-Id", requestId);
      if (error.status >= 500) {
        console.error(JSON.stringify({
          evt: "noticed_request_error",
          requestId,
          method: request.method,
          status: error.status,
          code: error.code,
        }));
      }
      return response;
    }
    console.error(JSON.stringify({
      evt: "noticed_request_error",
      requestId,
      method: request.method,
      status: 500,
      code: "internal_error",
      error: error instanceof Error ? error.name : "unknown",
    }));
    const response = NextResponse.json(
      { error: { code: "internal_error", message: "An unexpected error occurred" } },
      { status: 500 },
    );
    response.headers.set("X-Request-Id", requestId);
    return response;
  }
}

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const DELETE = handler;
