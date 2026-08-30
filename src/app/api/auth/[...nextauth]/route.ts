import { handlers } from "@/lib/server/auth-config";

// The SQLite backend is synchronous Node API — never the edge runtime.
export const runtime = "nodejs";

export const { GET, POST } = handlers;
