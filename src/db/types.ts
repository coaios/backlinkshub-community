/** Portable query port. SQL uses `?` placeholders. Booleans are 0/1. Timestamps are ISO-8601 text. */

export type SqlRow = Record<string, unknown>;

export interface Db {
  readonly dialect: "sqlite" | "postgres";
  all<T extends SqlRow = SqlRow>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  get<T extends SqlRow = SqlRow>(sql: string, params?: readonly unknown[]): Promise<T | undefined>;
  run(sql: string, params?: readonly unknown[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function bind(params: readonly unknown[] | undefined): unknown[] {
  return (params ?? []).map((value) => (value === undefined ? null : value));
}

/** Rewrite `?` placeholders to `$1` style. Callers must not put `?` inside SQL string literals. */
export function toPositional(sql: string): string {
  let index = 0;
  return sql.replaceAll("?", () => `$${++index}`);
}

export function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = "code" in err ? String(err.code) : "";
  const message = "message" in err ? String(err.message) : "";
  return code === "23505" || /UNIQUE constraint failed/i.test(message) || /duplicate key value/i.test(message);
}
