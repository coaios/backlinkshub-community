import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { createHub } from "../src/boot.js";
import type { Db } from "../src/db/types.js";
import { migrate } from "../src/db/migrate.js";
import { MIGRATIONS } from "../src/db/schema.js";
import { openSqlite } from "../src/db/sqlite.js";
import { userActor } from "../src/domain/service.js";

/** Writes a submission the way code before migration 023 did, so the quota check does not run on the legacy schema. */
async function insertLegacyDraft(db: Db, input: { workspaceId: string; campaignId: string; productId: string; resourceId: string }): Promise<string> {
  const id = randomUUID();
  const stamp = new Date().toISOString();
  await db.run(
    `INSERT INTO submissions (id, workspace_id, campaign_id, product_id, resource_id, account_id, status, live_url, content, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, NULL, 'draft', '', '', ?, ?)`,
    [id, input.workspaceId, input.campaignId, input.productId, input.resourceId, stamp, stamp],
  );
  return id;
}

describe("schema migrations", () => {
  it("adds resource and read-only token migrations without losing existing records", async () => {
    const db = openSqlite(":memory:");
    try {
      await db.exec(`CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
      for (const migration of MIGRATIONS.slice(0, 3)) {
        await db.transaction(async () => {
          for (const statement of migration.statements) await db.exec(statement);
          await db.run(`INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)`, [
            migration.id,
            new Date().toISOString(),
          ]);
        });
      }

      const hub = createHub(db, {});
      const auth = await hub.signUp({
        email: "migration@example.test",
        password: "example-password",
        displayName: "Migration",
        customerName: "Migration Studio",
      });
      const actor = userActor(auth.user.id);
      const workspace = await hub.createWorkspace(actor, { customerId: auth.customer.id, name: "Desk" });
      const oldTokenValue = "bhk_pre-migration-token";
      await db.run(
        `INSERT INTO api_tokens (id, customer_id, created_by_user_id, name, token_hash, library_access, revoked_at, created_at)
         VALUES (?, ?, ?, ?, ?, 0, NULL, ?)`,
        [
          "pre-migration-token",
          auth.customer.id,
          auth.user.id,
          "pre-migration",
          createHash("sha256").update(oldTokenValue).digest("hex"),
          new Date().toISOString(),
        ],
      );
      await db.run(`INSERT INTO api_token_workspaces (token_id, workspace_id) VALUES (?, ?)`, [
        "pre-migration-token",
        workspace.id,
      ]);
      // Use the legacy schema to reproduce a record written before quality_rated existed.
      const resource = { id: "existing-directory" };
      await db.run(`INSERT INTO resources (id, customer_id, name, url, categories, cost_model, follow_type, quality_score,
        evidence, confidence, status, created_at, updated_at) VALUES (?, ?, 'Existing directory', 'https://existing.example/',
        '[]', 'free', 'unknown', 0, 'Existing evidence', 80, 'active', ?, ?)`,
        [resource.id, auth.customer.id, new Date().toISOString(), new Date().toISOString()]);
      const product = await hub.createProduct(actor, workspace.id, { name: "Widget" });
      const strategy = await hub.createStrategy(actor, workspace.id, { name: "Manual", budget: "low", followPreference: "any" });
      const campaignId = randomUUID();
      const createdAt = new Date().toISOString();
      await db.run(
        `INSERT INTO campaigns (id, workspace_id, product_id, strategy_id, name, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Existing', 'draft', ?, ?)`,
        [campaignId, workspace.id, product.id, strategy.id, createdAt, createdAt],
      );
      await insertLegacyDraft(db, { workspaceId: workspace.id, campaignId, productId: product.id, resourceId: resource.id });

      await migrate(db);
      const migratedToken = await hub.actorFromApiToken(oldTokenValue);
      assert.equal(migratedToken?.type, "token");
      if (migratedToken?.type === "token") assert.equal(migratedToken.readOnly, false);
      const retired = await hub.updateResource(actor, resource.id, { status: "retired" });
      assert.equal(retired.status, "retired");
      assert.equal(retired.costModel, "free");
      assert.equal(retired.qualityRated, false);
      assert.equal((await hub.getResource(actor, resource.id)).name, "Existing directory");
      const newResource = await hub.createResource(actor, {
        customerId: auth.customer.id,
        name: "Unpriced new record",
        url: "https://unpriced.example",
        evidence: "No pricing information has been checked.",
        confidence: 50,
      });
      assert.equal(newResource.costModel, "unknown");
      assert.equal((await hub.listSubmissions(actor, workspace.id)).length, 1);
      await hub.createOutreachAccount(actor, workspace.id, {
        label: "Migrated account",
        loginIdentifier: "migration@example.test",
        passwordManagerRef: "pm://migration",
        resourceId: resource.id,
        externalUserId: "site-user-7",
      });
      const [migratedAccount] = await hub.listOutreachAccounts(actor, workspace.id);
      assert.equal(migratedAccount?.externalUserId, "site-user-7");
      assert.deepEqual(await db.all(`PRAGMA foreign_key_check`), []);
    } finally {
      await db.close();
    }
  });

  it("converts legacy approvals to pending checks and drops approval-era tables", async () => {
    const db = openSqlite(":memory:");
    try {
      await db.exec(`CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
      const beforeRemoval = MIGRATIONS.slice(0, MIGRATIONS.findIndex((m) => m.id === "017_remove_approvals"));
      for (const migration of beforeRemoval) {
        await db.transaction(async () => {
          for (const statement of migration.sqliteStatements ?? migration.statements) await db.exec(statement);
          await db.run(`INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)`, [migration.id, new Date().toISOString()]);
        });
      }

      const hub = createHub(db, {});
      const auth = await hub.signUp({
        email: "approvals@example.test",
        password: "example-password",
        displayName: "Approvals",
        customerName: "Approvals Studio",
      });
      const actor = userActor(auth.user.id);
      const workspace = await hub.createWorkspace(actor, { customerId: auth.customer.id, name: "Desk" });
      const resource = await hub.createResource(actor, {
        customerId: auth.customer.id,
        name: "Legacy Directory",
        url: "https://legacy.example",
        evidence: "Legacy evidence.",
        confidence: 80,
      });
      const product = await hub.createProduct(actor, workspace.id, { name: "Widget" });
      const strategy = await hub.createStrategy(actor, workspace.id, { name: "Manual", budget: "low", followPreference: "any" });
      const campaign = await hub.createCampaign(actor, workspace.id, { name: "Legacy", productId: product.id, strategyId: strategy.id });
      const draftId = await insertLegacyDraft(db, { workspaceId: workspace.id, campaignId: campaign.id, productId: product.id, resourceId: resource.id });
      await db.run(`UPDATE submissions SET status = 'pending_approval' WHERE id = ?`, [draftId]);
      const now = new Date().toISOString();
      await db.run(
        `INSERT INTO jobs (id, customer_id, workspace_id, kind, status, run_at, payload, last_error, created_at, finished_at)
         VALUES (?, ?, ?, 'approval_reminder', 'pending', ?, '{}', '', ?, NULL),
                (?, ?, ?, 'reverify_resources', 'pending', ?, '{}', '', ?, NULL)`,
        ["legacy-reminder", auth.customer.id, workspace.id, now, now, "legacy-reverify", auth.customer.id, workspace.id, now, now],
      );

      await migrate(db);

      assert.equal((await hub.listSubmissions(actor, workspace.id))[0]?.status, "pending_check");
      assert.deepEqual(
        (await db.all<{ id: string }>(`SELECT id FROM jobs ORDER BY id`)).map((row) => row.id),
        ["legacy-reverify"],
      );
      assert.deepEqual(
        await db.all(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('customer_policies', 'recorded_actions')`),
        [],
      );
      assert.deepEqual(await db.all(`PRAGMA foreign_key_check`), []);
    } finally {
      await db.close();
    }
  });
});
