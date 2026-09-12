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
  trustedOrigins: [process.env.WEB_ORIGIN ?? "http://localhost:3000", process.env.BETTER_AUTH_URL ?? "http://localhost:3001"],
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
    // FR-AUTH-05: rate-limit auth endpoints. Better Auth's own limiter
    // covers sign-in/sign-up by default; tuned here for the login path.
    window: 15 * 60,
    max: 5,
  },
});
