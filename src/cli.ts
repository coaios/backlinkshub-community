#!/usr/bin/env node
import { createHub, createHubForDatabase } from "./boot.js";
import { openDatabase } from "./db/open.js";
import { migrate } from "./db/migrate.js";
import { HubError } from "./domain/errors.js";
import { Hub } from "./domain/service.js";
import type { Actor } from "./domain/types.js";
import { startServer } from "./http/server.js";
import { seed } from "./seed.js";

interface Flags {
  get(name: string): string | undefined;
  has(name: string): boolean;
}

const HELP = `Backlinks Hub

  hub migrate
  hub seed
  hub serve
  hub --as ada@northwind.example library search --customer <id> [--q text] [--workspace <id>] [--status <status>]
  hub --token <bhk_...> accounts list --workspace <id>
  hub library create --customer <id> --name <name> --url <url> --evidence <text> --confidence <0-100> [--status <candidate|active|paused|rejected|retired>]
  hub library update --id <resource> [--workspace <destination>|--shared] [--evidence text] [--confidence n] [--notes text|--appendNotes text] [--lastVerifiedAt iso] [--status s] [--qualityScore n] [--sources a,b] [--categories a,b]
  hub accounts create --workspace <id> --label <l> --login <identifier> [--pm ref] [--externalUserId id] [--resource id] [--registered true|false] [--notes text]
  hub next-best --workspace <id> --product <id> --strategy <id> [--mode daily|explore] [--locale en|zh]
  hub campaign list --workspace <id> [--type <directory_submission|link_exchange|other>]
  hub campaign create --workspace <id> --product <id> --strategy <id> --name <name> [--type <directory_submission|link_exchange|other>]
  hub campaign update --workspace <id> --id <campaign> [--name n] [--status <draft|active|paused|completed>] [--product id] [--strategy id] [--startsOn iso] [--endsOn iso] [--notes text]
  hub product create --workspace <id> --name <name> [--url u] [--background text] [--categories a,b] [--region r] [--audience text]
  hub product update --workspace <id> --id <product> [--name n] [--url u] [--background text] [--categories a,b] [--region r] [--audience text]
  hub submission draft --workspace <id> --campaign <id> --resource <id> [--content text]
  hub submission list --workspace <id> [link observation filters]
  hub submission record-fact --workspace <id> --campaign <id> --resource <id> --status <draft|pending_check|blocked|submitted|live|rejected|skipped|cancelled> [--content text] [--liveUrl url] [--evidenceUrl url] [--submittedAt iso] [--paid true|false] [--paidAmount 19.99] [--paidCurrency USD] [--paidAt iso]
  hub submission update --workspace <id> --id <submission> [--status <status>] [--content text] [--liveUrl url] [--evidenceUrl url] [--submittedAt iso] [--paid true|false] [--paidAmount 19.99] [--paidCurrency USD] [--paidAt iso]
  hub worklog add --workspace <id> --body <text>
Already submitted or live externally? Use submission record-fact. New external submissions, registrations, and payments are recorded directly with submission update; the platform does not approve them.
Link observations for submission draft, record-fact, update and list:
  --anchorText text --reciprocal yes|no|unknown --actualRel "nofollow sponsored"
  --linkMethod direct|shortlink|internal|unknown --httpStatus 302
  Use --actualRel= for an inspected link without rel tokens.
Link observations for submission draft, record-fact, update and list:Use --db sqlite:./data/hub.db or DATABASE_URL. --as is a trusted local-operator mode, not password authentication.
HUB_USER_EMAIL also requires HUB_ALLOW_LOCAL_USER=true. Prefer a scoped --token or HUB_TOKEN for agents.
Agents that must not see every workspace should use --token (a bhk_ secret) instead.
`;

async function main(): Promise<void> {
  const { flags, position } = parseArgv(process.argv.slice(2));
  if (position.length === 0 || flags.has("help")) {
    console.log(HELP);
    return;
  }
  const databaseUrl = flags.get("db") ?? process.env.DATABASE_URL;
  const db = await openDatabase(databaseUrl);
  try {
    await migrate(db);
    const [group, action] = position;
    const hub =
      group === "serve"
        ? createHub(db)
        : group === "seed"
          ? createHub(db, {})
          : await createHubForDatabase(db);
    if (group === "migrate") return print({ ok: true });
    if (group === "seed") return print(await seed(hub));
    if (group === "serve") {
      const server = await startServer(hub, Number(process.env.PORT ?? flags.get("port") ?? 8787));
      console.log(`Backlinks Hub listening on ${server.url}`);
      return;
    }
    const actor = await resolveActor(hub, flags);
    if (group === "library" && action === "search") {
      return print(
        await hub.searchResources(actor, {
          customerId: required(flags, "customer"),
          workspaceId: flags.get("workspace"),
          q: flags.get("q"),
          status: flags.get("status"),
        }),
      );
    }
    if (group === "library" && action === "create") {
      return print(await hub.createResource(actor, { customerId: required(flags, "customer"), ...flagRecord(flags) }));
    }
    if (group === "library" && action === "update") {
      const patch = flagRecord(flags);
      if (flags.has("workspace")) patch.workspaceId = required(flags, "workspace");
      if (flags.has("shared")) {
        if (flags.has("workspace") || flags.get("shared") !== undefined) throw new HubError("validation", "Use --shared alone or specify --workspace <destination>");
        patch.workspaceId = null;
      }
      return print(await hub.updateResource(actor, required(flags, "id"), patch));
    }
    if (group === "accounts" && action === "list") {
      return print(await hub.listOutreachAccounts(actor, required(flags, "workspace")));
    }
    if (group === "accounts" && action === "create") {
      return print(await hub.createOutreachAccount(actor, required(flags, "workspace"), { ...flagRecord(flags), label: required(flags, "label"), loginIdentifier: required(flags, "login"), passwordManagerRef: flags.get("pm"), externalUserId: flags.get("externalUserId"), resourceId: flags.get("resource") }));
    }
    if (group === "next-best") {
      return print(await hub.nextBest(actor, { workspaceId: required(flags, "workspace"), productId: required(flags, "product"), strategyId: required(flags, "strategy"), mode: flags.get("mode"), locale: flags.get("locale"), limit: flags.get("limit") ? Number(flags.get("limit")) : undefined }));
    }
    if (group === "campaign" && action === "list") {
      return print(await hub.listCampaigns(actor, required(flags, "workspace"), flags.get("type")));
    }
    if (group === "campaign" && action === "create") {
      return print(await hub.createCampaign(actor, required(flags, "workspace"), { name: required(flags, "name"), productId: required(flags, "product"), strategyId: required(flags, "strategy"), type: flags.get("type"), notes: flags.get("notes") }));
    }
    if (group === "campaign" && action === "update") {
      const patch: Record<string, unknown> = {};
      for (const [flag, key] of [["name", "name"], ["type", "type"], ["status", "status"], ["notes", "notes"], ["product", "productId"], ["strategy", "strategyId"], ["startsOn", "startsOn"], ["endsOn", "endsOn"]]) {
        const value = flags.get(flag);
        if (value !== undefined) patch[key] = value;
      }
      return print(await hub.updateCampaign(actor, required(flags, "workspace"), required(flags, "id"), patch));
    }
    if (group === "product" && action === "create") {
      return print(await hub.createProduct(actor, required(flags, "workspace"), flagRecord(flags)));
    }
    if (group === "product" && action === "update") {
      return print(await hub.updateProduct(actor, required(flags, "workspace"), required(flags, "id"), flagRecord(flags)));
    }
    if (group === "submission" && action === "draft") {
      return print(await hub.draftSubmission(actor, required(flags, "workspace"), flagRecord(flags)));
    }
    if (group === "submission" && action === "list") {
      return print(await hub.listSubmissions(actor, required(flags, "workspace"), flagRecord(flags)));
    }
    if (group === "submission" && action === "record-fact") {
      return print(await hub.recordSubmissionFact(actor, required(flags, "workspace"), flagRecord(flags)));
    }
    if (group === "submission" && action === "update") {
      return print(await hub.updateSubmission(actor, required(flags, "workspace"), required(flags, "id"), flagRecord(flags)));
    }
    if (group === "worklog" && action === "add") {
      return print(await hub.addWorkLog(actor, { workspaceId: required(flags, "workspace"), body: required(flags, "body"), campaignId: flags.get("campaign"), submissionId: flags.get("submission"), resourceId: flags.get("resource") }));
    }
    throw new HubError("validation", `Unknown command. Run hub --help`);
  } finally {
    if (position[0] !== "serve") await db.close();
  }
}

async function resolveActor(hub: Hub, flags: Flags): Promise<Actor> {
  const token = flags.get("token") ?? process.env.HUB_TOKEN;
  if (token) {
    const actor = await hub.actorFromApiToken(token);
    if (!actor) throw new HubError("unauthorized", "Invalid token", 401);
    return actor;
  }
  const asEmail = flags.get("as");
  if (asEmail) return hub.localActorByEmail(asEmail);
  const envEmail = process.env.HUB_USER_EMAIL;
  if (envEmail && process.env.HUB_ALLOW_LOCAL_USER === "true") return hub.localActorByEmail(envEmail);
  if (envEmail) {
    throw new HubError("forbidden", "HUB_USER_EMAIL is trusted local mode. Set HUB_ALLOW_LOCAL_USER=true explicitly or use --token.", 403);
  }
  throw new HubError("unauthorized", "Pass --token <bhk_...>, --as <email> in trusted local mode, or set HUB_USER_EMAIL with HUB_ALLOW_LOCAL_USER=true.", 401);
}

function flagRecord(flags: Flags): Record<string, unknown> {
  const names = [
    "name",
    "url",
    "evidence",
    "confidence",
    "categories",
    "region",
    "language",
    "costModel",
    "followType",
    "qualityScore",
    "status",
    "sources",
    "notes",
    "appendNotes",
    "lastVerifiedAt",
    "verifyIntervalDays",
    "workspace",
    "campaign",
    "resource",
    "account",
    "content",
    "liveUrl",
    "evidenceUrl",
    "submittedAt",
    "paidAmount",
    "paidCurrency",
    "paidAt",
    "anchorText",
    "reciprocal",
    "actualRel",
    "linkMethod",
    "httpStatus",
    "background",
    "audience",
  ];
  const record: Record<string, unknown> = {};
  const aliases: Record<string, string> = {
    workspace: "workspaceId",
    campaign: "campaignId",
    resource: "resourceId",
    account: "accountId",
  };
  for (const name of names) {
    const value = flags.get(name);
    if (value !== undefined) record[aliases[name] ?? name] = value;
  }
  if (flags.has("registered")) {
    const value = flags.get("registered");
    if (value === undefined || value === "true") record.registered = true;
    else if (value === "false") record.registered = false;
    else throw new HubError("validation", "--registered must be true or false");
  }
  if (flags.has("paid")) {
    const value = flags.get("paid");
    if (value === undefined || value === "true") record.paid = true;
    else if (value === "false") record.paid = false;
    else throw new HubError("validation", "--paid must be true or false");
  }
  if (flags.has("password")) throw new HubError("validation", "Do not send passwords. Store a login identifier and a password-manager reference only.");
  return record;
}

function required(flags: Flags, name: string): string {
  const value = flags.get(name);
  if (!value) throw new HubError("validation", `--${name} is required`);
  return value;
}

function print(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function parseArgv(argv: string[]): { flags: Flags; position: string[] } {
  const values = new Map<string, string>();
  const position: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--") {
      position.push(...argv.slice(index + 1));
      break;
    }
    if (!arg.startsWith("--")) {
      position.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = (eq === -1 ? arg.slice(2) : arg.slice(2, eq)).trim();
    if (!name) continue;
    if (eq !== -1) {
      values.set(name, arg.slice(eq + 1));
      continue;
    }
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) values.set(name, "true");
    else {
      values.set(name, next);
      index += 1;
    }
  }
  return {
    position,
    flags: {
      has: (name) => values.has(name),
      get: (name) => {
        const value = values.get(name);
        if (value === undefined || value === "true" && name !== "help") return value === "true" ? undefined : value;
        return value;
      },
    },
  };
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  const code = err instanceof HubError ? err.code : "internal";
  console.error(JSON.stringify({ error: { code, message } }));
  process.exitCode = 1;
});
