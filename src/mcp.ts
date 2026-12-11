import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createHubForDatabase } from "./boot.js";
import { openDatabase } from "./db/open.js";
import { migrate } from "./db/migrate.js";
import { HubError } from "./domain/errors.js";
import { Hub } from "./domain/service.js";
import { PLAYBOOK_NAMES, playbookDetail, playbookSummaries, renderPlaybookMarkdown } from "./playbooks.js";
import { BUDGETS, CAMPAIGN_STATUSES, CAMPAIGN_TYPES, CHANNELS, FOLLOW_PREFERENCES, LINK_METHODS, RECIPROCAL_VALUES, RESOURCE_STATUSES, SUBMISSION_FACT_STATUSES, type Actor } from "./domain/types.js";

type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

function ok(value: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function fail(err: unknown): ToolResult {
  const message = err instanceof Error ? err.message : String(err);
  const code = err instanceof HubError ? err.code : "internal";
  return { content: [{ type: "text", text: JSON.stringify({ error: { code, message } }) }], isError: true };
}

async function run(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return ok(await fn());
  } catch (err) {
    return fail(err);
  }
}

const observationFields = {
  anchorText: z.string().nullable().optional(),
  reciprocal: z.enum(RECIPROCAL_VALUES).optional(),
  actualRel: z.string().nullable().optional().describe("Observed rel tokens. Empty means inspected with no tokens. Null means unchecked."),
  linkMethod: z.enum(LINK_METHODS).optional(),
  httpStatus: z.number().int().min(100).max(599).nullable().optional(),
};

const productFields = {
  url: z.string().optional(),
  background: z.string().optional(),
  categories: z.union([z.string(), z.array(z.string())]).optional(),
  region: z.string().optional(),
  audience: z.string().optional(),
};

/** Tools for the core agent loop. Payments, plan changes and API keys stay in the web app. */
export function buildMcpServer(hub: Hub, actor: Actor): McpServer {
  const server = new McpServer({ name: "backlinks-hub", version: "0.1.0" });

  server.registerTool(
    "library_search",
    {
      description: "Search the customer resource library, optionally as seen from one workspace.",
      inputSchema: {
        customerId: z.string(),
        workspaceId: z.string().optional(),
        q: z.string().optional(),
        status: z.string().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => run(() => hub.searchResources(actor, args)),
  );

  server.registerTool(
    "resource_create",
    {
      description: "Create a library resource. Evidence and confidence are required. Omit workspaceId for a shared resource.",
      inputSchema: {
        customerId: z.string(),
        name: z.string(),
        url: z.string(),
        evidence: z.string(),
        confidence: z.number().int().min(0).max(100),
        workspaceId: z.string().optional(),
        categories: z.union([z.string(), z.array(z.string())]).optional(),
        region: z.string().optional(),
        costModel: z.enum(["unknown", "free", "freemium", "paid"]).optional(),
        followType: z.enum(["dofollow", "nofollow", "mixed", "unknown"]).optional(),
        qualityScore: z.number().int().min(0).max(100).nullable().optional(),
        status: z.enum(RESOURCE_STATUSES).optional(),
        sources: z.union([z.string(), z.array(z.string())]).optional(),
        notes: z.string().optional(),
      },
    },
    async (args) => run(() => hub.createResource(actor, args)),
  );

  server.registerTool(
    "resource_update",
    {
      description: "Update a resource. Use this to attach new evidence, confidence, or a verification time.",
      inputSchema: {
        resourceId: z.string(),
        workspaceId: z.string().min(1).nullable().optional().describe("Destination workspace, or null for the shared library."),
        evidence: z.string().optional(),
        confidence: z.number().int().min(0).max(100).optional(),
        categories: z.union([z.string(), z.array(z.string())]).optional(),
        costModel: z.enum(["unknown", "free", "freemium", "paid"]).optional(),
        followType: z.enum(["dofollow", "nofollow", "mixed", "unknown"]).optional(),
        notes: z.string().optional(),
        appendNotes: z.string().optional(),
        status: z.enum(RESOURCE_STATUSES).optional(),
        lastVerifiedAt: z.string().optional(),
        qualityScore: z.number().int().min(0).max(100).nullable().optional(),
        sources: z.union([z.string(), z.array(z.string())]).optional(),
      },
    },
    async ({ resourceId, ...patch }) => run(() => hub.updateResource(actor, resourceId, patch)),
  );

  server.registerTool(
    "next_best_resources",
    {
      description: "Rank daily opportunities. Use explore to include candidates, unrelated categories and prior submissions.",
      inputSchema: {
        workspaceId: z.string(),
        productId: z.string(),
        strategyId: z.string(),
        mode: z.enum(["daily", "explore"]).optional(),
        locale: z.enum(["en", "zh"]).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => run(() => hub.nextBest(actor, args)),
  );

  server.registerTool(
    "account_create",
    {
      description: "Record an outreach account by login identifier and password-manager reference. Never send passwords.",
      inputSchema: {
        workspaceId: z.string(),
        label: z.string(),
        loginIdentifier: z.string(),
        passwordManagerRef: z.string().optional(),
        externalUserId: z.string().optional(),
        resourceId: z.string().optional(),
        notes: z.string().optional(),
        registered: z.boolean().optional(),
      },
    },
    async ({ workspaceId, ...input }) => run(() => hub.createOutreachAccount(actor, workspaceId, input)),
  );

  server.registerTool(
    "account_update",
    {
      description: "Update an outreach account's registration state, login identifier, external user ID, or notes after an external registration. Never send passwords.",
      inputSchema: {
        workspaceId: z.string(),
        accountId: z.string(),
        label: z.string().optional(),
        loginIdentifier: z.string().optional(),
        passwordManagerRef: z.string().optional(),
        externalUserId: z.string().optional(),
        resourceId: z.string().optional(),
        notes: z.string().optional(),
        registered: z.boolean().optional(),
      },
    },
    async ({ workspaceId, accountId, ...patch }) =>
      run(() => hub.updateOutreachAccount(actor, workspaceId, accountId, patch)),
  );

  server.registerTool(
    "accounts_list",
    {
      description: "List outreach accounts in a workspace the caller can read. Passwords are never stored or returned.",
      inputSchema: { workspaceId: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ workspaceId }) => run(() => hub.listOutreachAccounts(actor, workspaceId)),
  );

  server.registerTool(
    "campaign_list",
    {
      description: "List workspace campaigns, optionally filtered by type.",
      inputSchema: { workspaceId: z.string(), type: z.enum(CAMPAIGN_TYPES).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ workspaceId, type }) => run(() => hub.listCampaigns(actor, workspaceId, type)),
  );

  server.registerTool(
    "campaign_create",
    {
      description: "Create a campaign for a product under a strategy.",
      inputSchema: {
        workspaceId: z.string(),
        productId: z.string(),
        strategyId: z.string(),
        name: z.string(),
        type: z.enum(CAMPAIGN_TYPES).optional(),
        notes: z.string().optional(),
      },
    },
    async ({ workspaceId, ...input }) => run(() => hub.createCampaign(actor, workspaceId, input)),
  );

  server.registerTool(
    "campaign_update",
    {
      description: "Update a campaign: name, status, product, strategy, dates, or notes.",
      inputSchema: {
        workspaceId: z.string(),
        campaignId: z.string(),
        name: z.string().optional(),
        type: z.enum(CAMPAIGN_TYPES).optional(),
        status: z.enum(CAMPAIGN_STATUSES).optional(),
        productId: z.string().optional(),
        strategyId: z.string().optional(),
        startsOn: z.string().optional(),
        endsOn: z.string().optional(),
        notes: z.string().optional(),
      },
    },
    async ({ workspaceId, campaignId, ...patch }) => run(() => hub.updateCampaign(actor, workspaceId, campaignId, patch)),
  );

  server.registerTool(
    "product_create",
    {
      description: "Create a product in a workspace.",
      inputSchema: { workspaceId: z.string(), name: z.string(), ...productFields },
    },
    async ({ workspaceId, ...input }) => run(() => hub.createProduct(actor, workspaceId, input)),
  );

  server.registerTool(
    "product_update",
    {
      description: "Update a product profile: name, url, background, categories, region, or audience.",
      inputSchema: {
        workspaceId: z.string(),
        productId: z.string(),
        name: z.string().optional(),
        ...productFields,
      },
    },
    async ({ workspaceId, productId, ...patch }) => run(() => hub.updateProduct(actor, workspaceId, productId, patch)),
  );

  server.registerTool(
    "strategy_list",
    {
      description: "List outreach strategies in a workspace.",
      inputSchema: { workspaceId: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ workspaceId }) => run(() => hub.listStrategies(actor, workspaceId)),
  );

  server.registerTool(
    "strategy_create",
    {
      description: "Create an outreach strategy in a workspace.",
      inputSchema: {
        workspaceId: z.string(),
        name: z.string(),
        budget: z.enum(BUDGETS).optional(),
        followPreference: z.enum(FOLLOW_PREFERENCES).optional(),
        categories: z.union([z.string(), z.array(z.string())]).optional(),
        region: z.string().optional(),
        channel: z.enum(CHANNELS).optional(),
        notes: z.string().optional(),
      },
    },
    async ({ workspaceId, ...input }) => run(() => hub.createStrategy(actor, workspaceId, input)),
  );

  server.registerTool(
    "submission_draft",
    {
      description: "Draft a submission. This does not perform the official submit.",
      inputSchema: {
        ...observationFields,
        workspaceId: z.string(),
        campaignId: z.string(),
        resourceId: z.string(),
        content: z.string().optional(),
        accountId: z.string().optional(),
      },
    },
    async ({ workspaceId, ...input }) => run(() => hub.draftSubmission(actor, workspaceId, input)),
  );

  server.registerTool(
    "submission_list",
    {
      description: "List submissions, optionally filtering by observed link fields.",
      inputSchema: { workspaceId: z.string(), ...observationFields },
      annotations: { readOnlyHint: true },
    },
    async ({ workspaceId, ...filters }) => run(() => hub.listSubmissions(actor, workspaceId, filters)),
  );

  server.registerTool(
    "submission_record_fact",
    {
      description:
        "Record an existing submission fact. This only updates Backlinks Hub records; it never submits to an external site. Use pending_check when no directory receipt exists yet, blocked with content for the blocker and resume point, submitted only with evidenceUrl (the receipt), and live only with liveUrl.",
      inputSchema: {
        ...observationFields,
        workspaceId: z.string(),
        campaignId: z.string(),
        resourceId: z.string(),
        status: z.enum(SUBMISSION_FACT_STATUSES),
        liveUrl: z.string().optional(),
        evidenceUrl: z.string().optional(),
        submittedAt: z.string().optional(),
        content: z.string().optional(),
        accountId: z.string().optional(),
        paid: z.boolean().optional(),
        paidAmount: z.string().optional().describe("Decimal amount paid outside the platform, such as 19.99. Requires paid true."),
        paidCurrency: z.string().optional().describe("ISO 4217 currency code, such as USD. Required with paidAmount."),
        paidAt: z.string().optional().describe("ISO date the payment was made. Requires paid true."),
      },
    },
    async ({ workspaceId, ...input }) => run(() => hub.recordSubmissionFact(actor, workspaceId, input)),
  );

  server.registerTool(
    "submission_update",
    {
      description:
        "Update a submission record with its current status, live URL, evidence, content, or paid state. Agents report external submissions and payments directly; no approval is required. The same receipt and blocker rules as submission_record_fact apply.",
      inputSchema: {
        ...observationFields,
        workspaceId: z.string(),
        submissionId: z.string(),
        status: z.enum(SUBMISSION_FACT_STATUSES).optional(),
        liveUrl: z.string().optional(),
        evidenceUrl: z.string().optional(),
        submittedAt: z.string().optional(),
        content: z.string().optional(),
        paid: z.boolean().optional(),
        paidAmount: z.string().optional(),
        paidCurrency: z.string().optional(),
        paidAt: z.string().optional(),
      },
    },
    async ({ workspaceId, submissionId, ...patch }) =>
      run(() => hub.updateSubmission(actor, workspaceId, submissionId, patch)),
  );

  server.registerTool(
    "work_log_write",
    {
      description: "Append an operational work log entry. This is a diary, separate from the audit log.",
      inputSchema: {
        workspaceId: z.string(),
        body: z.string(),
        campaignId: z.string().optional(),
        submissionId: z.string().optional(),
        resourceId: z.string().optional(),
      },
    },
    async (args) => run(() => hub.addWorkLog(actor, args)),
  );

  server.registerTool(
    "sop_list",
    {
      description: "List the live agent playbooks the platform serves, with a short summary of each and the playbook version.",
      inputSchema: { locale: z.enum(["en", "zh"]).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ locale }) => ok(playbookSummaries(locale ?? "en")),
  );

  server.registerTool(
    "sop_get",
    {
      description:
        "Get one playbook in full: shared rules, the MCP tools it uses, its sections, and any active organization or workspace addenda evolved from past outcomes.",
      inputSchema: {
        name: z.enum(PLAYBOOK_NAMES),
        locale: z.enum(["en", "zh"]).optional(),
        workspaceId: z.string().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ name, locale, workspaceId }) =>
      run(async () => {
        const lang = locale ?? "en";
        const base = playbookDetail(name, lang);
        const addenda = await hub.activePlaybookAddenda(actor, { workspaceId, playbookName: name, locale: lang });
        if (!addenda.length) return base;
        return {
          ...base,
          customAddenda: addenda.map((item) => ({
            scope: item.workspaceId ? "workspace" : "organization",
            workspaceId: item.workspaceId,
            version: item.version,
            addendum: item.addendum,
            evidenceSummary: item.evidenceSummary,
            updatedAt: item.createdAt,
          })),
        };
      }),
  );

  server.registerTool(
    "playbook_review_data",
    {
      description:
        "Aggregate recent submission outcomes (status counts, live rate, blocked/rejected samples) and work logs so the agent can analyze patterns and evolve playbooks.",
      inputSchema: {
        customerId: z.string().optional(),
        workspaceId: z.string().optional(),
        days: z.number().int().min(1).max(365).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => run(() => hub.reviewPlaybookData(actor, args)),
  );

  server.registerTool(
    "playbook_evolve",
    {
      description:
        "Publish a new active organization or workspace playbook addendum backed by observed outcome evidence. Previous versions are preserved for rollback in the web app.",
      inputSchema: {
        playbookName: z.enum(PLAYBOOK_NAMES),
        locale: z.enum(["en", "zh"]).optional(),
        addendum: z.string(),
        evidenceSummary: z.string(),
        customerId: z.string().optional(),
        workspaceId: z.string().optional(),
      },
    },
    async (args) => run(() => hub.evolvePlaybook(actor, args)),
  );

  for (const name of PLAYBOOK_NAMES) {
    server.registerPrompt(
      name,
      {
        title: `Playbook: ${name}`,
        description: `Load the ${name} playbook as instructions for the agent. Read-only; it does not change any data.`,
        argsSchema: { locale: z.enum(["en", "zh"]).optional() },
      },
      async ({ locale }) => ({
        messages: [
          {
            role: "user" as const,
            content: { type: "text" as const, text: renderPlaybookMarkdown(name, locale ?? "en") },
          },
        ],
      }),
    );
  }

  return server;
}

export async function actorFromEnv(hub: Hub, env: NodeJS.ProcessEnv = process.env): Promise<Actor> {
  if (env.HUB_TOKEN) {
    const actor = await hub.actorFromApiToken(env.HUB_TOKEN);
    if (!actor) throw new HubError("unauthorized", "Invalid HUB_TOKEN", 401);
    return actor;
  }
  if (env.HUB_USER_EMAIL && env.HUB_ALLOW_LOCAL_USER === "true") {
    return hub.localActorByEmail(env.HUB_USER_EMAIL);
  }
  if (env.HUB_USER_EMAIL) {
    throw new HubError("forbidden", "HUB_USER_EMAIL is trusted local mode. Set HUB_ALLOW_LOCAL_USER=true only for a trusted local operator, or use HUB_TOKEN.", 403);
  }
  throw new HubError("unauthorized", "Set HUB_TOKEN, or explicitly enable trusted local mode with HUB_USER_EMAIL and HUB_ALLOW_LOCAL_USER=true.", 401);
}

async function main(): Promise<void> {
  const db = await openDatabase();
  await migrate(db);
  const hub = await createHubForDatabase(db);
  const actor = await actorFromEnv(hub);
  const server = buildMcpServer(hub, actor);
  await server.connect(new StdioServerTransport());
}

function isDirectRun(): boolean {
  const argvPath = process.argv[1];
  if (!argvPath) return false;
  return resolve(argvPath) === fileURLToPath(import.meta.url);
}

if (isDirectRun()) {
  main().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(JSON.stringify({ error: message }));
    process.exitCode = 1;
  });
}
