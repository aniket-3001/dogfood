/** DI token for the Drizzle client, kept separate from `./client` (which
 * eagerly opens a real Postgres Pool on import) so anything that only needs
 * the token — a guard/service under test with a fake db, for instance —
 * doesn't transitively require DATABASE_URL to be set. */
export const DB = "DB";
