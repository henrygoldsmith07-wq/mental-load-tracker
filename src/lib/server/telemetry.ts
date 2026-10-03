type ApiDiagnostic = {
  requestId: string;
  route: string;
  method: string;
  status: number;
  code?: string;
  durationMs: number;
  errorName?: string;
};

export function apiRouteLabel(segments: string[], method: string): string {
  const [first, second, third, fourth] = segments;

  if (first === "health") return "health";
  if (first === "auth" && second === "register") return "auth-register";
  if (first === "auth" && second === "login") return "auth-login";
  if (first === "auth" && second === "session") return "auth-session";
  if (first === "auth" && second === "logout") return "auth-logout";
  if (first === "memberships") return "memberships";
  if (first === "items" && third === "resolved") return "item-resolved";

  if (first === "households") {
    if (!second && method === "POST") return "household-create";
    if (second === "accept") return "household-accept";
    if (second === "claim-legacy") return "household-claim-legacy";
    if (second && !third && method === "DELETE") return "household-delete";
    if (third === "invitations" && fourth) return "household-invitation";
    if (third === "invitations") return "household-invitations";
    if (third === "members" && fourth) return "household-member";
    if (third === "members") return "household-members";
    if (third === "transfer") return "household-transfer";
    if (third === "leave") return "household-leave";
    if (third === "audit") return "household-audit";
    if (third === "history") return "household-history";
    if (third === "study") return "household-study";
    if (third === "signals") return "household-signal";
    if (third === "items") return "household-items";
  }

  return "unknown";
}

export function formatApiDiagnostic(event: ApiDiagnostic) {
  return {
    evt: "noticed_api",
    request_id: event.requestId.slice(0, 64),
    route: event.route.slice(0, 64),
    method: event.method.slice(0, 12),
    status: event.status,
    code: event.code?.slice(0, 80),
    duration_ms: Math.max(0, Math.round(event.durationMs)),
    error_name: event.errorName?.slice(0, 80),
  };
}

export function recordApiDiagnostic(event: ApiDiagnostic) {
  const line = JSON.stringify(formatApiDiagnostic(event));
  if (event.status >= 500) {
    console.error(line);
  } else {
    console.warn(line);
  }
}
