import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";
import { bind, toPositional, type Db, type SqlRow } from "./types.js";

const { Pool } = pg;

const DEFAULT_POOL_MAX = 5;
const STARTUP_ATTEMPTS = 3;

// Serverless Postgres (Neon) can reset the first connection while compute wakes up.
async function connectWithRetry<T>(attempt: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await attempt();
    } catch (error) {
      if (i >= STARTUP_ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2_000 * i));
    }
  }
}

export interface PostgresOptions {
  /** Isolate a test run. Created on open and dropped on close when requested. */
  schema?: string;
  dropSchemaOnClose?: boolean;
  /** Total connection cap for this pool. Defaults to `POSTGRES_POOL_MAX`, then 5. */
  poolMax?: number;
}

/**
 * Pooled Postgres connections. Each transaction checks out one connection and every
 * query inside it reuses that connection, so a transaction never waits on a second
 * connection it cannot get while holding the first. Dialect differences stay here:
 * placeholders, transactions, and optional test schemas.
 */
export async function openPostgres(connectionString: string, options: PostgresOptions = {}): Promise<Db> {
  const schema = options.schema;
  if (schema && !/^[a-z][a-z0-9_]*$/i.test(schema)) throw new Error("Unsafe Postgres schema name");
  const max = options.poolMax ?? Number(process.env.POSTGRES_POOL_MAX ?? DEFAULT_POOL_MAX);
  if (!Number.isInteger(max) || max < 1) throw new Error("POSTGRES_POOL_MAX must be a positive integer");

  const pool = new Pool({
    connectionString,
    max,
    connectionTimeoutMillis: 20_000,
    idleTimeoutMillis: 20_000,
    keepAlive: true,
    // Startup parameter: every pooled connection starts on the test schema.
    ...(schema ? { options: `-c search_path=${schema}` } : {}),
  });
  // pg discards a broken idle client and opens a new one on the next checkout.
  pool.on("error", () => {});
  if (schema) await pool.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
  else await connectWithRetry(() => pool.query("SELECT 1"));

  const pinned = new AsyncLocalStorage<pg.PoolClient>();

  function runQuery(text: string, values?: unknown[]): Promise<pg.QueryResult> {
    const target: { query(text: string, values?: unknown[]): Promise<pg.QueryResult> } = pinned.getStore() ?? pool;
    return target.query(text, values);
  }

  const db: Db = {
    dialect: "postgres",
    async all<T extends SqlRow = SqlRow>(sql: string, params?: readonly unknown[]) {
      const result = await runQuery(toPositional(sql), bind(params));
      return result.rows as T[];
    },
    async get<T extends SqlRow = SqlRow>(sql: string, params?: readonly unknown[]) {
      const result = await runQuery(toPositional(sql), bind(params));
      return result.rows[0] as T | undefined;
    },
    async run(sql, params) {
      const result = await runQuery(toPositional(sql), bind(params));
      return { changes: result.rowCount ?? 0 };
    },
    async exec(sql) {
      // No parameters: pg then uses the simple protocol, which accepts multiple statements.
      await runQuery(sql);
    },
    async transaction(fn) {
      if (pinned.getStore()) throw new Error("Nested transactions are not supported");
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query("BEGIN");
        const result = await pinned.run(client, fn);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackErr) {
          // A connection that cannot roll back must not return to the pool.
          broken = rollbackErr as Error;
        }
        throw err;
      } finally {
        client.release(broken);
      }
    },
    async close() {
      if (schema && options.dropSchemaOnClose) {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      }
      await pool.end();
    },
  };
  return db;
}
