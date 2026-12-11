import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { BillingRuntime, ProviderEvent, WaffoEnvironment } from "../domain/billing-types.js";
import { buildMcpServer } from "../mcp.js";
import { HubError } from "../domain/errors.js";
import { Hub, userActor, type SessionAuth } from "../domain/service.js";
import type { Actor, Customer } from "../domain/types.js";
import { createUi, isLocale, LANG_COOKIE, localeFromCookie, localizedHref, localizeMessage, stripLocalePrefix, type Locale } from "../i18n/index.js";
import {
  billingSettings,
  campaignDetailPage,
  campaignsPage,
  layout,
  libraryPage,
  membersSettings,
  needWorkspace,
  playbooksSettings,
  productDetailPage,
  productsPage,
  resourceDetailPage,
  settingsHome,
  todayPage,
  tokenPage,
  tokensSettings,
  withCsrf,
  workspacesSettings,
} from "./html.js";
import { communityAuthPage, communityHomePage } from "./auth.js";
import { classifyClient } from "./visits.js";

const WEEK = 14 * 24 * 60 * 60;

export type PaidPlanCode = "pro" | "team";

export function paidPlanParam(value: unknown): PaidPlanCode | undefined {
  return value === "pro" || value === "team" ? value : undefined;
}

export interface PublicSitePlugin {
  renderPublic(pathname: string, ctx: { signedIn: boolean; billing: BillingRuntime }): string | null;
  authPage(
    mode: "login" | "signup",
    locale: Locale,
    error?: string,
    options?: { invitationToken?: string; plan?: PaidPlanCode; hosted?: boolean },
  ): string;
  publicNotFound(locale: Locale, requestedPath?: string): string;
  robotsTxt(): string;
  sitemapXml(): string;
  llmsTxt(): string;
}

export interface BillingPlugin {
  verifyStripeSignature(raw: string, header: string | undefined, secret: string): boolean;
  parseStripeEvent(raw: string): ProviderEvent;
  isStripeHostedUrl(url: string): boolean;
  verifyWaffoSignature(raw: string, header: string | undefined, environment: WaffoEnvironment): boolean;
  parseWaffoEvent(raw: string, expectedStoreId: string, environment: WaffoEnvironment): ProviderEvent;
  isWaffoHostedUrl(url: string): boolean;
}

export interface ServerFeatures {
  publicSite: boolean;
  billing: boolean;
  publicPlugin?: PublicSitePlugin;
  billingPlugin?: BillingPlugin;
}

const DEFAULT_CORE_FEATURES: ServerFeatures = { publicSite: false, billing: false };

export async function startCoreServer(
  hub: Hub,
  port = Number(process.env.PORT ?? 8787),
  host = "127.0.0.1",
  features: ServerFeatures = DEFAULT_CORE_FEATURES,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    void handleCoreRequest(hub, req, res, features);
  });
  await new Promise<void>((resolve) => server.listen(port, host, () => resolve()));
  const address = server.address();
  const actual = typeof address === "object" && address ? address.port : port;
  return {
    url: `http://${host}:${actual}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

export async function handleCoreRequest(
  hub: Hub,
  req: IncomingMessage,
  res: ServerResponse,
  features: ServerFeatures = DEFAULT_CORE_FEATURES,
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const method = req.method ?? "GET";
  const surface = url.pathname.startsWith("/api/") || url.pathname === "/mcp" ? "api" : "page";
  void hub.recordRequest(classifyClient(req.headers["user-agent"]), surface).catch((err) => console.error("visit record failed", err));
  try {
    if (url.pathname === "/mcp") await handleMcp(hub, req, res, method);
    else if (url.pathname.startsWith("/api/")) await handleApi(hub, req, res, method, url, features);
    else await handlePage(hub, req, res, method, url, features);
  } catch (err) {
    if (res.headersSent) return;
    if (!(err instanceof HubError)) console.error(err);
    const status = err instanceof HubError ? err.status : 500;
    const message = err instanceof HubError ? err.message : "Something went wrong";
    const code = err instanceof HubError ? err.code : "internal";
    if (url.pathname.startsWith("/api/") || url.pathname === "/mcp") json(res, status, { error: { code, message } });
    else {
      const ui = uiForRequest(req, url.pathname);
      html(res, status, layout({ title: ui.t("app.error.title"), locale: ui.locale, error: localizeMessage(ui.locale, message), body: "" }));
    }
  }
}

async function handleMcp(hub: Hub, req: IncomingMessage, res: ServerResponse, method: string): Promise<void> {
  if (!["POST", "GET", "DELETE"].includes(method)) {
    res.setHeader("Allow", "POST, GET, DELETE");
    json(res, 405, { error: { code: "method_not_allowed", message: "Method not allowed" } });
    return;
  }
  const token = bearer(req);
  if (!token) throw new HubError("unauthorized", "API key required", 401);
  const actor = await hub.actorFromApiToken(token);
  if (!actor) throw new HubError("unauthorized", "Invalid token", 401);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const server = buildMcpServer(hub, actor);
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res);
}

async function handlePage(
  hub: Hub,
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  url: URL,
  features: ServerFeatures,
): Promise<void> {
  const path = normalizePath(url.pathname);
  const located = stripLocalePrefix(path);
  const render = (
    renderHub: Hub,
    renderReq: IncomingMessage,
    renderRes: ServerResponse,
    actor: Actor,
    session: SessionAuth,
    renderUrl: URL,
    body: string,
    active: string,
    title: string,
  ) => renderAppPage(renderHub, renderReq, renderRes, actor, session, renderUrl, body, active, title, features);

  if (method === "GET" && (path === "/favicon.ico" || path === "/favicon.svg")) {
    res.writeHead(204);
    res.end();
    return;
  }
  const pub = features.publicSite ? features.publicPlugin : undefined;
  if (method === "GET" && path === "/robots.txt") {
    const body = pub ? pub.robotsTxt() : "User-agent: *\nDisallow: /\n";
    text(res, 200, body, "text/plain; charset=utf-8");
    return;
  }
  if (method === "GET" && path === "/sitemap.xml") {
    if (!pub) throw new HubError("not_found", "Not found", 404);
    text(res, 200, pub.sitemapXml(), "application/xml; charset=utf-8");
    return;
  }
  if (method === "GET" && path === "/llms.txt") {
    if (!pub) throw new HubError("not_found", "Not found", 404);
    text(res, 200, pub.llmsTxt(), "text/plain; charset=utf-8");
    return;
  }
  if (method === "GET" && !pub && located.path === "/") {
    let signedIn = false;
    const sessionCookie = readCookies(req).bhk_session;
    if (sessionCookie) {
      try {
        signedIn = Boolean(await hub.authenticateSession(sessionCookie));
      } catch {
        signedIn = false;
      }
    }
    html(res, 200, communityHomePage(located.locale, { origin: requestOrigin(req), signedIn }), [langCookie(located.locale)]);
    return;
  }
  if (pub && method === "GET" && located.path !== "/login" && located.path !== "/signup") {
    let signedIn = false;
    const sessionCookie = readCookies(req).bhk_session;
    if (sessionCookie) {
      try {
        signedIn = Boolean(await hub.authenticateSession(sessionCookie));
      } catch {
        signedIn = false;
      }
    }
    const page = pub.renderPublic(path, {
      signedIn,
      billing: hub.billingRuntime,
    });
    if (page) {
      html(res, 200, page, [langCookie(located.locale)]);
      return;
    }
  }
  if (method === "GET" && (located.path === "/login" || located.path === "/signup" || located.path === "/accept-invitation")) {
    const mode = located.path === "/signup" ? "signup" : "login";
    const rawError = url.searchParams.get("error") ?? undefined;
    const renderAuth = (
      m: "login" | "signup",
      loc: Locale,
      err?: string,
      opts?: { invitationToken?: string; plan?: PaidPlanCode; hosted?: boolean },
    ) => (pub ? pub.authPage(m, loc, err, opts) : communityAuthPage(m, loc, err, opts));
    if (located.path === "/accept-invitation") {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      html(
        res,
        200,
        renderAuth("signup", located.locale, rawError, { invitationToken: url.searchParams.get("token") ?? "" }),
        [langCookie(located.locale)],
      );
    } else {
      html(res, 200, renderAuth(mode, located.locale, rawError, {
        hosted: features.publicSite,
        plan: features.billing ? paidPlanParam(url.searchParams.get("plan")) : undefined,
      }), [
        langCookie(located.locale),
      ]);
    }
    return;
  }
  if (method === "POST" && (located.path === "/login" || located.path === "/signup" || located.path === "/accept-invitation")) {
    const body = await readForm(req);
    try {
      const result =
        located.path === "/accept-invitation"
          ? await hub.acceptCustomerInvitation(body)
          : located.path === "/signup"
            ? await hub.signUp(body)
            : await hub.signIn({ email: body.email, password: body.password });
      const plan = features.billing && located.path !== "/accept-invitation" && paidPlanParam(body.plan);
      const next = plan ? `/app/settings/billing?plan=${plan}` : "/app";
      redirect(res, next, [cookie("bhk_session", result.token), cookie("bhk_customer", result.customer.id), langCookie(located.locale)]);
    } catch (err) {
      const message = err instanceof HubError ? err.message : "Something went wrong";
      const invitation = located.path === "/accept-invitation" ? `?token=${encodeURIComponent(String(body.invitationToken ?? ""))}&` : "?";
      const plan = paidPlanParam(body.plan);
      const planQuery = plan && located.path !== "/accept-invitation" ? `&plan=${plan}` : "";
      redirect(res, `${localizedHref(located.locale, located.path)}${invitation}error=${encodeURIComponent(message)}${planQuery}`);
    }
    return;
  }
  if (located.prefixed) {
    if (pub) {
      html(res, method === "GET" ? 404 : 405, pub.publicNotFound(located.locale, located.path), [langCookie(located.locale)]);
      return;
    }
    throw new HubError("not_found", "Page not found", method === "GET" ? 404 : 405);
  }

  const session = await hub.authenticateSession(readCookies(req).bhk_session);
  const ui = createUi(localeFromCookie(readCookies(req)[LANG_COOKIE]));
  if (!session) {
    if (method === "GET" && !path.startsWith("/app")) {
      if (pub) {
        html(res, 404, pub.publicNotFound("en", path));
        return;
      }
      throw new HubError("not_found", "Page not found", 404);
    }
    redirect(res, localizedHref(ui.locale, "/login"));
    return;
  }
  if (
    method === "POST" &&
    !features.billing &&
    ["/app/billing/plan", "/app/settings/billing/plan", "/app/settings/billing/checkout", "/app/settings/billing/portal", "/app/settings/billing/waffo/checkout", "/app/settings/billing/waffo/portal"].includes(path)
  ) {
    throw new HubError("not_found", "Not found", 404);
  }
  // Creation of these records is handled by agents through MCP/API.
  if (
    /^\/app\/(library|products|campaigns)\/new$/.test(path) ||
    (method === "POST" && /^\/app\/(library|products|campaigns)$/.test(path))
  ) {
    throw new HubError("not_found", "Page not found", 404);
  }
  const actor = userActor(session.user.id);
  if (method === "POST") {
    const body = await readForm(req);
    if (path === "/logout") {
      if (!safeEqual(session.csrf, String(body.csrf ?? ""))) {
        html(res, 403, layout({ title: ui.t("app.forbidden.title"), locale: ui.locale, user: session.user, error: ui.t("app.forbidden.expired"), body: "" }));
        return;
      }
      await hub.logout(readCookies(req).bhk_session ?? "");
      redirect(res, localizedHref(ui.locale, "/login"), [clearCookie("bhk_session"), clearCookie("bhk_customer"), clearCookie("bhk_workspace")]);
      return;
    }
    if (!safeEqual(session.csrf, String(body.csrf ?? ""))) {
      html(res, 403, layout({ title: ui.t("app.forbidden.title"), locale: ui.locale, user: session.user, error: ui.t("app.forbidden.expired"), body: "" }));
      return;
    }
    if (path === "/app/settings/language") {
      const requested = typeof body.locale === "string" ? body.locale : "";
      const nextLocale: Locale = isLocale(requested) ? requested : "en";
      const next = safeAppPath(typeof body.next === "string" ? body.next.split("?")[0] : "", "/app/settings");
      redirect(res, next, [langCookie(nextLocale)]);
      return;
    }
    if (path === "/app/settings/password") {
      await postOrRedirect(res, "/app/settings", async () => {
        await hub.changePassword(actor, {
          currentPassword: body.currentPassword,
          newPassword: body.newPassword,
          confirmPassword: body.confirmPassword,
        });
        redirect(res, "/app/settings?ok=Password+updated");
      });
      return;
    }
    if (path === "/app/switch") {
      const cookies = [cookie("bhk_session", readCookies(req).bhk_session ?? "")];
      if (typeof body.customerId === "string" && body.customerId) cookies.push(cookie("bhk_customer", body.customerId));
      cookies.push(cookie("bhk_workspace", typeof body.workspaceId === "string" ? body.workspaceId : ""));
      redirect(res, safeAppPath(body.next, "/app"), cookies);
      return;
    }
    const ctx = await loadContext(hub, req, actor, session, url, false);
    await postOrRedirect(res, postFallback(path), async () => {
      const resourcePost = path.match(/^\/app\/library\/([^/]+)$/);
      if (resourcePost) {
        if (body.verify === "1") body.lastVerifiedAt = new Date().toISOString();
        const updated = await hub.updateResource(actor, decodeURIComponent(resourcePost[1] ?? ""), body);
        redirect(res, `/app/library/${updated.id}?ok=Resource+updated`);
        return;
      }
      const productEdit = path.match(/^\/app\/products\/([^/]+)\/edit$/);
      if (productEdit) {
        requireWorkspace(ctx);
        const id = decodeURIComponent(productEdit[1] ?? "");
        await hub.updateProduct(actor, ctx.workspace!.id, id, body);
        redirect(res, `/app/products/${encodeURIComponent(id)}?ok=Product+saved`);
        return;
      }
      const campaignEdit = path.match(/^\/app\/campaigns\/([^/]+)\/edit$/);
      if (campaignEdit) {
        requireWorkspace(ctx);
        const id = decodeURIComponent(campaignEdit[1] ?? "");
        await hub.updateCampaign(actor, ctx.workspace!.id, id, body);
        redirect(res, `/app/campaigns/${encodeURIComponent(id)}?ok=Campaign+saved`);
        return;
      }

      const strategyPost = path.match(/^\/app\/products\/([^/]+)\/strategies$/);
      if (path === "/app/strategies" || strategyPost) {
        requireWorkspace(ctx);
        await hub.createStrategy(actor, ctx.workspace!.id, body);
        const productId = strategyPost?.[1];
        redirect(res, productId ? `/app/products/${productId}?ok=Strategy+saved` : "/app/products?ok=Strategy+saved");
        return;
      }
      const metricPost = path.match(/^\/app\/products\/([^/]+)\/metrics$/);
      if (path === "/app/metrics" || metricPost) {
        requireWorkspace(ctx);
        await hub.addMetric(actor, ctx.workspace!.id, body);
        const productId = metricPost?.[1] ?? (typeof body.productId === "string" ? body.productId : "");
        redirect(res, productId ? `/app/products/${productId}?ok=Metric+saved` : "/app/products?ok=Metric+saved");
        return;
      }

      const campaignPost = path.match(/^\/app\/campaigns\/([^/]+)\/(submissions|work-log|accounts|record-fact)$/);
      if (campaignPost?.[2] === "record-fact") {
        requireWorkspace(ctx);
        const campaignId = decodeURIComponent(campaignPost[1] ?? "");
        await hub.recordSubmissionFact(actor, ctx.workspace!.id, {
          ...formObservations(body), campaignId, resourceId: body.resourceId, status: body.status, liveUrl: body.liveUrl,
          evidenceUrl: body.evidenceUrl, content: body.content, paidAmount: body.paidAmount, paidCurrency: body.paidCurrency,
          paidAt: body.paidAt, paid: body.paid === "1",
        });
        redirect(res, `/app/campaigns/${encodeURIComponent(campaignId)}`);
        return;
      }
      if (path === "/app/submissions" || campaignPost?.[2] === "submissions") {
        requireWorkspace(ctx);
        const campaignId = campaignPost ? decodeURIComponent(campaignPost[1] ?? "") : body.campaignId;
        await hub.draftSubmission(actor, ctx.workspace!.id, { ...body, campaignId });
        redirect(res, campaignPost ? `/app/campaigns/${campaignPost[1]}?ok=Draft+saved` : "/app/campaigns?ok=Draft+saved");
        return;
      }
      if (path === "/app/accounts" || campaignPost?.[2] === "accounts") {
        requireWorkspace(ctx);
        await hub.createOutreachAccount(actor, ctx.workspace!.id, { ...body, registered: body.registered === "1" });
        redirect(res, campaignPost ? `/app/campaigns/${campaignPost[1]}?ok=Account+saved` : "/app/campaigns?ok=Account+saved");
        return;
      }
      if (path === "/app/work-log" || campaignPost?.[2] === "work-log") {
        requireWorkspace(ctx);
        await hub.addWorkLog(actor, { ...body, workspaceId: ctx.workspace!.id, campaignId: campaignPost?.[1] ?? body.campaignId });
        redirect(res, campaignPost ? `/app/campaigns/${campaignPost[1]}?ok=Work+log+saved` : "/app?ok=Work+log+saved");
        return;
      }
      if (path === "/app/billing/plan" || path === "/app/settings/billing/plan") {
        if (hub.externalBillingEnabled) {
          throw new HubError("billing_external", "Plan changes go through Stripe Checkout, Waffo Checkout, or the billing portal.");
        }
        await hub.changePlan(actor, ctx.customer.id, body.planCode);
        redirect(res, "/app/settings/billing?ok=Plan+updated");
        return;
      }
      if (path === "/app/settings/billing/checkout") {
        if (!features.billing || !features.billingPlugin) throw new HubError("not_found", "Page not found", 404);
        const origin = requestOrigin(req);
        const session = await hub.beginCheckout(actor, ctx.customer.id, body.planCode, {
          successUrl: `${origin}/app/settings/billing?ok=${encodeURIComponent("Checkout returned. The plan updates when Stripe sends the webhook.")}`,
          cancelUrl: `${origin}/app/settings/billing?ok=${encodeURIComponent("Checkout canceled")}`,
        });
        if (!features.billingPlugin.isStripeHostedUrl(session.url)) throw new HubError("billing", "Stripe returned an unexpected URL", 502);
        redirect(res, session.url);
        return;
      }
      if (path === "/app/settings/billing/portal") {
        if (!features.billing || !features.billingPlugin) throw new HubError("not_found", "Page not found", 404);
        const session = await hub.beginPortal(actor, ctx.customer.id, `${requestOrigin(req)}/app/settings/billing`);
        if (!features.billingPlugin.isStripeHostedUrl(session.url)) throw new HubError("billing", "Stripe returned an unexpected URL", 502);
        redirect(res, session.url);
        return;
      }
      if (path === "/app/settings/billing/waffo/checkout") {
        if (!features.billing || !features.billingPlugin) throw new HubError("not_found", "Page not found", 404);
        const origin = requestOrigin(req);
        const session = await hub.beginWaffoCheckout(actor, ctx.customer.id, body.planCode, {
          successUrl: `${origin}/app/settings/billing?ok=${encodeURIComponent("Checkout returned. The plan updates when Waffo sends the webhook.")}`,
        });
        if (!features.billingPlugin.isWaffoHostedUrl(session.url)) throw new HubError("billing", "Waffo returned an unexpected URL", 502);
        redirect(res, session.url);
        return;
      }
      if (path === "/app/settings/billing/waffo/portal") {
        if (!features.billing || !features.billingPlugin) throw new HubError("not_found", "Page not found", 404);
        const session = await hub.beginWaffoPortal(actor, ctx.customer.id);
        if (!features.billingPlugin.isWaffoHostedUrl(session.url)) throw new HubError("billing", "Waffo returned an unexpected URL", 502);
        redirect(res, session.url);
        return;
      }
      if (path === "/app/billing/workspace" || path === "/app/settings/workspaces") {
        const workspace = await hub.createWorkspace(actor, { customerId: ctx.customer.id, name: body.name });
        redirect(res, "/app/settings/workspaces?ok=Workspace+created", [cookie("bhk_workspace", workspace.id)]);
        return;
      }
      if (path === "/app/billing/member" || path === "/app/settings/members") {
        await hub.addCustomerMember(actor, ctx.customer.id, { email: body.email, role: body.role });
        redirect(res, "/app/settings/members?ok=Member+added");
        return;
      }
      if (path === "/app/settings/members/invite") {
        const invitation = await hub.createCustomerInvitation(actor, ctx.customer.id, { email: body.email });
        const invitationUrl = `/accept-invitation?token=${encodeURIComponent(invitation.token)}`;
        const customerMembers = await hub.listCustomerMembers(actor, ctx.customer.id);
        res.setHeader("Cache-Control", "no-store");
        await render(
          hub, req, res, actor, session, url,
          membersSettings(ui, {
            customerMembers,
            workspaceMembers: [],
            workspace: null,
            canManage: canManage(ctx.customer),
            organizationMode: true,
            invitationUrl,
          }, features.billing),
          "settings",
          ui.t("settings.members.title"),
        );
        return;
      }
      if (path === "/app/settings/members/workspace") {
        requireWorkspace(ctx);
        await hub.addWorkspaceMember(actor, ctx.workspace!.id, { email: body.email, role: body.role });
        redirect(res, "/app/settings/members?ok=Workspace+role+saved");
        return;
      }
      if (path === "/app/billing/token" || path === "/app/settings/tokens") {
        const created = await hub.createApiToken(actor, {
          customerId: ctx.customer.id,
          name: body.name,
          library: body.library === "1",
          readOnly: body.readOnly === "1",
          workspaceIds: asList(body.workspaceIds),
        });
        await render(hub, req, res, actor, session, url, tokenPage(ui, created.token, features.billing), "settings", ui.t("settings.tokens.title"));
        return;
      }
      const revokeTokenPath = path.match(/^\/app\/settings\/tokens\/([^/]+)\/revoke$/);
      if (revokeTokenPath) {
        await hub.revokeApiToken(actor, ctx.customer.id, decodeURIComponent(revokeTokenPath[1] ?? ""));
        redirect(res, "/app/settings/tokens?ok=Token+revoked");
        return;
      }
      if (path === "/app/settings/playbooks/reset") {
        await hub.resetPlaybookOverride(actor, ctx.customer.id, {
          playbookName: String(body.playbookName ?? ""),
          locale: String(body.locale ?? "en"),
          workspaceId: typeof body.workspaceId === "string" && body.workspaceId ? body.workspaceId : null,
        });
        redirect(res, "/app/settings/playbooks?ok=Playbook+reset");
        return;
      }
      const rollbackPlaybookPath = path.match(/^\/app\/settings\/playbooks\/([^/]+)\/rollback$/);
      if (rollbackPlaybookPath) {
        await hub.rollbackPlaybookOverride(actor, ctx.customer.id, decodeURIComponent(rollbackPlaybookPath[1] ?? ""));
        redirect(res, "/app/settings/playbooks?ok=Playbook+rolled+back");
        return;
      }
      throw new HubError("not_found", "Page not found", 404);
    });
    return;
  }

  if (method !== "GET") throw new HubError("not_found", "Page not found", 404);
  if (path === "/app/billing" || path === "/app/billing/plan") {
    redirect(res, "/app/settings/billing");
    return;
  }
  if (path === "/app/submissions" || path === "/app/accounts") {
    redirect(res, "/app/campaigns");
    return;
  }
  if (path === "/app/work-log" || path === "/app/strategies") {
    redirect(res, path === "/app/strategies" ? "/app/products" : "/app");
    return;
  }
  if (path === "/app/next-best") {
    const productId = url.searchParams.get("productId");
    redirect(res, productId ? `/app/products/${encodeURIComponent(productId)}` : "/app/products");
    return;
  }

  const ctx = await loadContext(hub, req, actor, session, url, features.billing);
  if (path === "/app") {
    const [due, workLogs, products] = await Promise.all([
      hub.resourcesDue(actor, ctx.customer.id),
      ctx.workspace ? hub.listWorkLogs(actor, { workspaceId: ctx.workspace.id }) : hub.listWorkLogs(actor, { customerId: ctx.customer.id }),
      ctx.workspace ? hub.listProducts(actor, ctx.workspace.id) : Promise.resolve([]),
    ]);
    await render(hub, req, res, actor, session, url, todayPage(ui, { due, workLogs, product: products[0] ?? null, workspace: ctx.workspace }), "today", ui.t("app.nav.today"));
    return;
  }
  if (path === "/app/library") {
    const resources = await hub.searchResources(actor, {
      customerId: ctx.customer.id,
      workspaceId: ctx.workspace?.id,
      q: url.searchParams.get("q") ?? undefined,
    });
    await render(hub, req, res, actor, session, url, libraryPage(ui, resources, url.searchParams.get("q") ?? ""), "library", ui.t("app.nav.library"));
    return;
  }

  const resourcePath = path.match(/^\/app\/library\/([^/]+)$/);
  if (resourcePath) {
    const id = decodeURIComponent(resourcePath[1] ?? "");
    const resource = await hub.getResource(actor, id);
    const [activity, logs] = await Promise.all([hub.listResourceActivity(actor, id), hub.listWorkLogs(actor, { resourceId: id })]);
    await render(hub, req, res, actor, session, url, resourceDetailPage(ui, resource, activity, logs), "library", resource.name);
    return;
  }
  if (path === "/app/products") {
    if (!ctx.workspace) return render(hub, req, res, actor, session, url, needWorkspace(ui), "products", ui.t("app.nav.products"));
    const products = await hub.listProducts(actor, ctx.workspace.id);
    await render(hub, req, res, actor, session, url, productsPage(ui, products), "products", ui.t("app.nav.products"));
    return;
  }

  const productPath = path.match(/^\/app\/products\/([^/]+)$/);
  if (productPath) {
    if (!ctx.workspace) return render(hub, req, res, actor, session, url, needWorkspace(ui), "products", ui.t("app.nav.products"));
    const product = await hub.getProduct(actor, ctx.workspace.id, decodeURIComponent(productPath[1] ?? ""));
    const [strategies, metrics] = await Promise.all([
      hub.listStrategies(actor, ctx.workspace.id),
      hub.listMetrics(actor, ctx.workspace.id, product.id),
    ]);
    const strategyId = url.searchParams.get("strategyId") || strategies[0]?.id || "";
    const mode = url.searchParams.get("mode") ?? "daily";
    const ranked = strategyId ? await hub.nextBest(actor, { workspaceId: ctx.workspace.id, productId: product.id, strategyId, mode, locale: ui.locale }) : null;
    await render(
      hub, req, res, actor, session, url,
      productDetailPage(ui, { product, strategies, metrics, ranked, strategyId, mode }),
      "products",
      product.name,
    );
    return;
  }
  if (path === "/app/campaigns") {
    if (!ctx.workspace) return render(hub, req, res, actor, session, url, needWorkspace(ui), "campaigns", ui.t("app.nav.campaigns"));
    const [campaigns, products, strategies] = await Promise.all([
      hub.listCampaigns(actor, ctx.workspace.id, url.searchParams.get("type") ?? undefined),
      hub.listProducts(actor, ctx.workspace.id),
      hub.listStrategies(actor, ctx.workspace.id),
    ]);
    await render(hub, req, res, actor, session, url, campaignsPage(ui, campaigns, products, strategies, url.searchParams.get("type") ?? ""), "campaigns", ui.t("app.nav.campaigns"));
    return;
  }

  const campaignPath = path.match(/^\/app\/campaigns\/([^/]+)$/);
  if (campaignPath) {
    if (!ctx.workspace) return render(hub, req, res, actor, session, url, needWorkspace(ui), "campaigns", ui.t("app.nav.campaigns"));
    const campaign = await hub.getCampaign(actor, ctx.workspace.id, decodeURIComponent(campaignPath[1] ?? ""));
    const filters = formObservations(Object.fromEntries(url.searchParams));
    const [submissions, logs, accounts, resources, products, strategies] = await Promise.all([
      hub.listSubmissions(actor, ctx.workspace.id, filters),
      hub.listWorkLogs(actor, { workspaceId: ctx.workspace.id, campaignId: campaign.id }),
      hub.listOutreachAccounts(actor, ctx.workspace.id),
      hub.searchResources(actor, { customerId: ctx.customer.id, workspaceId: ctx.workspace.id }),
      hub.listProducts(actor, ctx.workspace.id),
      hub.listStrategies(actor, ctx.workspace.id),
    ]);
    await render(
      hub, req, res, actor, session, url,
      campaignDetailPage(ui, {
        campaign,
        product: products.find((item) => item.id === campaign.productId) ?? null,
        strategy: strategies.find((item) => item.id === campaign.strategyId) ?? null,
        filters: url.searchParams.has("noRel") ? { ...filters, noRel: "1" } : filters,
        submissions: submissions.filter((item) => item.campaignId === campaign.id),
        logs,
        accounts,
        resources,
      }),
      "campaigns",
      campaign.name,
    );
    return;
  }
  if (path === "/app/settings") {
    await render(hub, req, res, actor, session, url, settingsHome(ui, ctx.billing, ctx.workspace, features.billing), "settings", ui.t("app.nav.settings"));
    return;
  }
  if (path === "/app/settings/workspaces") {
    await render(
      hub, req, res, actor, session, url,
      workspacesSettings(ui, ctx.workspaces, ctx.workspace, canManage(ctx.customer), features.billing),
      "settings",
      ui.t("settings.workspaces.title"),
    );
    return;
  }
  if (path === "/app/settings/members") {
    const [customerMembers, workspaceMembers] = await Promise.all([
      hub.listCustomerMembers(actor, ctx.customer.id),
      ctx.workspace ? hub.listWorkspaceMembers(actor, ctx.workspace.id) : Promise.resolve([]),
    ]);
    await render(
      hub, req, res, actor, session, url,
      membersSettings(ui, {
        customerMembers,
        workspaceMembers,
        workspace: ctx.workspace,
        canManage: canManage(ctx.customer),
        organizationMode: !features.billing,
      }, features.billing),
      "settings",
      ui.t("settings.members.title"),
    );
    return;
  }
  if (path === "/app/settings/tokens") {
    const tokens = canManage(ctx.customer) ? await hub.listApiTokens(actor, ctx.customer.id) : [];
    await render(hub, req, res, actor, session, url, tokensSettings(ui, tokens, ctx.workspaces, canManage(ctx.customer), features.billing), "settings", ui.t("settings.tokens.title"));
    return;
  }
  if (path === "/app/settings/playbooks") {
    const overrides = await hub.listPlaybookOverrides(actor, ctx.customer.id);
    await render(hub, req, res, actor, session, url, playbooksSettings(ui, overrides, ctx.workspaces, canManage(ctx.customer), features.billing), "settings", ui.t("settings.playbooks.title"));
    return;
  }
  if (path === "/app/settings/billing") {
    if (!features.billing || !ctx.billing) throw new HubError("not_found", "Page not found", 404);
    await render(hub, req, res, actor, session, url, billingSettings(ui, ctx.billing, paidPlanParam(url.searchParams.get("plan"))), "settings", ui.t("settings.billing.title"));
    return;
  }
  throw new HubError("not_found", "Page not found", 404);
}

async function handleApi(
  hub: Hub,
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  url: URL,
  features: ServerFeatures,
): Promise<void> {
  if (method === "GET" && url.pathname === "/api/health") {
    json(res, 200, { ok: true });
    return;
  }
  if (
    !features.billing &&
    (url.pathname === "/api/billing/webhook" || url.pathname === "/api/billing/waffo/webhook" ||
      /^\/api\/customers\/[^/]+\/(?:billing(?:\/(?:checkout|portal|waffo\/checkout|waffo\/portal))?|plan)$/.test(url.pathname))
  ) {
    throw new HubError("not_found", "Not found", 404);
  }
  if (method === "POST" && url.pathname === "/api/billing/webhook") {
    if (!features.billing || !features.billingPlugin) throw new HubError("not_found", "Not found", 404);
    await handleWebhook(hub, req, res, features.billingPlugin);
    return;
  }
  if (method === "POST" && url.pathname === "/api/billing/waffo/webhook") {
    if (!features.billing || !features.billingPlugin) throw new HubError("not_found", "Not found", 404);
    await handleWaffoWebhook(hub, req, res, features.billingPlugin);
    return;
  }
  if (!isKnownApiRoute(method, url.pathname)) throw new HubError("not_found", "Not found", 404);
  const body = method === "GET" || method === "DELETE" ? {} : await readBodyObject(req);
  if (method === "POST" && url.pathname === "/api/auth/signup") {
    const result = body.invitationToken
      ? await hub.acceptCustomerInvitation(body)
      : await hub.signUp(body);
    json(res, 201, { user: result.user, customer: result.customer, token: result.token }, [cookie("bhk_session", result.token), cookie("bhk_customer", result.customer.id)]);
    return;
  }
  if (method === "POST" && url.pathname === "/api/auth/invitations/accept") {
    const result = await hub.acceptCustomerInvitation(body);
    json(res, 201, { user: result.user, customer: result.customer, token: result.token }, [cookie("bhk_session", result.token), cookie("bhk_customer", result.customer.id)]);
    return;
  }
  if (method === "POST" && url.pathname === "/api/auth/login") {
    const result = await hub.signIn(body);
    json(res, 200, { user: result.user, customer: result.customer, token: result.token }, [cookie("bhk_session", result.token), cookie("bhk_customer", result.customer.id)]);
    return;
  }

  const write = method !== "GET";
  const actor = await actorForApi(hub, req, body, write);
  if (method === "POST" && url.pathname === "/api/auth/logout") {
    const raw = bearer(req) ? "" : (readCookies(req).bhk_session ?? "");
    if (raw) await hub.logout(raw);
    json(res, 200, { ok: true }, [clearCookie("bhk_session")]);
    return;
  }
  if (method === "GET" && url.pathname === "/api/me") {
    const customers = await hub.listCustomers(actor);
    json(res, 200, { actor: publicActor(actor), customers });
    return;
  }

  const tokenMatch = url.pathname.match(/^\/api\/customers\/([^/]+)\/tokens\/([^/]+)$/);
  if (tokenMatch && method === "DELETE") {
    await hub.revokeApiToken(
      actor,
      decodeURIComponent(tokenMatch[1] ?? ""),
      decodeURIComponent(tokenMatch[2] ?? ""),
    );
    res.writeHead(204, { "X-Content-Type-Options": "nosniff" });
    res.end();
    return;
  }

  const billingAction = url.pathname.match(/^\/api\/customers\/([^/]+)\/billing\/(checkout|portal|waffo\/checkout|waffo\/portal)$/);
  if (billingAction && method === "POST") {
    const customerId = decodeURIComponent(billingAction[1] ?? "");
    const origin = requestOrigin(req);
    const action = billingAction[2];
    if (action === "waffo/checkout") {
      const session = await hub.beginWaffoCheckout(actor, customerId, body.planCode, {
        successUrl: `${origin}/app/settings/billing?ok=${encodeURIComponent("Checkout returned. The plan updates when Waffo sends the webhook.")}`,
      });
      json(res, 200, session);
      return;
    }
    if (action === "waffo/portal") {
      json(res, 200, await hub.beginWaffoPortal(actor, customerId));
      return;
    }
    if (action === "checkout") {
      const session = await hub.beginCheckout(actor, customerId, body.planCode, {
        successUrl: `${origin}/app/settings/billing?ok=${encodeURIComponent("Checkout returned. The plan updates when Stripe sends the webhook.")}`,
        cancelUrl: `${origin}/app/settings/billing?ok=${encodeURIComponent("Checkout canceled")}`,
      });
      json(res, 200, session);
      return;
    }
    const session = await hub.beginPortal(actor, customerId, `${origin}/app/settings/billing`);
    json(res, 200, session);
    return;
  }

  const resourceImport = url.pathname.match(/^\/api\/customers\/([^/]+)\/resources\/import$/);
  if (resourceImport && method === "POST") {
    const customerId = decodeURIComponent(resourceImport[1] ?? "");
    return json(res, 200, await hub.importResources(actor, { customerId, workspaceId: body.workspaceId, csv: body.csv, dryRun: body.dryRun }));
  }

  const customerMatch = url.pathname.match(/^\/api\/customers\/([^/]+)(?:\/([^/]+))?$/);
  if (customerMatch) {
    const customerId = decodeURIComponent(customerMatch[1] ?? "");
    const tail = customerMatch[2] ?? "";
    if (method === "GET" && tail === "billing") return json(res, 200, await hub.billingOverview(actor, customerId));
    if (method === "GET" && tail === "workspaces") return json(res, 200, await hub.listWorkspaces(actor, customerId));
    if (method === "POST" && tail === "workspaces") return json(res, 201, await hub.createWorkspace(actor, { customerId, name: body.name }));
    if (method === "POST" && tail === "plan") {
      if (hub.externalBillingEnabled) {
        throw new HubError("billing_external", "Plan changes go through Stripe Checkout, Waffo Checkout, or the billing portal.", 409);
      }
      return json(res, 200, await hub.changePlan(actor, customerId, body.planCode));
    }
    if (method === "POST" && tail === "members") return json(res, 201, await hub.addCustomerMember(actor, customerId, body));
    if (method === "POST" && tail === "invitations") {
      return json(res, 201, await hub.createCustomerInvitation(actor, customerId, { email: body.email }));
    }
    if (method === "POST" && tail === "tokens") {
      return json(
        res,
        201,
        await hub.createApiToken(actor, {
          customerId,
          name: body.name,
          library: Boolean(body.library),
          readOnly: body.readOnly === true,
          workspaceIds: asList(body.workspaceIds),
        }),
      );
    }
    if (method === "GET" && tail === "resources") {
      return json(res, 200, await hub.searchResources(actor, { customerId, workspaceId: url.searchParams.get("workspaceId"), q: url.searchParams.get("q") ?? undefined, status: url.searchParams.get("status") ?? undefined }));
    }
    if (method === "POST" && tail === "resources") return json(res, 201, await hub.createResource(actor, { ...body, customerId }));
    if (method === "GET" && tail === "jobs") return json(res, 200, { due: await hub.resourcesDue(actor, customerId), jobs: await hub.listJobs(actor, customerId) });
    if (method === "POST" && tail === "jobs") return json(res, 200, await hub.runJobs(actor, customerId));
    if (method === "GET" && tail === "activity") return json(res, 200, await hub.listActivity(actor, customerId));
  }
  if (method === "GET" && url.pathname === "/api/customers") return json(res, 200, await hub.listCustomers(actor));

  const resourceMatch = url.pathname.match(/^\/api\/resources\/([^/]+)$/);
  if (resourceMatch && method === "PATCH") return json(res, 200, await hub.updateResource(actor, decodeURIComponent(resourceMatch[1] ?? ""), body));
  if (resourceMatch && method === "GET") return json(res, 200, await hub.getResource(actor, decodeURIComponent(resourceMatch[1] ?? "")));

  const submissionFactMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/submissions\/record-fact$/);
  if (submissionFactMatch && method === "POST") {
    return json(
      res,
      201,
      await hub.recordSubmissionFact(actor, decodeURIComponent(submissionFactMatch[1] ?? ""), body),
    );
  }
  const productMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/products\/([^/]+)$/);
  if (productMatch && method === "PATCH") {
    return json(res, 200, await hub.updateProduct(actor, decodeURIComponent(productMatch[1] ?? ""), decodeURIComponent(productMatch[2] ?? ""), body));
  }
  const campaignMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/campaigns\/([^/]+)$/);
  if (campaignMatch && method === "PATCH") {
    return json(res, 200, await hub.updateCampaign(actor, decodeURIComponent(campaignMatch[1] ?? ""), decodeURIComponent(campaignMatch[2] ?? ""), body));
  }
  const submissionMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/submissions\/([^/]+)$/);
  if (submissionMatch && method === "PATCH") {
    return json(
      res,
      200,
      await hub.updateSubmission(
        actor,
        decodeURIComponent(submissionMatch[1] ?? ""),
        decodeURIComponent(submissionMatch[2] ?? ""),
        body,
      ),
    );
  }
  const accountMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/accounts\/([^/]+)$/);
  if (accountMatch && method === "PATCH") {
    return json(
      res,
      200,
      await hub.updateOutreachAccount(
        actor,
        decodeURIComponent(accountMatch[1] ?? ""),
        decodeURIComponent(accountMatch[2] ?? ""),
        body,
      ),
    );
  }

  const workspaceMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/([^/]+)$/);
  if (workspaceMatch) {
    const workspaceId = decodeURIComponent(workspaceMatch[1] ?? "");
    const tail = workspaceMatch[2] ?? "";
    if (method === "GET" && tail === "products") return json(res, 200, await hub.listProducts(actor, workspaceId));
    if (method === "POST" && tail === "products") return json(res, 201, await hub.createProduct(actor, workspaceId, body));
    if (method === "GET" && tail === "strategies") return json(res, 200, await hub.listStrategies(actor, workspaceId));
    if (method === "POST" && tail === "strategies") return json(res, 201, await hub.createStrategy(actor, workspaceId, body));
    if (method === "GET" && tail === "campaigns") return json(res, 200, await hub.listCampaigns(actor, workspaceId, url.searchParams.get("type") ?? undefined));
    if (method === "POST" && tail === "campaigns") return json(res, 201, await hub.createCampaign(actor, workspaceId, body));
    if (method === "GET" && tail === "submissions") return json(res, 200, await hub.listSubmissions(actor, workspaceId, Object.fromEntries(url.searchParams)));
    if (method === "POST" && tail === "submissions") return json(res, 201, await hub.draftSubmission(actor, workspaceId, body));
    if (method === "GET" && tail === "work-logs") return json(res, 200, await hub.listWorkLogs(actor, { workspaceId }));
    if (method === "POST" && tail === "work-logs") return json(res, 201, await hub.addWorkLog(actor, { ...body, workspaceId }));
    if (method === "POST" && tail === "claims") return json(res, 201, await hub.claimTask(actor, workspaceId, body, idempotencyKeyFrom(req)));
    if (method === "GET" && tail === "next-best") {
      return json(res, 200, await hub.nextBest(actor, {
        workspaceId,
        productId: url.searchParams.get("productId") ?? "",
        strategyId: url.searchParams.get("strategyId") ?? "",
        mode: url.searchParams.get("mode") ?? undefined,
        locale: url.searchParams.get("locale") ?? undefined,
        limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined,
      }));
    }
    if (method === "GET" && tail === "metrics") return json(res, 200, await hub.listMetrics(actor, workspaceId, url.searchParams.get("productId") ?? undefined));
    if (method === "POST" && tail === "metrics") return json(res, 201, await hub.addMetric(actor, workspaceId, body));
    if (method === "GET" && tail === "accounts") return json(res, 200, await hub.listOutreachAccounts(actor, workspaceId));
    if (method === "POST" && tail === "accounts") return json(res, 201, await hub.createOutreachAccount(actor, workspaceId, body));
  }

  const claimReleaseMatch = url.pathname.match(/^\/api\/claims\/([^/]+)\/release$/);
  if (claimReleaseMatch && method === "POST") {
    await hub.releaseTask(actor, decodeURIComponent(claimReleaseMatch[1] ?? ""), String(body.token ?? ""));
    return json(res, 200, { ok: true });
  }
  throw new HubError("not_found", "Not found", 404);
}

function idempotencyKeyFrom(req: IncomingMessage): string | undefined {
  const value = req.headers["idempotency-key"];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isKnownApiRoute(method: string, pathname: string): boolean {
  if (
    (method === "POST" && ["/api/auth/signup", "/api/auth/invitations/accept", "/api/auth/login", "/api/auth/logout"].includes(pathname)) ||
    (method === "GET" && ["/api/me", "/api/customers"].includes(pathname))
  ) {
    return true;
  }
  if (method === "DELETE" && /^\/api\/customers\/[^/]+\/tokens\/[^/]+$/.test(pathname)) return true;
  if (method === "POST" && /^\/api\/customers\/[^/]+\/billing\/(?:checkout|portal|waffo\/checkout|waffo\/portal)$/.test(pathname)) return true;
  if (method === "GET" && /^\/api\/customers\/[^/]+\/(?:billing|workspaces|resources|jobs|activity)$/.test(pathname)) return true;
  if (method === "POST" && /^\/api\/customers\/[^/]+\/(?:workspaces|plan|members|invitations|tokens|resources|jobs)$/.test(pathname)) return true;
  if (method === "POST" && /^\/api\/customers\/[^/]+\/resources\/import$/.test(pathname)) return true;
  if ((method === "GET" || method === "PATCH") && /^\/api\/resources\/[^/]+$/.test(pathname)) return true;
  if (method === "POST" && /^\/api\/workspaces\/[^/]+\/submissions\/record-fact$/.test(pathname)) return true;
  if (method === "PATCH" && /^\/api\/workspaces\/[^/]+\/submissions\/[^/]+$/.test(pathname)) return true;
  if (method === "PATCH" && /^\/api\/workspaces\/[^/]+\/(?:products|campaigns)\/[^/]+$/.test(pathname)) return true;
  if (method === "PATCH" && /^\/api\/workspaces\/[^/]+\/accounts\/[^/]+$/.test(pathname)) return true;
  if (method === "POST" && /^\/api\/claims\/[^/]+\/release$/.test(pathname)) return true;

  const workspaceRoute = pathname.match(/^\/api\/workspaces\/[^/]+\/([^/]+)$/);
  if (!workspaceRoute) return false;
  const tail = workspaceRoute[1];
  if (method === "GET" && ["products", "strategies", "campaigns", "submissions", "work-logs", "next-best", "metrics", "accounts"].includes(tail)) {
    return true;
  }
  return method === "POST" && ["products", "strategies", "campaigns", "submissions", "work-logs", "actions", "metrics", "accounts", "claims"].includes(tail);
}

async function handleWebhook(hub: Hub, req: IncomingMessage, res: ServerResponse, billingPlugin: BillingPlugin): Promise<void> {
  const raw = await readRaw(req);
  const runtime = hub.billingRuntime;
  if (runtime.mode !== "stripe_test" || !runtime.webhookSecret) {
    throw new HubError("billing_local", "Stripe webhooks are ignored while billing is local (fake).", 400);
  }
  const header = req.headers["stripe-signature"];
  const signature = Array.isArray(header) ? header[0] : header;
  if (!billingPlugin.verifyStripeSignature(raw, signature, runtime.webhookSecret)) {
    throw new HubError("invalid_signature", "Webhook signature was rejected", 400);
  }
  const event = billingPlugin.parseStripeEvent(raw);
  const result = await hub.applyBillingEvent(event);
  json(res, 200, { received: true, ...result });
}

async function handleWaffoWebhook(hub: Hub, req: IncomingMessage, res: ServerResponse, billingPlugin: BillingPlugin): Promise<void> {
  const raw = await readRaw(req);
  const runtime = hub.billingRuntime.waffo;
  if (!runtime) {
    throw new HubError("billing_local", "Waffo webhooks are ignored because Waffo keys are not configured.", 400);
  }
  const header = req.headers["x-waffo-signature"];
  const signature = Array.isArray(header) ? header[0] : header;
  if (!billingPlugin.verifyWaffoSignature(raw, signature, runtime.environment)) {
    throw new HubError("invalid_signature", "Webhook signature was rejected", 400);
  }
  const event = billingPlugin.parseWaffoEvent(raw, runtime.storeId, runtime.environment);
  const result = await hub.applyWaffoEvent(event);
  json(res, 200, { received: true, ...result });
}

async function actorForApi(hub: Hub, req: IncomingMessage, body: Record<string, unknown>, write: boolean): Promise<Actor> {
  const token = bearer(req);
  if (token) {
    if (token.startsWith("bhs_")) {
      const session = await hub.authenticateSession(token);
      if (!session) throw new HubError("unauthorized", "Invalid token", 401);
      return userActor(session.user.id);
    }
    const actor = await hub.actorFromApiToken(token);
    if (!actor) throw new HubError("unauthorized", "Invalid token", 401);
    return actor;
  }
  const session = await hub.authenticateSession(readCookies(req).bhk_session);
  if (!session) throw new HubError("unauthorized", "Sign in required", 401);
  if (write) {
    const given = String(body.csrf ?? req.headers["x-csrf-token"] ?? "");
    if (!safeEqual(session.csrf, given)) throw new HubError("forbidden", "Missing CSRF token", 403);
  }
  return userActor(session.user.id);
}

function bearer(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (!header || !header.toLowerCase().startsWith("bearer ")) return null;
  return header.slice(7).trim();
}

async function loadContext(
  hub: Hub,
  req: IncomingMessage,
  actor: Actor,
  session: SessionAuth,
  url: URL,
  billingEnabled: boolean,
) {
  const cookies = readCookies(req);
  const customers = await hub.listCustomers(actor);
  const customer = customers.find((item) => item.id === cookies.bhk_customer) ?? customers[0];
  if (!customer) throw new HubError("forbidden", "This user has no customer", 403);
  const [workspaces, billing] = await Promise.all([
    hub.listWorkspaces(actor, customer.id),
    billingEnabled ? hub.billingOverview(actor, customer.id) : Promise.resolve(null),
  ]);
  const workspace = workspaces.find((item) => item.id === cookies.bhk_workspace) ?? workspaces[0] ?? null;
  return {
    session,
    actor,
    customer,
    customers,
    workspace,
    workspaces,
    billing,
    notice: url.searchParams.get("ok") ?? undefined,
    error: url.searchParams.get("error") ?? undefined,
  };
}

function canManage(customer: Customer): boolean {
  return customer.role === "owner" || customer.role === "billing_admin";
}

async function renderAppPage(
  hub: Hub,
  req: IncomingMessage,
  res: ServerResponse,
  actor: Actor,
  session: SessionAuth,
  url: URL,
  body: string,
  active: string,
  title: string,
  features: ServerFeatures,
): Promise<void> {
  const ctx = await loadContext(hub, req, actor, session, url, features.billing);
  const locale = localeFromCookie(readCookies(req)[LANG_COOKIE]);
  html(
    res,
    200,
    layout({
      title,
      active,
      locale,
      path: `${url.pathname}${url.search}`,
      user: session.user,
      customer: ctx.customer,
      customers: ctx.customers,
      workspace: ctx.workspace,
      workspaces: ctx.workspaces,
      billing: ctx.billing,
      csrf: session.csrf,
      notice: localizeMessage(locale, ctx.notice),
      error: localizeMessage(locale, ctx.error),
      body: withCsrf(body, session.csrf),
    }),
  );
}

function requireWorkspace(ctx: { workspace: { id: string } | null }): void {
  if (!ctx.workspace) throw new HubError("validation", "Choose a workspace first");
}

function formObservations(values: Record<string, unknown>): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const key of ["anchorText", "reciprocal", "actualRel", "linkMethod", "httpStatus"]) {
    const value = values[key];
    if (typeof value === "string" && value.trim()) fields[key] = value.trim();
  }
  if (values.noRel === "1") {
    if (fields.actualRel) throw new HubError("validation", "Enter rel tokens or select no rel tokens");
    fields.actualRel = "";
  }
  return fields;
}

function postFallback(path: string): string {
  if (path.startsWith("/app/settings/members")) return "/app/settings/members";
  if (path.startsWith("/app/settings/workspaces")) return "/app/settings/workspaces";
  if (path.startsWith("/app/settings/tokens")) return "/app/settings/tokens";
  if (path.startsWith("/app/settings")) return "/app/settings/billing";
  if (path.startsWith("/app/library")) return "/app/library";
  if (path.startsWith("/app/products")) return "/app/products";
  if (path.startsWith("/app/campaigns")) return "/app/campaigns";
  if (path.startsWith("/app/billing")) return "/app/settings/billing";
  return "/app";
}

async function postOrRedirect(res: ServerResponse, back: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    if (res.headersSent) return;
    const message = err instanceof HubError ? err.message : "Something went wrong";
    if (!(err instanceof HubError)) console.error(err);
    redirect(res, appendQuery(back, "error", message));
  }
}

function appendQuery(path: string, key: string, value: string): string {
  const [base, query] = path.split("?");
  const params = new URLSearchParams(query ?? "");
  params.set(key, value);
  return `${base}?${params.toString()}`;
}

function publicActor(actor: Actor): Record<string, unknown> {
  if (actor.type === "user") return { type: "user", userId: actor.userId };
  return {
    type: "token",
    tokenId: actor.tokenId,
    customerId: actor.customerId,
    library: actor.library,
    readOnly: actor.readOnly,
    workspaceIds: [...actor.workspaceIds],
  };
}

function asList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item)).filter(Boolean);
  if (typeof value === "string" && value.trim()) return value.split(",").map((item) => item.trim()).filter(Boolean);
  return [];
}

function normalizePath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.slice(0, -1);
  return pathname;
}

function safeAppPath(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  if (value !== "/app" && !value.startsWith("/app/")) return fallback;
  if (value.includes("\\") || value.includes("://") || value.includes("\n") || value.includes("//")) return fallback;
  return value;
}

function requestOrigin(req: IncomingMessage): string {
  const host = String(req.headers.host ?? "127.0.0.1:8787");
  if (!/^[A-Za-z0-9.-]+(?::\d+)?$/.test(host)) return "http://127.0.0.1:8787";
  const forwarded = String(req.headers["x-forwarded-proto"] ?? "");
  return `${forwarded === "https" ? "https" : "http"}://${host}`;
}

function json(res: ServerResponse, status: number, body: unknown, cookies?: string[]): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "X-Content-Type-Options": "nosniff",
    ...(cookies?.length ? { "Set-Cookie": cookies } : {}),
  });
  res.end(payload);
}

function html(res: ServerResponse, status: number, body: string, cookies?: string[]): void {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    ...(cookies?.length ? { "Set-Cookie": cookies } : {}),
  });
  res.end(body);
}

const YEAR = 365 * 24 * 60 * 60;

function langCookie(locale: Locale): string {
  return `${LANG_COOKIE}=${encodeURIComponent(locale)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${YEAR}`;
}

function uiForRequest(req: IncomingMessage, pathname: string) {
  const located = stripLocalePrefix(normalizePath(pathname));
  if (located.path === "/app" || located.path.startsWith("/app/")) return createUi(localeFromCookie(readCookies(req)[LANG_COOKIE]));
  return createUi(located.locale);
}

function text(res: ServerResponse, status: number, body: string, type: string): void {
  res.writeHead(status, {
    "Content-Type": type,
    "Content-Length": Buffer.byteLength(body),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
  res.end(body);
}

function redirect(res: ServerResponse, location: string, cookies?: string[]): void {
  res.writeHead(303, {
    Location: location,
    ...(cookies?.length ? { "Set-Cookie": cookies } : {}),
  });
  res.end();
}

function cookie(name: string, value: string): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${WEEK}`;
}

function clearCookie(name: string): string {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function readCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie ?? "";
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function readRaw(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    size += buffer.length;
    if (size > 1_000_000) throw new HubError("validation", "Request body is too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readForm(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readRaw(req);
  const params = new URLSearchParams(raw);
  const body: Record<string, unknown> = {};
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    body[key] = values.length > 1 ? values : (values[0] ?? "");
  }
  return body;
}

async function readBodyObject(req: IncomingMessage): Promise<Record<string, unknown>> {
  const type = String(req.headers["content-type"] ?? "");
  if (type.includes("application/x-www-form-urlencoded")) return readForm(req);
  const raw = await readRaw(req);
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new HubError("validation", "JSON body must be an object");
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HubError) throw err;
    throw new HubError("validation", "JSON body is invalid");
  }
}
