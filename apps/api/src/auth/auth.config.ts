import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

import { db } from "../db/client";

// ADR-005: Better Auth, self-hosted against our own Postgres instance via the
// Drizzle adapter — no auth-as-a-service, no data leaving the container.
export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "pg" }),
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3001",
  basePath: "/api/v1/auth",
  // The browser's page origin is `web` (WEB_ORIGIN), even though every
  // request is proxied server-to-server through it to this API (ADR-002) —
  // Better Auth checks the Origin header against this list regardless of
  // which service physically receives the request.
  trustedOrigins: [
    process.env.WEB_ORIGIN ?? "http://localhost:3000",
    process.env.BETTER_AUTH_URL ?? "http://localhost:3001",
  ],
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
  },
  session: {
    // FR-AUTH-03: idle session expiry
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // refresh the expiry once per day of activity
  },
  user: {
    additionalFields: {
      isAdmin: { type: "boolean", required: false, defaultValue: false, input: false },
      canOrganizeEvents: { type: "boolean", required: false, defaultValue: false, input: false },
      locale: { type: "string", required: false, defaultValue: "en" },
      timezone: { type: "string", required: false, defaultValue: "UTC" },
    },
  },
  advanced: {
    // Sessions are opaque, httpOnly, sameSite cookies (FR-AUTH-02) — never
    // readable by client-side JS.
    useSecureCookies: process.env.NODE_ENV === "production",
    cookiePrefix: "hackpulse",
  },
  rateLimit: {
    // FR-AUTH-05. Found live, not assumed: Better Auth has a hardcoded
    // "special rule" for any /sign-in* or /sign-up* path — 3 requests per
    // 10 seconds — that overrides a top-level `window`/`max` entirely for
    // those two routes specifically (see betterAuth's
    // api/rate-limiter/index: getDefaultSpecialRules()). A real hackathon
    // opening a registration window sees dozens of participants sign up
    // within seconds of each other from the venue's shared IP/NAT; 3-per-10s
    // would lock most of them out immediately. `customRules` is the only
    // way to override the special rule per path rather than globally.
    window: 60,
    max: 20,
    customRules: {
      // Generous: mass account creation is a real threat (Sybil voting —
      // THREAT-MODEL.md §1), but a registration rush from one shared IP is
      // the expected, common case for this product specifically, and is
      // not itself the Sybil attack (that requires actually voting or
      // judging with the accounts, which stays rate-limited separately).
      "/sign-up/email": { window: 60, max: 30 },
      // Kept meaningfully strict — this is the actual credential-stuffing
      // surface FR-AUTH-05 is about — but not the stock 3-per-10s, which
      // punishes a legitimate user mistyping their password twice.
      "/sign-in/email": { window: 60, max: 10 },
    },
  },
});
