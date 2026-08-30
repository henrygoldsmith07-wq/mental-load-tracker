/**
 * Auth.js (NextAuth v5) configuration — the app's single source of identity.
 *
 * Two ways in, one `users` row behind either:
 *
 * - **Google** (`google`): OAuth 2.0 / OIDC, registered only when both client
 *   credentials are present, so a deployment without them still builds and
 *   still offers password sign-in.
 * - **Password** (`credentials`): the existing bcrypt verification, so every
 *   account created before Google sign-in keeps working untouched.
 *
 * A Credentials provider forces the **JWT** session strategy, which replaced
 * the opaque `sessions` rows this app used to mint. Worth stating plainly: a
 * JWT cannot be revoked before it expires, so the lifetime stays pinned to the
 * old cookie's 30 days and the session is resolved against a live user row on
 * every request.
 *
 * The token carries this app's OWN user id (`token.uid`), never Google's
 * subject — every household membership and item is keyed by that id.
 */
import NextAuth, { type NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { getDatabase } from "./db";
import { findUserById, upsertGoogleUser, verifyPassword } from "./noticed";

export const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

/** HTTPS-only cookies except in local development. */
const useSecureCookies = process.env.NOTICED_APP_ORIGIN
  ? process.env.NOTICED_APP_ORIGIN.startsWith("https://")
  : process.env.NODE_ENV === "production";

export const googleEnabled = Boolean(
  process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET,
);

const providers: NextAuthConfig["providers"] = [
  Credentials({
    id: "credentials",
    name: "Email and password",
    credentials: { email: {}, password: {} },
    async authorize(raw) {
      try {
        const user = await verifyPassword(getDatabase(), raw?.email, raw?.password);
        return { id: user.id, email: user.email };
      } catch {
        // verifyPassword throws a 401 BackendError on a bad credential;
        // Auth.js expects null for "rejected".
        return null;
      }
    },
  }),
];

if (googleEnabled) {
  providers.push(
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      // Identity only — this app never calls a Google API for the user.
      authorization: { params: { scope: "openid email profile", prompt: "select_account" } },
    }),
  );
}

export const authConfig: NextAuthConfig = {
  providers,
  session: { strategy: "jwt", maxAge: SESSION_MAX_AGE },
  pages: { signIn: "/" },
  trustHost: true,
  /**
   * Auth.js's own defaults, written out so the session cookie's security
   * properties are visible here rather than being an implicit property of a
   * dependency's defaults.
   */
  cookies: {
    sessionToken: {
      // The __Secure- prefix is only legal on an HTTPS cookie, so it is
      // applied exactly when the Secure attribute is.
      name: useSecureCookies ? "__Secure-authjs.session-token" : "authjs.session-token",
      options: { httpOnly: true, sameSite: "lax", path: "/", secure: useSecureCookies },
    },
  },
  callbacks: {
    /**
     * An unverified Google address must never be accepted: accounts link by
     * email, so honouring one would let anyone able to create a Google account
     * with someone else's address walk into that person's household.
     */
    async signIn({ account, profile }) {
      if (account?.provider !== "google") return true;
      return Boolean(profile?.email) && profile?.email_verified === true;
    },

    async jwt({ token, user, account, profile }) {
      if (account?.provider === "google" && profile?.email) {
        const row = upsertGoogleUser(getDatabase(), {
          sub: profile.sub ?? account.providerAccountId,
          email: profile.email,
          name: typeof profile.name === "string" ? profile.name : null,
          image: typeof profile.picture === "string" ? profile.picture : null,
        });
        token.uid = row.id;
        token.email = row.email;
      } else if (user?.id) {
        token.uid = user.id;
      }
      return token;
    },

    async session({ session, token }) {
      if (session.user && typeof token.uid === "string") session.user.id = token.uid;
      return session;
    },
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth(authConfig);

/**
 * The signed-in user, or null. A JWT outlives the row it names, so the id is
 * resolved every time rather than trusted on its own — a deleted account must
 * stop working at once.
 */
export async function sessionUser() {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  return findUserById(getDatabase(), id);
}
