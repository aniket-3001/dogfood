/** FR-EXP-01 — a small, dependency-free CSV serializer. Columns come from
 * the first row's keys, so callers control shape/order by pre-shaping rows
 * (join in whatever's useful for a human — e.g. judge email, not just
 * judge_user_id) rather than dumping raw table columns. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "";

  const headers = Object.keys(rows[0]);
  const escape = (value: unknown): string => {
    if (value === null || value === undefined) return "";
    let s: string;
    if (value instanceof Date) {
      s = value.toISOString();
    } else if (typeof value === "object") {
      s = JSON.stringify(value);
    } else {
      s = String(value);
    }
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => escape(row[h])).join(","));
  }
  return lines.join("\n");
}
