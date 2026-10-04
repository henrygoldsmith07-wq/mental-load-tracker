import path from "node:path";
import type { NextConfig } from "next";

/**
 * Content Security Policy.
 *
 * Noticed shows household text and member names, so the blast radius of an XSS
 * is other people's private life. The policy is deliberately strict for what
 * the app actually does: it ships no third-party scripts, no analytics, no
 * fonts from a CDN and no images from a remote origin. Everything it loads
 * comes from its own origin.
 *
 * THE RESIDUAL RISK, STATED EXACTLY. `script-src` carries 'unsafe-inline'
 * because Next's App Router inlines hydration and route data. This is a real
 * gap and an earlier version of this file claimed otherwise. With
 * 'unsafe-inline' present, an injected inline `<script>` element IS permitted
 * by this policy — the header is not the defence against that, and nothing
 * here should be read as if it were. What the policy does still hold:
 *
 *   - external scripts are same-origin only (`'self'`), so a compromised page
 *     cannot load code from a third-party origin, and `connect-src 'self'`
 *     stops a payload exfiltrating captures to anywhere else;
 *   - `script-src-attr 'none'` blocks inline event handlers outright, so the
 *     `<img onerror=...>` form of injection is closed;
 *   - `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`.
 *
 * The XSS defence that actually matters is therefore the output encoding React
 * does on household text, not this header. The header raises the cost of a
 * successful injection and bounds its blast radius.
 *
 * Why not fix it with nonces: a per-request nonce requires dynamic rendering
 * (next/dist/docs/01-app/02-guides/content-security-policy.md), and both `/`
 * and `/board` are statically prerendered — see the build's route table. Going
 * dynamic to buy a nonce would trade a static, cacheable shell for a
 * per-request render on the product's two most-loaded routes. That trade is
 * not made here. If a future change forces these routes dynamic anyway,
 * adopting a nonce through `proxy.ts` becomes the obvious next step.
 *
 * `style-src 'unsafe-inline'` covers React's inline `style` attributes (the
 * member colour dots). Styling only; no script execution.
 */
const isProduction = process.env.NODE_ENV === "production";

// ONE script-src directive, assembled rather than appended. A CSP listing the
// same directive twice is not a union — the user agent ignores every copy after
// the first — so the value is built once here instead of concatenated.
// A deliberately boring, actually-enforced script policy.
//
// An earlier version of this file included 'strict-dynamic'. That token is
// not a tightening here, it is a lockout: per spec it makes browsers IGNORE
// host-based allowlists ('self') AND 'unsafe-inline', leaving nonced and
// hashed scripts as the only way in. Next.js emits neither, so every chunk
// and every inline hydration payload was blocked and the app never booted
// client-side. It only surfaced in Playwright, because server-rendered HTML
// still looked plausible.
//
// Nonces would fix it properly but require per-request rendering middleware
// and would need a proxy to forward the header, which this deployment shape
// does not have. So the honest policy is: same-origin only, no inline event
// handlers, no third parties.
const scriptSrc = [
  "'self'",
  // Next's App Router inlines hydration and route data.
  "'unsafe-inline'",
  // React Refresh and the Turbopack dev runtime need eval. Development only;
  // production never gets it.
  ...(isProduction ? [] : ["'unsafe-eval'"]),
].join(" ");

const csp = [
  "default-src 'self'",
  "script-src " + scriptSrc,
  "script-src-attr 'none'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  // The app makes no third-party requests of any kind. connect-src 'self'
  // is what stops a compromised bundle from exfiltrating captures.
  "connect-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Content-Security-Policy", value: csp },
  // Only meaningful over TLS. Next serves plain HTTP in local dev and in a
  // single-instance deployment behind no proxy, so the upgrade is scoped to
  // production.
  ...(isProduction
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains",
        },
      ]
    : []),
  // The app loads nothing cross-origin, so these cost nothing and close off
  // cross-origin reads.
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // Playwright uses 127.0.0.1 for the local dev server. Next blocks
  // cross-origin dev assets unless that host is explicitly trusted.
  allowedDevOrigins: ["127.0.0.1"],
  turbopack: {
    root: path.join(__dirname),
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
