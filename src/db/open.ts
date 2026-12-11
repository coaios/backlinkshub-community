import { openPostgres } from "./postgres.js";
import { openSqlite } from "./sqlite.js";
import type { Db } from "./types.js";

/** `sqlite:./data/hub.db`, `sqlite::memory:`, or a `postgres://` / `postgresql://` URL. */
export async function openDatabase(databaseUrl = process.env.DATABASE_URL ?? "sqlite:./data/hub.db"): Promise<Db> {
  if (databaseUrl === ":memory:" || databaseUrl === "sqlite::memory:") return openSqlite(":memory:");
  if (databaseUrl.startsWith("sqlite:")) {
    const path = databaseUrl.slice("sqlite:".length);
    if (!path) throw new Error("sqlite: URL is missing a path");
    return openSqlite(path);
  }
  if (databaseUrl.startsWith("postgres://") || databaseUrl.startsWith("postgresql://")) {
    return openPostgres(databaseUrl);
  }
  throw new Error("DATABASE_URL must start with sqlite:, postgres://, or postgresql://");
}
