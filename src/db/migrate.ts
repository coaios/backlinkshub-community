import { MIGRATIONS } from "./schema.js";
import type { Db } from "./types.js";

export async function migrate(db: Db): Promise<void> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);
  for (const migration of MIGRATIONS) {
    const existing = await db.get<{ id: string }>(`SELECT id FROM schema_migrations WHERE id = ?`, [migration.id]);
    if (existing) continue;
    const statements =
      db.dialect === "sqlite"
        ? (migration.sqliteStatements ?? migration.statements)
        : (migration.postgresStatements ?? migration.statements);
    if (db.dialect === "sqlite" && migration.disableSqliteForeignKeys) {
      await db.exec("PRAGMA foreign_keys = OFF");
    }
    try {
      await db.transaction(async () => {
        for (const statement of statements) {
          try {
            await db.exec(statement);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            throw new Error(`Migration ${migration.id} failed near "${statement.slice(0, 90).replaceAll("\n", " ")}": ${message}`);
          }
        }
        await db.run(`INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)`, [
          migration.id,
          new Date().toISOString(),
        ]);
      });
    } finally {
      if (db.dialect === "sqlite" && migration.disableSqliteForeignKeys) {
        await db.exec("PRAGMA foreign_keys = ON");
      }
    }
  }
}
