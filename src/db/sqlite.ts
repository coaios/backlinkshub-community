import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { bind, type Db, type SqlRow } from "./types.js";

/**
 * One connection, serialized with a mutex. Matches the process-local default
 * and keeps transactions identical to the Postgres adapter.
 */
export function openSqlite(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const database = new DatabaseSync(path);
  database.exec("PRAGMA foreign_keys = ON;");
  database.exec("PRAGMA busy_timeout = 5000;");
  if (path !== ":memory:") {
    database.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
  }

  let chain: Promise<unknown> = Promise.resolve();
  const transactionContext = new AsyncLocalStorage<symbol>();
  let activeTransaction: symbol | undefined;

  function schedule<T>(fn: () => T): Promise<T> {
    if (activeTransaction && transactionContext.getStore() === activeTransaction) return Promise.resolve().then(fn);
    const run = chain.then(fn, fn);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  const db: Db = {
    dialect: "sqlite",
    all<T extends SqlRow = SqlRow>(sql: string, params?: readonly unknown[]) {
      return schedule(() => database.prepare(sql).all(...(bind(params) as never[])) as T[]);
    },
    get<T extends SqlRow = SqlRow>(sql: string, params?: readonly unknown[]) {
      return schedule(() => database.prepare(sql).get(...(bind(params) as never[])) as T | undefined);
    },
    run(sql, params) {
      return schedule(() => {
        const result = database.prepare(sql).run(...(bind(params) as never[]));
        return { changes: Number(result.changes ?? 0) };
      });
    },
    exec(sql) {
      return schedule(() => {
        database.exec(sql);
      });
    },
    async transaction(fn) {
      return schedule(async () => {
        if (activeTransaction && transactionContext.getStore() === activeTransaction) throw new Error("Nested transactions are not supported");
        activeTransaction = Symbol("transaction");
        try {
          database.exec("BEGIN IMMEDIATE");
          const result = await transactionContext.run(activeTransaction, fn);
          database.exec("COMMIT");
          return result;
        } catch (err) {
          try {
            database.exec("ROLLBACK");
          } catch {
            // The connection may already have rolled back.
          }
          throw err;
        } finally {
          activeTransaction = undefined;
        }
      });
    },
    close() {
      return schedule(() => {
        database.close();
      });
    },
  };
  return db;
}
