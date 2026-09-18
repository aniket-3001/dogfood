import "dotenv/config";
import "reflect-metadata";
import { Pool } from "pg";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { db, pool } from "./client";
import { auth } from "../auth/auth.config";
import { user } from "./schema";

// Deliberately simple, not the min-length default — satisfies Better
// Auth's own minPasswordLength (10) while staying easy to type by hand.
const PASSWORD = "helloworld";
const ACCOUNTS_PER_ROLE = 10;

type Role = "participant" | "judge" | "organizer" | "admin";
const ROLES: Role[] = ["participant", "judge", "organizer", "admin"];

async function wipeAllData(): Promise<void> {
  // The runtime role (DATABASE_URL) has UPDATE/DELETE revoked on
  // audit_log_entries by design (ADR-009: tamper-evident, can't be erased
  // by the app layer) and was never granted TRUNCATE on anything. A full
  // reset is an administrative operation, not something the running app
  // does to itself, so — like migrate.ts — it uses the schema-owning role.
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  const adminPool = new Pool({ connectionString: url });
  const adminDb = drizzle(adminPool);
  try {
    // Every table this instance owns, found dynamically rather than
    // hand-listed, so a future schema addition can't silently escape the
    // wipe. Scoped to the `public` schema — drizzle's own migration
    // bookkeeping lives in a separate `drizzle` schema and is untouched.
    const rows = await adminDb.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`,
    );
    const tables = rows.rows.map((r) => `"${r.table_name}"`).join(", ");
    if (!tables) return;
    await adminDb.execute(sql.raw(`truncate table ${tables} restart identity cascade`));
  } finally {
    await adminPool.end();
  }
}

async function createUser(email: string, name: string, extra?: { isAdmin?: boolean; canOrganizeEvents?: boolean }) {
  await auth.api.signUpEmail({ body: { email, password: PASSWORD, name } });
  const [created] = await db.select().from(user).where(eq(user.email, email));

  if (extra?.isAdmin) {
    await db.update(user).set({ isAdmin: true }).where(eq(user.id, created.id));
  }
  if (extra?.canOrganizeEvents) {
    await db.update(user).set({ canOrganizeEvents: true }).where(eq(user.id, created.id));
  }
  return created;
}

// Title-cases a role for the display name, e.g. "participant" -> "Participant".
function titleCase(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

async function main() {
  const [existing] = await db.select().from(user).where(eq(user.email, "admin1@hackpulse.local"));
  if (existing) {
    // eslint-disable-next-line no-console
    console.log("Already seeded — skipping (idempotent).");
    return;
  }

  // eslint-disable-next-line no-console
  console.log("Wiping all existing data...");
  await wipeAllData();

  // eslint-disable-next-line no-console
  console.log("Seeding 10 accounts per role (participant, judge, organizer, admin)...");

  // "judge" and "participant" have no site-wide flag — both roles are
  // granted per-event (event_roles / team membership), which can't exist
  // yet on an instance with no events. These accounts are plain users the
  // organizer accounts above are expected to grant those roles to once
  // they create events. "organizer" and "admin" are the two roles that
  // *are* site-wide capabilities, so those get set here.
  for (const role of ROLES) {
    for (let i = 1; i <= ACCOUNTS_PER_ROLE; i++) {
      const email = `${role}${i}@hackpulse.local`;
      const name = `${titleCase(role)} ${i}`;
      await createUser(email, name, {
        isAdmin: role === "admin",
        canOrganizeEvents: role === "organizer",
      });
    }
  }

  // eslint-disable-next-line no-console
  console.log("Seed complete: 40 accounts, password for all: " + PASSWORD);
  // eslint-disable-next-line no-console
  console.log("  participant1..10@hackpulse.local");
  // eslint-disable-next-line no-console
  console.log("  judge1..10@hackpulse.local");
  // eslint-disable-next-line no-console
  console.log("  organizer1..10@hackpulse.local (canOrganizeEvents)");
  // eslint-disable-next-line no-console
  console.log("  admin1..10@hackpulse.local (isAdmin)");
}

main()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    await pool.end();
    process.exit(1);
  });
