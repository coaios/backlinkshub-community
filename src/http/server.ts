import type { IncomingMessage, ServerResponse } from "node:http";
import type { Hub } from "../domain/service.js";
import { handleCoreRequest, startCoreServer, type ServerFeatures } from "./core-server.js";

export type { ServerFeatures };
const COMMUNITY_FEATURES: ServerFeatures = { publicSite: false, billing: false };

export function startServer(
  hub: Hub,
  port = Number(process.env.PORT ?? 8787),
  host = "127.0.0.1",
  features: ServerFeatures = COMMUNITY_FEATURES,
) {
  return startCoreServer(hub, port, host, { ...features, publicSite: false, billing: false });
}

export function handleRequest(
  hub: Hub,
  req: IncomingMessage,
  res: ServerResponse,
  features: ServerFeatures = COMMUNITY_FEATURES,
) {
  return handleCoreRequest(hub, req, res, { ...features, publicSite: false, billing: false });
}
