import type { Db } from "./db/types.js";
import { createUnmeteredHub } from "./community-boot.js";
import type { Hub } from "./domain/service.js";

export { createUnmeteredHub };
export function createHub(db: Db, _env?: NodeJS.ProcessEnv): Hub {
  return createUnmeteredHub(db);
}
export async function createHubForDatabase(db: Db, _env?: NodeJS.ProcessEnv): Promise<Hub> {
  return createUnmeteredHub(db);
}
