import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createHubForDatabase, createUnmeteredHub } from "../src/boot.js";
import { migrate } from "../src/db/migrate.js";
import { openSqlite } from "../src/db/sqlite.js";
import { startServer } from "../src/http/server.js";

describe("community edition", () => {
  const db = openSqlite(":memory:");
  const hub = createUnmeteredHub(db);
  let server: Awaited<ReturnType<typeof startServer>>;
  let installationOwner: { token: string; customerId: string } | undefined;

  before(async () => {
    await migrate(db);
    server = await startServer(hub, 0, "127.0.0.1", { publicSite: false, billing: false });
  });

  after(async () => {
    await server.close();
    await db.close();
  });

  it("omits public marketing and billing surfaces while allowing unmetered work", async () => {
    const root = await fetch(`${server.url}/`);
    assert.equal(root.status, 200);
    const rootHtml = await root.text();
    assert.match(rootHtml, /Community Edition/);
    assert.match(rootHtml, /\/mcp/);
    assert.match(rootHtml, /href="https:\/\/github\.com\/coaios\/backlinkshub-community\/"/);
    assert.doesNotMatch(rootHtml, /href="https:\/\/backlinkshub\.io"/);
    assert.doesNotMatch(rootHtml, /href="\/pricing"/);

    const zhRoot = await fetch(`${server.url}/zh`);
    assert.equal(zhRoot.status, 200);
    assert.match(await zhRoot.text(), /社区版/);

    const pricing = await fetch(`${server.url}/pricing`);
    assert.equal(pricing.status, 404);
    assert.match(await (await fetch(`${server.url}/robots.txt`)).text(), /Disallow: \//);

    const loginPage = await (await fetch(`${server.url}/login`)).text();
    assert.doesNotMatch(loginPage, /backlinkshub\.io/);
    assert.doesNotMatch(loginPage, /href="\/pricing"/);
    assert.doesNotMatch(loginPage, /href="\/docs"/);

    const signup = await fetch(`${server.url}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "ada@community.example",
        password: "example-password",
        displayName: "Ada Community",
        customerName: "Community Studio",
      }),
    });
    assert.equal(signup.status, 201);
    const created = (await signup.json()) as { token: string; customer: { id: string } };
    installationOwner = { token: created.token, customerId: created.customer.id };
    assert.equal(await db.get("SELECT customer_id FROM subscriptions WHERE customer_id = ?", [created.customer.id]), undefined);
    assert.equal(await db.get("SELECT customer_id FROM billing_customers WHERE customer_id = ?", [created.customer.id]), undefined);

    for (const name of ["First", "Second"]) {
      const workspace = await fetch(`${server.url}/api/customers/${created.customer.id}/workspaces`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${createdToken(signup)}` },
        body: JSON.stringify({ name }),
      });
      assert.equal(workspace.status, 201);
    }

    for (const locale of ["en", "zh"]) {
      const settings = await fetch(`${server.url}/app/settings`, {
        headers: { cookie: `bhk_session=${created.token}; bhk_lang=${locale}` },
      });
      assert.equal(settings.status, 200);
      assert.doesNotMatch(await settings.text(), /customer bill|订阅计费/);
    }

    const billing = await fetch(`${server.url}/api/customers/${created.customer.id}/billing`);
    assert.equal(billing.status, 404);
  });

  it("limits registration to the installation owner and single-use member invitations", async () => {
    assert.ok(installationOwner);
    const owner = installationOwner;
    const ownerCookie = `bhk_session=${owner.token}`;

    const memberSettings = await fetch(`${server.url}/app/settings/members`, { headers: { cookie: ownerCookie } });
    assert.equal(memberSettings.status, 200);
    const memberSettingsHtml = await memberSettings.text();
    assert.match(memberSettingsHtml, /Create invitation/);
    const csrf = memberSettingsHtml.match(/name="csrf" value="([^"]+)"/)?.[1] ?? "";
    assert.ok(csrf);

    const uiInvitation = await fetch(`${server.url}/app/settings/members/invite`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", cookie: ownerCookie },
      body: new URLSearchParams({ csrf, email: "ui-member@invite.example" }),
    });
    assert.equal(uiInvitation.status, 200);
    const uiInvitationHtml = await uiInvitation.text();
    const invitationPath = uiInvitationHtml.match(/value="([^"]*\/accept-invitation\?token=[^"]+)"/)?.[1] ?? "";
    const invitationUrl = new URL(invitationPath, server.url).toString();
    assert.ok(invitationUrl);
    const acceptPage = await fetch(invitationUrl);
    assert.equal(acceptPage.status, 200);
    assert.equal(acceptPage.headers.get("cache-control"), "no-store");
    assert.match(await acceptPage.text(), /name="invitationToken"/);
    const uiToken = new URL(invitationUrl).searchParams.get("token") ?? "";
    const uiAccepted = await fetch(`${server.url}/accept-invitation`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        invitationToken: uiToken,
        email: "ui-member@invite.example",
        password: "example-password",
        displayName: "UI Member",
      }),
      redirect: "manual",
    });
    assert.equal(uiAccepted.status, 303);

    const blockedSignup = await fetch(`${server.url}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "uninvited@invite.example",
        password: "example-password",
        displayName: "Uninvited",
        customerName: "Other Studio",
      }),
    });
    assert.equal(blockedSignup.status, 403);

    const createdInvitation = await fetch(`${server.url}/api/customers/${owner.customerId}/invitations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
      body: JSON.stringify({ email: "member@invite.example" }),
    });
    assert.equal(createdInvitation.status, 201);
    const invitation = (await createdInvitation.json()) as { token: string; email: string };
    assert.equal(invitation.email, "member@invite.example");

    const accepted = await fetch(`${server.url}/api/auth/invitations/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        invitationToken: invitation.token,
        email: invitation.email,
        password: "example-password",
        displayName: "Member",
      }),
    });
    assert.equal(accepted.status, 201);
    const member = (await accepted.json()) as { token: string; customer: { id: string } };
    assert.equal(member.customer.id, owner.customerId);

    const entryHub = await createHubForDatabase(db);
    const memberActor = await entryHub.localActorByEmail("member@invite.example");
    const memberWorkspaces = await entryHub.listWorkspaces(memberActor, owner.customerId);
    assert.equal(memberWorkspaces.length, 2);
    const product = await entryHub.createProduct(memberActor, memberWorkspaces[0]!.id, { name: "Member product" });
    assert.equal(product.name, "Member product");

    const workspaces = await fetch(`${server.url}/api/customers/${owner.customerId}/workspaces`, {
      headers: { Authorization: `Bearer ${member.token}` },
    });
    assert.equal(workspaces.status, 200);
    assert.equal((await workspaces.json() as unknown[]).length, 2);

    const memberInvite = await fetch(`${server.url}/api/customers/${owner.customerId}/invitations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${member.token}` },
      body: JSON.stringify({ email: "third@invite.example" }),
    });
    assert.equal(memberInvite.status, 403);

    const reused = await fetch(`${server.url}/api/auth/invitations/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        invitationToken: invitation.token,
        email: invitation.email,
        password: "example-password",
        displayName: "Member Again",
      }),
    });
    assert.equal(reused.status, 400);
  });
});

function createdToken(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.match(/bhk_session=([^;,]+)/)?.[1];
  if (!cookie) throw new Error("Signup did not return a session cookie");
  return cookie;
}
