import { createUnmeteredHub } from "./community-boot.js";
import { migrate } from "./db/migrate.js";
import { openDatabase } from "./db/open.js";
import { startCoreServer } from "./http/core-server.js";

const db = await openDatabase();
await migrate(db);
const hub = createUnmeteredHub(db);
const server = await startCoreServer(hub, Number(process.env.PORT ?? 8787), process.env.HOST ?? "0.0.0.0", {
  publicSite: false,
  billing: false,
});
console.log(`Backlinks Hub community edition listening on ${server.url}`);
