import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createHub } from "../src/boot.js";
import { openSqlite } from "../src/db/sqlite.js";
import { migrate } from "../src/db/migrate.js";
import { userActor } from "../src/domain/service.js";
import { startServer } from "../src/http/server.js";
import { actorFromEnv, buildMcpServer } from "../src/mcp.js";

describe("mcp", () => {
  const db = openSqlite(":memory:");

  after(async () => {
    await db.close();
  });

  it("performs the core agent operations and records paid listings", async () => {
    await migrate(db);
    const hub = createHub(db, {});
    const auth = await hub.signUp({
      email: "ada@mcp.example",
      password: "example-password",
      displayName: "Ada Mcp",
      customerName: "Mcp Studio",
    });
    const actor = userActor(auth.user.id);
    const workspace = await hub.createWorkspace(actor, { customerId: auth.customer.id, name: "Desk" });
    await hub.createOutreachAccount(actor, workspace.id, {
      label: "MCP identity",
      loginIdentifier: "ada@mcp.example",
      passwordManagerRef: "pm://mcp/ada",
    });
    const issued = await hub.createApiToken(actor, {
      customerId: auth.customer.id,
      name: "mcp",
      library: true,
      workspaceIds: [workspace.id],
    });
    const token = await hub.actorFromApiToken(issued.token);
    assert.ok(token);
    await assert.rejects(() => actorFromEnv(hub, { HUB_USER_EMAIL: auth.user.email }), /trusted local mode/);
    assert.equal(
      (await actorFromEnv(hub, { HUB_USER_EMAIL: auth.user.email, HUB_ALLOW_LOCAL_USER: "true" })).type,
      "user",
    );

    const server = buildMcpServer(hub, token);
    const client = new Client({ name: "mcp-test", version: "0.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

    const created = json<{ id: string; categories: string[]; sources: string[]; costModel: string }>(
      await client.callTool({
        name: "resource_create",
        arguments: {
          customerId: auth.customer.id,
          name: "Example Mcp Atlas",
          url: "https://mcp-atlas.example",
          evidence: "Fictional MCP evidence.",
          confidence: 80,
          categories: ["notes", "writing"],
          region: "us",
          followType: "dofollow",
          qualityScore: 70,
          sources: ["manual", "https://mcp-atlas.example/about"],
        },
      }),
    );
    assert.deepEqual(created.categories, ["notes", "writing"]);
    assert.deepEqual(created.sources, ["manual", "https://mcp-atlas.example/about"]);
    assert.equal(created.costModel, "unknown");
    const updated = json<{ evidence: string; categories: string[]; sources: string[] }>(
      await client.callTool({
        name: "resource_update",
        arguments: {
          resourceId: created.id,
          evidence: "Evidence updated by the MCP tool.",
          confidence: 88,
          status: "active",
          categories: ["research", "writing"],
          sources: ["manual", "https://mcp-atlas.example/review"],
        },
      }),
    );
    assert.match(updated.evidence, /updated by the MCP tool/);
    assert.deepEqual(updated.categories, ["research", "writing"]);
    assert.deepEqual(updated.sources, ["manual", "https://mcp-atlas.example/review"]);
    const found = json<Array<{ name: string }>>(
      await client.callTool({
        name: "library_search",
        arguments: { customerId: auth.customer.id, q: "Mcp Atlas" },
      }),
    );
    assert.equal(found[0]?.name, "Example Mcp Atlas");
    const accounts = json<Array<{ label: string }>>(
      await client.callTool({ name: "accounts_list", arguments: { workspaceId: workspace.id } }),
    );
    assert.equal(accounts[0]?.label, "MCP identity");

    const product = json<{ id: string }>(await client.callTool({
      name: "product_create", arguments: { workspaceId: workspace.id, name: "Mcp Crane", categories: "writing", region: "us" },
    }));
    const strategy = await hub.createStrategy(actor, workspace.id, {
      name: "Quiet",
      budget: "low",
      followPreference: "dofollow",
      categories: "notes",
      region: "us",
      channel: "seo",
    });
    const ranked = json<Array<{ resource: { name: string } }>>(
      await client.callTool({
        name: "next_best_resources",
        arguments: { workspaceId: workspace.id, productId: product.id, strategyId: strategy.id },
      }),
    );
    assert.equal(ranked[0]?.resource.name, "Example Mcp Atlas");
    const campaign = json<{ id: string }>(
      await client.callTool({
        name: "campaign_create",
        arguments: { workspaceId: workspace.id, productId: product.id, strategyId: strategy.id, name: "MCP window" },
      }),
    );
    const draft = json<{ id: string; status: string }>(
      await client.callTool({
        name: "submission_draft",
        arguments: { workspaceId: workspace.id, campaignId: campaign.id, resourceId: created.id, content: "MCP draft." },
      }),
    );
    assert.equal(draft.status, "draft");
    const entry = json<{ body: string }>(
      await client.callTool({
        name: "work_log_write",
        arguments: { workspaceId: workspace.id, body: "MCP wrote the diary entry.", submissionId: draft.id },
      }),
    );
    assert.match(entry.body, /diary entry/);
    const historicalResource = await hub.createResource(actor, {
      customerId: auth.customer.id,
      name: "Historical MCP Listing",
      url: "https://historical-mcp.example",
      evidence: "Listing predated the workspace import.",
      confidence: 75,
    });
    const recordedFact = json<{ status: string; liveUrl: string }>(
      await client.callTool({
        name: "submission_record_fact",
        arguments: {
          workspaceId: workspace.id,
          campaignId: campaign.id,
          resourceId: historicalResource.id,
          status: "live",
          liveUrl: "https://historical-mcp.example/mcp-crane",
        },
      }),
    );
    assert.equal(recordedFact.status, "live");
    assert.equal(recordedFact.liveUrl, "https://historical-mcp.example/mcp-crane");
    const submissions = json<Array<{ status: string }>>(
      await client.callTool({ name: "submission_list", arguments: { workspaceId: workspace.id } }),
    );
    assert.ok(submissions.some((submission) => submission.status === "draft"));
    assert.ok(submissions.some((submission) => submission.status === "live"));
    const paidDraft = json<{ paid: boolean }>(
      await client.callTool({
        name: "submission_update",
        arguments: { workspaceId: workspace.id, submissionId: draft.id, paid: true },
      }),
    );
    assert.equal(paidDraft.paid, true);
    await client.close();
    await server.close();
  });

  it("serves eleven playbooks whose tools are all registered, and one prompt per playbook", async () => {
    const hub = createHub(db, {});
    const server = buildMcpServer(hub, userActor("sop-test"));
    const client = new Client({ name: "sop-test", version: "0.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

    const { tools } = await client.listTools();
    const registered = new Set(tools.map((tool) => tool.name));
    assert.ok(registered.has("sop_list") && registered.has("sop_get"));

    const { prompts } = await client.listPrompts();
    assert.equal(prompts.length, 11);

    const listed = json<Array<{ name: string; title: string }>>(await client.callTool({ name: "sop_list", arguments: { locale: "zh" } }));
    assert.equal(listed.length, 11);
    assert.ok(listed.some((playbook) => playbook.name === "record-submission"));
    for (const playbook of listed) assert.match(playbook.title, /[\u4e00-\u9fff]/, playbook.name);

    for (const { name } of listed) {
      for (const locale of ["en", "zh"] as const) {
        const playbook = json<{ tools: string[]; sections: unknown[] }>(
          await client.callTool({ name: "sop_get", arguments: { name, locale } }),
        );
        assert.ok(playbook.sections.length > 0, name);
        for (const tool of playbook.tools) assert.ok(registered.has(tool), `${name} names unknown tool ${tool}`);
      }
    }
    await client.close();
    await server.close();
  });

  it("serves remote Streamable HTTP /mcp with API key auth and read-only enforcement", async () => {
    const remoteDb = openSqlite(":memory:");
    await migrate(remoteDb);
    const hub = createHub(remoteDb, {});
    const http = await startServer(hub, 0);
    try {
      const noKey = await fetch(`${http.url}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      });
      assert.equal(noKey.status, 401);

      const badKey = await fetch(`${http.url}/mcp`, {
        method: "POST",
        headers: { Authorization: "Bearer bhk_invalid", "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      });
      assert.equal(badKey.status, 401);

      const auth = await hub.signUp({
        email: "remote-mcp@northwind.example",
        password: "example-password",
        displayName: "Remote MCP",
        customerName: "Remote Studio",
      });
      const owner = userActor(auth.user.id);
      const workspace = await hub.createWorkspace(owner, { customerId: auth.customer.id, name: "Cloud" });
      const rwKey = await hub.createApiToken(owner, { customerId: auth.customer.id, name: "rw", library: true, workspaceIds: [workspace.id] });
      const roKey = await hub.createApiToken(owner, { customerId: auth.customer.id, name: "ro", library: true, readOnly: true, workspaceIds: [workspace.id] });

      const rwClient = new Client({ name: "remote-rw", version: "0.0.0" });
      await rwClient.connect(new StreamableHTTPClientTransport(new URL(`${http.url}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${rwKey.token}` } },
      }));
      const { tools } = await rwClient.listTools();
      assert.equal(tools.length, 23);
      const { prompts } = await rwClient.listPrompts();
      assert.equal(prompts.length, 11);

      const createdProduct = json<{ id: string; name: string }>(await rwClient.callTool({
        name: "product_create",
        arguments: { workspaceId: workspace.id, name: "Remote Crane", categories: "document-tools" },
      }));
      assert.equal(createdProduct.name, "Remote Crane");
      const listed = json<unknown[]>(await rwClient.callTool({
        name: "library_search",
        arguments: { customerId: auth.customer.id },
      }));
      assert.ok(Array.isArray(listed));

      const review = json<{ totalSubmissions: number; liveRate: number }>(await rwClient.callTool({
        name: "playbook_review_data",
        arguments: { workspaceId: workspace.id, days: 30 },
      }));
      assert.equal(review.totalSubmissions, 0);

      const v1 = json<{ id: string; version: number; status: string }>(await rwClient.callTool({
        name: "playbook_evolve",
        arguments: {
          playbookName: "vet-resource",
          locale: "zh",
          workspaceId: workspace.id,
          addendum: "- 优先核验免登录且支持直接收录的目录站。",
          evidenceSummary: "近 30 天测试样本验证。",
        },
      }));
      assert.equal(v1.version, 1);
      assert.equal(v1.status, "active");

      const merged = json<{ customAddenda?: Array<{ version: number; addendum: string }> }>(await rwClient.callTool({
        name: "sop_get",
        arguments: { name: "vet-resource", locale: "zh", workspaceId: workspace.id },
      }));
      assert.equal(merged.customAddenda?.length, 1);
      assert.match(merged.customAddenda?.[0]?.addendum ?? "", /免登录/);

      await hub.resetPlaybookOverride(owner, auth.customer.id, {
        workspaceId: workspace.id,
        playbookName: "vet-resource",
        locale: "zh",
      });
      const afterReset = json<{ customAddenda?: unknown[] }>(await rwClient.callTool({
        name: "sop_get",
        arguments: { name: "vet-resource", locale: "zh", workspaceId: workspace.id },
      }));
      assert.equal(afterReset.customAddenda, undefined);

      const rolled = await hub.rollbackPlaybookOverride(owner, auth.customer.id, v1.id);
      assert.equal(rolled.version, 2);
      assert.equal(rolled.status, "active");
      await rwClient.close();

      const roClient = new Client({ name: "remote-ro", version: "0.0.0" });
      await roClient.connect(new StreamableHTTPClientTransport(new URL(`${http.url}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${roKey.token}` } },
      }));
      const roRead = json<unknown[]>(await roClient.callTool({
        name: "library_search",
        arguments: { customerId: auth.customer.id },
      }));
      assert.ok(Array.isArray(roRead));
      const roWrite = (await roClient.callTool({
        name: "product_create",
        arguments: { workspaceId: workspace.id, name: "Should Fail" },
      })) as { isError?: boolean };
      assert.equal(roWrite.isError, true);
      await roClient.close();
    } finally {
      await http.close();
      await remoteDb.close();
    }
  });
});

function json<T>(result: unknown): T {
  const record = result as { content?: Array<{ text?: string }>; isError?: boolean };
  assert.equal(Boolean(record.isError), false);
  return JSON.parse(record.content?.[0]?.text ?? "null") as T;
}
