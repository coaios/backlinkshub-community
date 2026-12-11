import type { Db } from "./db/types.js";
import { unlimitedEntitlements } from "./domain/entitlements.js";
import { Hub } from "./domain/service.js";

/** Build the unmetered single-organization hub used by the open-source Community Edition. */
export function createUnmeteredHub(db: Db): Hub {
  return new Hub(db, {
    entitlements: unlimitedEntitlements,
    membershipModel: "organization",
    installationModel: "single-organization",
  });
}
