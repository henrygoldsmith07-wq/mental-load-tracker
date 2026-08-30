import { NextRequest, NextResponse } from "next/server";
import { sessionUser } from "@/lib/server/auth-config";
import { getDatabase } from "@/lib/server/db";
import { BackendError } from "@/lib/server/errors";
import {
  acceptInvitation,
  claimLegacyHousehold,
  createHousehold,
  createInvitation,
  createItem,
  deleteHousehold,
  enrollStudy,
  leaveHousehold,
  listAuditEvents,
  listInvitations,
  listItems,
  listMemberships,
  registerUser,
  removeMember,
  revokeInvitation,
  setItemResolved,
  transferOwnership,
} from "@/lib/server/noticed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };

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

async function authenticated() {
  const user = await sessionUser();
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

  // /api/auth/* belongs to Auth.js now (its route is more specific than this
  // catch-all, so it wins). Registration is this app's own concern and lives
  // outside that namespace; it no longer mints a session, because the client
  // signs the new account straight in through the credentials provider.
  if (segments[0] === "register" && method === "POST") {
    const input = await body(request);
    const user = await registerUser(db, input.email, input.password);
    return okay({ user }, 201);
  }

  const user = await authenticated();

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
    if (segments[2] === "members" && segments[3] && method === "DELETE") {
      return okay(removeMember(db, user.id, householdId, segments[3]));
    }
    if (segments[2] === "transfer" && method === "POST") {
      const input = await body(request);
      return okay(transferOwnership(db, user.id, householdId, String(input.userId || "")));
    }
    if (segments[2] === "leave" && method === "POST") return okay(leaveHousehold(db, user.id, householdId));
    if (segments[2] === "audit" && method === "GET") return okay(listAuditEvents(db, user.id, householdId));
    if (segments[2] === "study" && method === "POST") return okay(enrollStudy(db, user.id, householdId));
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
  try {
    return await dispatch(request, context);
  } catch (error) {
    if (error instanceof BackendError) {
      return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: error.status });
    }
    console.error(error);
    return NextResponse.json(
      { error: { code: "internal_error", message: "An unexpected error occurred" } },
      { status: 500 },
    );
  }
}

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const DELETE = handler;
