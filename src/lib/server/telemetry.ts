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
  if (first === "auth") {
    // Password changes, account deletion and recovery are distinct operational
    // events; folding them into a single label would make a spike in one of
    // them indistinguishable from a spike in another.
    if (second === "register") return "auth-register";
    if (second === "login") return "auth-login";
    if (second === "session") return "auth-session";
    if (second === "logout") return "auth-logout";
    if (second === "password") return "auth-password";
    if (second === "account") return "auth-account";
    if (second === "recovery-status") return "auth-recovery-status";
    if (second === "recovery") return "auth-recovery";
  }
  if (first === "memberships") return "memberships";
  if (first === "items" && third === "resolved") return "item-resolved";
  // Without these the third segment is folded into a generic fallback, which
  // lumps two distinct write paths together in every diagnostic.
  if (first === "items" && third === "carrying") return "item-carrying";
  if (first === "items" && third === "retracted") return "item-retracted";
  // Attribution has two methods (PATCH sets, DELETE clears); both are the same
  // product action, so one label serves both without leaking the id.
  if (first === "items" && third === "attribution") return "item-attribution";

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
    if (third === "rename") return "household-rename";
    if (third === "profile") return "household-profile";
    if (third === "audit") return "household-audit";
    if (third === "history") return "household-history";
    if (third === "study") return "household-study";
    if (third === "signals") return "household-signal";
    if (third === "items") return "household-items";
    // Standing responsibilities: the read of a household's carries, and the
    // write that says one of them is on somebody — the latter is the one
    // mutation in the product whose volume is worth watching on its own.
    if (third === "responsibilities" && fourth && segments[4] === "carrying")
      return "household-responsibility-carry";
    if (third === "responsibilities") return "household-responsibilities";
    // The data export is the one endpoint whose response is the household's
    // whole record, so a burst of downloads is worth its own label.
    if (third === "export") return "household-export";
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
