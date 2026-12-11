import type { RankedResource } from "../domain/service.js";
import type {
  Activity,
  BillingOverview,
  Campaign,
  Customer,
  MetricSnapshot,
  OutreachAccount,
  PlaybookOverride,
  Product,
  Resource,
  Strategy,
  Submission,
  User,
  WorkLog,
  Workspace,
} from "../domain/types.js";
import { CAMPAIGN_TYPES, LINK_METHODS, RECIPROCAL_VALUES } from "../domain/types.js";
import { createUi, enumLabel, LOCALE_SPEC, LOCALES, localizedHref, type Locale, type Ui } from "../i18n/index.js";
import { esc } from "./escape.js";

export { esc };

export interface ShellOptions {
  title: string;
  active?: string;
  path?: string;
  locale?: Locale;
  user?: User | null;
  customer?: Customer | null;
  customers?: Customer[];
  workspace?: Workspace | null;
  workspaces?: Workspace[];
  billing?: BillingOverview | null;
  csrf?: string;
  notice?: string;
  error?: string;
  body: string;
}

const NAV = [
  ["today", "/app", "app.nav.today"],
  ["library", "/app/library", "app.nav.library"],
  ["products", "/app/products", "app.nav.products"],
  ["campaigns", "/app/campaigns", "app.nav.campaigns"],
  ["settings", "/app/settings", "app.nav.settings"],
] as const;

export function layout(options: ShellOptions): string {
  const locale = options.locale ?? "en";
  const ui = createUi(locale);
  if (!options.user) {
    return `<!DOCTYPE html><html lang="${LOCALE_SPEC[locale].htmlLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(options.title)} · Backlinks Hub</title><style>${APP_CSS}</style></head><body><main class="solo"><p class="error" role="alert">${esc(options.error || ui.t("app.error.incomplete"))}</p><p><a href="${esc(localizedHref(locale, "/"))}">${esc(ui.t("app.error.back"))}</a></p></main></body></html>`;
  }
  const nav = NAV.map(([key, href, label]) => {
    const current = options.active === key;
    return `<a href="${href}"${current ? ` aria-current="page"` : ""}>${esc(ui.t(label))}</a>`;
  }).join("");
  const plan = options.billing
    ? `${esc(options.billing.plan.name)} · ${esc(enumLabel(locale, "subscription", options.billing.subscription.status))} · ${esc(options.billing.adapter.label)}`
    : "";
  const banner = options.billing?.subscription.writesBlocked ? `<p class="banner" role="status">${esc(ui.t("app.writesPaused"))}</p>` : "";
  const nextPath = (options.path ?? "/app").split("?")[0] || "/app";
  return `<!DOCTYPE html>
<html lang="${LOCALE_SPEC[locale].htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <link rel="icon" href="${FAVICON}">
  <title>${esc(options.title)} · Backlinks Hub</title>
  <style>${APP_CSS}</style>
</head>
<body>
  <a class="skip" href="#main">${esc(ui.t("app.skip"))}</a>
  <div class="shell">
    <aside>
      <a class="wordmark" href="/app">Backlinks Hub</a>
      <p class="who">${esc(options.user.displayName)}</p>
      <form method="post" action="/app/switch" class="context">
        ${hidden(options.csrf)}
        <input type="hidden" name="next" value="${esc(options.path || "/app")}">
        <label>${esc(ui.t("app.customer"))}
          <select name="customerId">${(options.customers ?? [])
            .map((customer) => `<option value="${esc(customer.id)}"${customer.id === options.customer?.id ? " selected" : ""}>${esc(customer.name)}</option>`)
            .join("")}</select>
        </label>
        <label>${esc(ui.t("app.workspace"))}
          <select name="workspaceId"><option value="">${esc(ui.t("app.none"))}</option>${(options.workspaces ?? [])
            .map((workspace) => `<option value="${esc(workspace.id)}"${workspace.id === options.workspace?.id ? " selected" : ""}>${esc(workspace.name)}</option>`)
            .join("")}</select>
        </label>
        <button type="submit">${esc(ui.t("app.switch"))}</button>
      </form>
      <nav aria-label="${esc(ui.t("app.nav.label"))}">${nav}</nav>
      ${languageForm(ui, options.csrf, nextPath, false, "context")}
      <form method="post" action="/logout" class="signout">${hidden(options.csrf)}<button class="ghost" type="submit">${esc(ui.t("app.signout"))}</button></form>
    </aside>
    <div class="content">
      <p class="context-line">${esc(options.customer?.name ?? "")}${options.workspace ? ` · ${esc(options.workspace.name)}` : ""}${plan ? ` · <span>${plan}</span>` : ""}</p>
      ${banner}
      ${options.notice ? `<p class="notice" role="status">${esc(options.notice)}</p>` : ""}
      ${options.error ? `<p class="error" role="alert">${esc(options.error)}</p>` : ""}
      <main id="main">${options.body}</main>
    </div>
  </div>
</body>
</html>`;
}

function languageForm(ui: Ui, csrf: string | undefined, nextPath: string, placeholder: boolean, className: "context" | "filters"): string {
  const options = LOCALES.map((locale) => `<option value="${locale}"${locale === ui.locale ? " selected" : ""}>${esc(LOCALE_SPEC[locale].name)}</option>`).join("");
  const token = placeholder ? hiddenCsrf() : hidden(csrf);
  return `<form method="post" action="/app/settings/language" class="${className}">
    ${token}
    <input type="hidden" name="next" value="${esc(nextPath)}">
    <label>${esc(ui.t("app.lang.label"))}
      <select name="locale">${options}</select>
    </label>
    <button type="submit">${esc(ui.t("app.lang.save"))}</button>
  </form>`;
}

function hidden(csrf: string | undefined): string {
  return `<input type="hidden" name="csrf" value="${esc(csrf ?? "")}">`;
}

function hiddenCsrf(): string {
  return `<input type="hidden" name="csrf" value="{{csrf}}">`;
}

export function withCsrf(html: string, csrf: string): string {
  return html.replaceAll("{{csrf}}", esc(csrf));
}

function when(value: string | null | undefined, locale: Locale): string {
  if (!value) return "—";
  const time = Date.parse(value);
  if (Number.isNaN(time)) return value;
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(time));
}

function head(title: string, lede: string, action = ""): string {
  return `<header class="page-head"><div><h1>${esc(title)}</h1><p>${esc(lede)}</p></div>${action}</header>`;
}

function empty(text: string): string {
  return `<p class="empty">${esc(text)}</p>`;
}

function choices(ui: Ui, group: string, codes: readonly string[], selected?: string): string {
  return codes
    .map((code) => {
      const label = ui.locale === "en" ? code : enumLabel(ui.locale, group, code);
      return `<option value="${esc(code)}"${code === selected ? " selected" : ""}>${esc(label)}</option>`;
    })
    .join("");
}

function roleText(ui: Ui, group: "customerRole" | "workspaceRole", role: string): string {
  return esc(enumLabel(ui.locale, group, role));
}

export function needWorkspace(ui: Ui): string {
  const link = `<a href="/app/settings/workspaces">${esc(ui.t("workspace.need.link"))}</a>`;
  return `<section class="panel">${head(ui.t("workspace.need.title"), ui.t("workspace.need.lede"))}<p>${ui.t("workspace.need.body", { link })}</p></section>`;
}

export function todayPage(
  ui: Ui,
  input: {
    due: Resource[];
    workLogs: WorkLog[];
    product: Product | null;
    workspace: Workspace | null;
  },
): string {
  const due = input.due.length
    ? `<ul class="plain">${input.due.slice(0, 6).map((resource) => `<li><a href="/app/library/${esc(resource.id)}">${esc(resource.name)}</a> <span class="muted">${esc(resource.url)}</span></li>`).join("")}</ul>`
    : empty(ui.t("today.due.empty"));
  const dueLede = ui.t(input.due.length === 1 ? "today.due.one" : "today.due.other", { count: input.due.length });
  const next = input.product
    ? `<p><a href="/app/products/${esc(input.product.id)}">${esc(ui.t("today.next.rank", { name: input.product.name }))}</a>${esc(ui.t("today.next.rankNote"))}</p>`
    : `<p><a href="${esc(ui.href("/docs"))}">${esc(ui.t("today.next.add"))}</a>${esc(ui.t("today.next.addNote"))}</p>`;
  return `<div class="split">
    <section class="panel">${head(ui.t("today.due"), dueLede)}${due}</section>
  </div>
  <section class="panel">${head(ui.t("today.next"), ui.t("today.next.lede"))}${next}</section>

  <section class="panel">${head(ui.t("today.log"), ui.t("today.log.lede"))}${logList(ui, input.workLogs.slice(0, 6))}</section>`;
}

export function libraryPage(ui: Ui, resources: Resource[], query: string): string {
  const rows = resources
    .map(
      (resource) => `<tr>
        <td><a href="/app/library/${esc(resource.id)}">${esc(resource.name)}</a><div class="muted">${esc(ui.t(resource.workspaceId ? "library.private" : "library.shared"))}</div></td>
        <td><a href="${esc(resource.url)}">${esc(resource.url)}</a></td>
        <td>${esc(resource.categories.join(", ") || "—")}</td>
        <td>${esc(resource.region || "—")} · ${esc(enumLabel(ui.locale, "follow", resource.followType))} · ${esc(enumLabel(ui.locale, "cost", resource.costModel))}</td>
        <td>${esc(resource.qualityRated ? resource.qualityScore : ui.t("link.unrated"))} / ${esc(resource.confidence)}</td>
        <td>${esc(enumLabel(ui.locale, "resourceStatus", resource.status))}<div class="muted">${esc(resource.lastVerifiedAt ? when(resource.lastVerifiedAt, ui.locale) : ui.t("library.never"))}</div></td>
      </tr>`,
    )
    .join("");
  return `<section class="panel">
    ${head(ui.t("library.title"), ui.t("library.lede"))}
    <form method="get" action="/app/library" class="filters" role="search">
      <label>${esc(ui.t("library.search"))} <input name="q" value="${esc(query)}" placeholder="${esc(ui.t("library.search.placeholder"))}"></label>
      <button type="submit">${esc(ui.t("library.search"))}</button>
    </form>
    <div class="table-wrap"><table>
      <thead><tr><th>${esc(ui.t("library.col.name"))}</th><th>${esc(ui.t("library.col.url"))}</th><th>${esc(ui.t("library.col.categories"))}</th><th>${esc(ui.t("library.col.fit"))}</th><th>${esc(ui.t("library.col.quality"))}</th><th>${esc(ui.t("library.col.status"))}</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="6" class="empty">${esc(ui.t("library.empty"))}</td></tr>`}</tbody>
    </table></div>
  </section>`;
}

export function resourceDetailPage(ui: Ui, resource: Resource, activity: Activity[], logs: WorkLog[]): string {
  return `<section class="panel">
    ${head(resource.name, resource.workspaceId ? ui.t("resource.private") : ui.t("resource.shared"), `<a href="/app/library">${esc(ui.t("library.back"))}</a>`)}
    <dl class="facts">
      <div><dt>${esc(ui.t("resource.url"))}</dt><dd><a href="${esc(resource.url)}">${esc(resource.url)}</a></dd></div>
      <div><dt>${esc(ui.t("resource.categories"))}</dt><dd>${esc(resource.categories.join(", ") || "—")}</dd></div>
      <div><dt>${esc(ui.t("resource.region"))}</dt><dd>${esc(resource.region || "—")} · ${esc(resource.language || ui.t("library.languageUnset"))}</dd></div>
      <div><dt>${esc(ui.t("resource.fit"))}</dt><dd>${esc(enumLabel(ui.locale, "follow", resource.followType))} · ${esc(enumLabel(ui.locale, "cost", resource.costModel))}</dd></div>
      <div><dt>${esc(ui.t("resource.quality"))}</dt><dd>${esc(resource.qualityRated ? resource.qualityScore : ui.t("link.unrated"))} / ${esc(resource.confidence)}</dd></div>
      <div><dt>${esc(ui.t("resource.status"))}</dt><dd>${esc(enumLabel(ui.locale, "resourceStatus", resource.status))}</dd></div>
      <div><dt>${esc(ui.t("resource.verified"))}</dt><dd>${esc(resource.lastVerifiedAt ? when(resource.lastVerifiedAt, ui.locale) : ui.t("library.never"))}</dd></div>
      <div><dt>${esc(ui.t("resource.sources"))}</dt><dd>${esc(resource.sources.join(", ") || "—")}</dd></div>
    </dl>
    <h2>${esc(ui.t("resource.evidence"))}</h2>
    <p>${esc(resource.evidence)}</p>
    ${resource.notes ? `<h2>${esc(ui.t("resource.notes"))}</h2><p>${esc(resource.notes)}</p>` : ""}
  </section>
  <section class="panel"><h2>${esc(ui.t("resource.history"))}</h2>${activityList(ui, activity)}${logs.length ? `<h2>${esc(ui.t("today.log"))}</h2>${logList(ui, logs)}` : ""}</section>`;
}

export function productsPage(ui: Ui, products: Product[]): string {
  const rows = products
    .map(
      (product) => `<tr><td><a href="/app/products/${esc(product.id)}">${esc(product.name)}</a></td><td>${esc(product.url || "—")}</td><td>${esc(product.categories.join(", ") || "—")}</td><td>${esc(product.region || "—")}</td></tr>`,
    )
    .join("");
  return `<section class="panel">
    ${head(ui.t("products.title"), ui.t("products.lede"))}
    <div class="table-wrap"><table>
      <thead><tr><th>${esc(ui.t("products.col.name"))}</th><th>${esc(ui.t("products.col.url"))}</th><th>${esc(ui.t("products.col.categories"))}</th><th>${esc(ui.t("products.col.region"))}</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="4" class="empty">${esc(ui.t("products.empty"))}</td></tr>`}</tbody>
    </table></div>
  </section>`;
}

export function productDetailPage(
  ui: Ui,
  input: {
    product: Product;
    strategies: Strategy[];
    metrics: MetricSnapshot[];
    ranked: RankedResource[] | null;
    strategyId: string;
    mode?: string;
  },
): string {
  const strategyOptions = input.strategies
    .map((strategy) => `<option value="${esc(strategy.id)}"${strategy.id === input.strategyId ? " selected" : ""}>${esc(strategy.name)}</option>`)
    .join("");
  const rankedRows = (input.ranked ?? [])
    .map(
      (item) => `<tr><td>${esc(item.score)}</td><td><a href="/app/library/${esc(item.resource.id)}">${esc(item.resource.name)}</a></td><td>${esc(item.resource.url)}</td><td><ul class="reasons">${item.reasons.map((reason) => `<li>${esc(reason)}</li>`).join("")}</ul></td></tr>`,
    )
    .join("");
  return `<section class="panel">
    ${head(input.product.name, ui.t("product.detail.lede"), `<a href="/app/products">${esc(ui.t("products.all"))}</a>`)}
    <dl class="facts">
      <div><dt>${esc(ui.t("resource.url"))}</dt><dd>${input.product.url ? `<a href="${esc(input.product.url)}">${esc(input.product.url)}</a>` : "—"}</dd></div>
      <div><dt>${esc(ui.t("resource.categories"))}</dt><dd>${esc(input.product.categories.join(", ") || "—")}</dd></div>
      <div><dt>${esc(ui.t("resource.region"))}</dt><dd>${esc(input.product.region || "—")}</dd></div>
      <div><dt>${esc(ui.t("product.audience"))}</dt><dd>${esc(input.product.audience || "—")}</dd></div>
    </dl>
    ${input.product.background ? `<h2>${esc(ui.t("product.background"))}</h2><p>${esc(input.product.background)}</p>` : ""}
  </section>
  <section class="panel">
    <h2>${esc(ui.t("product.next"))}</h2>
    <p class="muted">${esc(ui.t("product.next.lede"))}</p>
    ${input.strategies.length ? `<form method="get" action="/app/products/${esc(input.product.id)}" class="filters">
      <label>${esc(ui.t("product.strategy"))} <select name="strategyId">${strategyOptions}</select></label>
      <label>${esc(ui.t("queue.mode"))} <select name="mode">${choices(ui, "queueMode", ["daily", "explore"], input.mode)}</select></label>
      <button type="submit">${esc(ui.t("product.rank"))}</button>
    </form>
    <div class="table-wrap"><table><thead><tr><th>${esc(ui.t("product.col.score"))}</th><th>${esc(ui.t("product.col.resource"))}</th><th>${esc(ui.t("product.col.url"))}</th><th>${esc(ui.t("product.col.why"))}</th></tr></thead><tbody>${rankedRows || `<tr><td colspan="4" class="empty">${esc(ui.t("product.emptyRank"))}</td></tr>`}</tbody></table></div>` : `<p class="muted">${esc(ui.t("product.needStrategy"))}</p>`}
  </section>
  <section class="panel">
    <h2>${esc(ui.t("product.strategies"))}</h2>
    ${input.strategies.length ? `<ul class="plain">${input.strategies.map((strategy) => `<li>${esc(strategy.name)} · ${esc(enumLabel(ui.locale, "budget", strategy.budget))} ${esc(ui.t("product.strategy.budgetWord"))} · ${esc(enumLabel(ui.locale, "followPref", strategy.followPreference))} · ${esc(enumLabel(ui.locale, "channel", strategy.channel))}</li>`).join("")}</ul>` : empty(ui.t("product.strategies.empty"))}
  </section>
  <section class="panel">
    <h2>${esc(ui.t("product.metrics"))}</h2>
    <p class="muted">${esc(ui.t("product.metrics.lede"))}</p>
    ${input.metrics.length ? `<ul class="plain">${input.metrics.slice(0, 12).map((metric) => `<li>${esc(when(metric.observedAt, ui.locale))} · ${esc(metric.metricName)} = ${esc(metric.value)} ${esc(metric.unit)} <span class="muted">(${esc(metric.source)})</span></li>`).join("")}</ul>` : empty(ui.t("product.metrics.empty"))}
  </section>`;
}

export function campaignsPage(ui: Ui, campaigns: Campaign[], products: Product[], strategies: Strategy[], typeFilter = ""): string {
  const names = new Map([...products, ...strategies].map((item) => [item.id, item.name]));
  const rows = campaigns
    .map(
      (campaign) => `<tr><td><a href="/app/campaigns/${esc(campaign.id)}">${esc(campaign.name)}</a></td><td>${esc(enumLabel(ui.locale, "campaignType", campaign.type))}</td><td>${esc(enumLabel(ui.locale, "campaignStatus", campaign.status))}</td><td>${esc(names.get(campaign.productId) ?? ui.t("campaigns.productFallback"))}</td><td>${esc(names.get(campaign.strategyId) ?? ui.t("campaigns.strategyFallback"))}</td></tr>`,
    )
    .join("");
  return `<section class="panel">
    ${head(ui.t("campaigns.title"), ui.t("campaigns.lede"))}
    <form method="get" class="filters"><label>${esc(ui.t("campaign.type"))} <select name="type"><option value="">${esc(ui.t("app.all"))}</option>${choices(ui, "campaignType", CAMPAIGN_TYPES, typeFilter)}</select></label><button type="submit">${esc(ui.t("library.search"))}</button></form>
    <div class="table-wrap"><table>
      <thead><tr><th>${esc(ui.t("campaigns.col.campaign"))}</th><th>${esc(ui.t("campaigns.col.type"))}</th><th>${esc(ui.t("campaigns.col.status"))}</th><th>${esc(ui.t("campaigns.col.product"))}</th><th>${esc(ui.t("campaigns.col.strategy"))}</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="5" class="empty">${esc(ui.t("campaigns.empty"))}</td></tr>`}</tbody>
    </table></div>
  </section>`;
}

function observationInputs(ui: Ui, values: Record<string, string> = {}): string {
  return `<div class="row">
    <label>${esc(ui.t("link.anchor"))} <input name="anchorText" value="${esc(values.anchorText)}"></label>
    <label>${esc(ui.t("link.reciprocal"))} <select name="reciprocal"><option value="">—</option>${choices(ui, "reciprocal", RECIPROCAL_VALUES, values.reciprocal)}</select></label>
    <label>${esc(ui.t("link.method"))} <select name="linkMethod"><option value="">—</option>${choices(ui, "linkMethod", LINK_METHODS, values.linkMethod)}</select></label>
    <label>${esc(ui.t("link.http"))} <input name="httpStatus" type="number" min="100" max="599" value="${esc(values.httpStatus)}"></label>
    <label>${esc(ui.t("link.rel"))} <input name="actualRel" value="${esc(values.actualRel)}"></label>
    <label class="check"><input name="noRel" type="checkbox" value="1"${values.noRel === "1" ? " checked" : ""}> ${esc(ui.t("link.noRel"))}</label>
  </div>`;
}

export function campaignDetailPage(
  ui: Ui,
  input: {
    campaign: Campaign;
    product: Product | null;
    strategy: Strategy | null;
    submissions: Submission[];
    logs: WorkLog[];
    accounts: OutreachAccount[];
    resources: Resource[];
    filters?: Record<string, string>;
  },
): string {
  const resourceName = new Map(input.resources.map((resource) => [resource.id, `${resource.name} · ${new URL(resource.url).hostname}`]));
  const rows = input.submissions
    .map((submission) => {
      return `<tr>
        <td>${esc(resourceName.get(submission.resourceId) ?? submission.resourceId.slice(0, 8))}</td>
        <td>${esc(enumLabel(ui.locale, "submissionStatus", submission.status))}</td>
        <td>${esc(submission.content)}</td>
        <td>${esc(submission.liveUrl || "—")}<div class="muted">${[
          submission.anchorText,
          submission.reciprocal === "unknown" ? null : ui.t("link.reciprocal") + " · " + enumLabel(ui.locale, "reciprocal", submission.reciprocal),
          submission.actualRel === null ? null : submission.actualRel ? "rel=" + submission.actualRel : ui.t("link.noRel"),
          submission.linkMethod === "unknown" ? null : enumLabel(ui.locale, "linkMethod", submission.linkMethod),
          submission.httpStatus && "HTTP " + submission.httpStatus,
        ].filter(Boolean).map(esc).join(" · ")}</div></td>
        <td class="gates">${esc(ui.t(submission.paid ? "campaign.paid" : "campaign.unpaid"))}${submission.paid && submission.paidAmount ? `<div class="muted">${esc([submission.paidAmount, submission.paidCurrency, submission.paidAt?.slice(0, 10)].filter(Boolean).join(" "))}</div>` : ""}</td>
      </tr>`;
    })
    .join("");
  const subtitle = `${enumLabel(ui.locale, "campaignType", input.campaign.type)} · ${enumLabel(ui.locale, "campaignStatus", input.campaign.status)} · ${input.product?.name ?? ui.t("campaigns.productFallback")} · ${input.strategy?.name ?? ui.t("campaigns.strategyFallback")}`;
  return `<section class="panel">
    ${head(input.campaign.name, subtitle, `<a href="/app/campaigns">${esc(ui.t("campaigns.all"))}</a>`)}
    ${input.campaign.notes ? `<p>${esc(input.campaign.notes)}</p>` : ""}
    <p class="muted">${esc(ui.t("campaign.gateNote"))}</p>
    <details${Object.keys(input.filters ?? {}).length ? " open" : ""}><summary>${esc(ui.t("link.filter"))}</summary>
      <form method="get">${observationInputs(ui, input.filters)}<button type="submit">${esc(ui.t("link.filter"))}</button></form>
    </details>
    <div class="table-wrap"><table>
      <thead><tr><th>${esc(ui.t("campaign.col.resource"))}</th><th>${esc(ui.t("campaign.col.status"))}</th><th>${esc(ui.t("campaign.col.draft"))}</th><th>${esc(ui.t("campaign.col.live"))}</th><th>${esc(ui.t("campaign.col.paid"))}</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="5" class="empty">${esc(ui.t("campaign.empty"))}</td></tr>`}</tbody>
    </table></div>
  </section>
  <section class="panel">
    <h2>${esc(ui.t("campaign.log"))}</h2>
    ${logList(ui, input.logs)}
  </section>
  <section class="panel">
    <h2>${esc(ui.t("campaign.accounts"))}</h2>
    <p class="muted">${esc(ui.t("campaign.accounts.lede"))}</p>
    ${input.accounts.length ? `<ul class="plain">${input.accounts.map((account) => `<li>${esc(account.label)} · ${esc(account.loginIdentifier)}${account.externalUserId ? ` · ${esc(ui.t("field.externalUserId"))}: ${esc(account.externalUserId)}` : ""} · ${esc(ui.t(account.registered ? "campaign.accounts.registered" : "campaign.accounts.unregistered"))} <span class="muted">${esc(account.passwordManagerRef)}</span></li>`).join("")}</ul>` : empty(ui.t("campaign.accounts.empty"))}
  </section>`;
}

function settingsNav(ui: Ui, active: string, billingEnabled = true): string {
  const items = [
    ["overview", "/app/settings", "settings.nav.overview"],
    ["workspaces", "/app/settings/workspaces", "settings.nav.workspaces"],
    ["members", "/app/settings/members", "settings.nav.members"],
    ["tokens", "/app/settings/tokens", "settings.nav.tokens"],
    ["playbooks", "/app/settings/playbooks", "settings.nav.playbooks"],
    ["billing", "/app/settings/billing", "settings.nav.billing"],
  ] as const;
  return `<nav class="subnav" aria-label="${esc(ui.t("settings.nav.label"))}">${items
    .filter(([key]) => billingEnabled || key !== "billing")
    .map(([key, href, label]) => `<a href="${href}"${key === active ? ` aria-current="page"` : ""}>${esc(ui.t(label))}</a>`)
    .join("")}</nav>`;
}

function usageLine(ui: Ui, billing: BillingOverview): string {
  return ui.t("settings.usage.value", {
    workspaces: billing.usage.workspaces,
    maxWorkspaces: billing.plan.maxWorkspaces,
    members: billing.usage.members,
    maxMembers: billing.plan.maxMembers,
    resources: billing.usage.resources,
    maxResources: billing.plan.maxResources,
  });
}

export function settingsHome(
  ui: Ui,
  billing: BillingOverview | null,
  workspace: Workspace | null,
  billingEnabled = true,
): string {
  return `<section class="panel">
    ${head(ui.t("settings.title"), ui.t(billingEnabled ? "settings.lede" : "settings.community.lede"))}
    ${settingsNav(ui, "overview", billingEnabled)}
    <dl class="facts">
      ${billing ? `<div><dt>${esc(ui.t("settings.plan"))}</dt><dd>${esc(billing.plan.name)} · ${esc(billing.adapter.label)}</dd></div>
      <div><dt>${esc(ui.t("settings.usage"))}</dt><dd>${esc(usageLine(ui, billing))}</dd></div>` : ""}
      <div><dt>${esc(ui.t("settings.workspace"))}</dt><dd>${workspace ? esc(workspace.name) : esc(ui.t("settings.workspace.none"))}</dd></div>
    </dl>
    ${billing && billingEnabled ? `<p><a href="${esc(ui.href("/pricing"))}">${esc(ui.t("product.pricing.link"))}</a></p>` : ""}
    <h2>${esc(ui.t("settings.language"))}</h2>
    <p class="muted">${esc(ui.t("settings.language.lede"))}</p>
    ${languageForm(ui, undefined, "/app/settings", true, "filters")}
    <h2>${esc(ui.t("settings.password"))}</h2>
    <p class="muted">${esc(ui.t("settings.password.lede"))}</p>
    <form class="filters" method="post" action="/app/settings/password">
      ${hiddenCsrf()}
      <label>${esc(ui.t("settings.password.current"))} <input name="currentPassword" type="password" required autocomplete="current-password"></label>
      <label>${esc(ui.t("settings.password.new"))} <input name="newPassword" type="password" required minlength="8" autocomplete="new-password"></label>
      <label>${esc(ui.t("settings.password.confirm"))} <input name="confirmPassword" type="password" required minlength="8" autocomplete="new-password"></label>
      <button type="submit">${esc(ui.t("settings.password.save"))}</button>
    </form>
  </section>`;
}

export function workspacesSettings(
  ui: Ui,
  workspaces: Workspace[],
  current: Workspace | null,
  canManage: boolean,
  billingEnabled = true,
): string {
  const items = workspaces.map((workspace) => `<li>${esc(workspace.name)}${workspace.id === current?.id ? esc(ui.t("settings.workspaces.current")) : ""}</li>`).join("");
  return `<section class="panel">
    ${head(ui.t("settings.workspaces.title"), ui.t("settings.workspaces.lede"))}
    ${settingsNav(ui, "workspaces", billingEnabled)}
    <ul class="plain">${items || `<li>${esc(ui.t("settings.workspaces.none"))}</li>`}</ul>
    ${canManage ? `<form class="filters" method="post" action="/app/settings/workspaces"><label>${esc(ui.t("settings.workspaces.field"))} <input name="name" required></label>${hiddenCsrf()}<button type="submit">${esc(ui.t("settings.workspaces.create"))}</button></form>` : `<p class="muted">${esc(ui.t("settings.workspaces.denied"))}</p>`}
  </section>`;
}

export function membersSettings(
  ui: Ui,
  input: {
    customerMembers: Array<{ email: string; displayName: string; role: string }>;
    workspaceMembers: Array<{ email: string; displayName: string; role: string }>;
    workspace: Workspace | null;
    canManage: boolean;
    organizationMode?: boolean;
    invitationUrl?: string;
  },
  billingEnabled = true,
): string {
  return `<section class="panel">
    ${head(ui.t("settings.members.title"), ui.t("settings.members.lede"))}
    ${settingsNav(ui, "members", billingEnabled)}
    <h2>${esc(ui.t(input.organizationMode ? "settings.members.organization" : "settings.members.customer"))}</h2>
    <ul class="plain">${input.customerMembers.map((member) => `<li>${esc(member.displayName)} · ${esc(member.email)} · ${roleText(ui, "customerRole", member.role)}</li>`).join("")}</ul>
    ${input.invitationUrl ? `<label>${esc(ui.t("settings.members.inviteLink"))}<input readonly value="${esc(input.invitationUrl)}"></label>` : ""}
    ${input.canManage && input.organizationMode ? `<form class="filters" method="post" action="/app/settings/members/invite">
      ${hiddenCsrf()}
      <label>${esc(ui.t("field.email"))} <input name="email" type="email" required></label>
      <p class="muted">${esc(ui.t("settings.members.inviteHelp"))}</p>
      <button type="submit">${esc(ui.t("settings.members.inviteCreate"))}</button>
    </form>` : input.canManage ? `<form class="filters" method="post" action="/app/settings/members">
      ${hiddenCsrf()}
      <label>${esc(ui.t("field.email"))} <input name="email" type="email" required></label>
      <label>${esc(ui.t("field.role"))} <select name="role">${choices(ui, "customerRole", ["member", "billing_admin"])}</select></label>
      <button type="submit">${esc(ui.t("settings.members.add"))}</button>
    </form>` : `<p class="muted">${esc(ui.t("settings.members.denied"))}</p>`}
    ${input.organizationMode ? "" : `<h2>${input.workspace ? esc(input.workspace.name) : esc(ui.t("app.workspace"))}</h2>
    ${input.workspace ? `<ul class="plain">${input.workspaceMembers.map((member) => `<li>${esc(member.displayName)} · ${esc(member.email)} · ${roleText(ui, "workspaceRole", member.role)}</li>`).join("") || `<li>${esc(ui.t("settings.members.workspaceEmpty"))}</li>`}</ul>
      <form class="filters" method="post" action="/app/settings/members/workspace">
        ${hiddenCsrf()}
        <label>${esc(ui.t("field.email"))} <input name="email" type="email" required></label>
        <label>${esc(ui.t("field.role"))} <select name="role">${choices(ui, "workspaceRole", ["writer", "reader", "admin"])}</select></label>
        <button type="submit">${esc(ui.t("settings.members.setRole"))}</button>
      </form>` : `<p>${esc(ui.t("settings.members.pick"))}</p>`}
    `}
  </section>`;
}

export function tokensSettings(
  ui: Ui,
  tokens: Array<{ id: string; name: string; tokenHint: string; library: boolean; readOnly: boolean; workspaceIds: string[]; createdAt: string; revokedAt: string | null }>,
  workspaces: Workspace[],
  canManage: boolean,
  billingEnabled = true,
): string {
  const names = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]));
  const rows = tokens
    .map((token) => {
      const scope = token.workspaceIds.map((id) => names.get(id) ?? id).join(", ") || ui.t("settings.tokens.noWorkspaces");
      const hint = token.tokenHint || "bhk_••••";
      const access = `${token.readOnly ? ui.t("settings.tokens.readOnly") : ui.t("settings.tokens.readWrite")} · ${token.library ? ui.t("settings.tokens.library") : ui.t("settings.tokens.noLibrary")}`;
      const action = token.revokedAt
        ? `<span class="pill pill-muted">${esc(ui.t("settings.tokens.revoked").replace(/^\s*·\s*/, ""))}</span>`
        : `<form method="post" action="/app/settings/tokens/${encodeURIComponent(token.id)}/revoke" class="inline-form">${hiddenCsrf()}<button class="secondary danger sm" type="submit">${esc(ui.t("settings.tokens.revoke"))}</button></form>`;
      return `<tr>
        <td><strong>${esc(token.name)}</strong></td>
        <td><code class="key-hint">${esc(hint)}</code></td>
        <td><div>${esc(access)}</div><div class="muted">${esc(scope)}</div></td>
        <td class="nowrap muted">${esc(when(token.createdAt, ui.locale))}</td>
        <td class="col-action">${action}</td>
      </tr>`;
    })
    .join("");
  return `<section class="panel">
    ${head(ui.t("settings.tokens.title"), ui.t("settings.tokens.lede"), billingEnabled ? `<a class="button secondary sm" href="${esc(ui.href("/docs"))}">${esc(ui.t("docs.nav.connect"))}</a>` : "")}
    ${settingsNav(ui, "tokens", billingEnabled)}
    ${canManage ? `<div class="table-wrap"><table>
      <thead><tr>
        <th>${esc(ui.t("settings.tokens.col.name"))}</th>
        <th>${esc(ui.t("settings.tokens.col.key"))}</th>
        <th>${esc(ui.t("settings.tokens.col.scope"))}</th>
        <th>${esc(ui.t("settings.tokens.col.created"))}</th>
        <th class="col-action">${esc(ui.t("settings.tokens.col.action"))}</th>
      </tr></thead>
      <tbody>${rows || `<tr><td colspan="5" class="empty">${esc(ui.t("settings.tokens.none"))}</td></tr>`}</tbody>
    </table></div>
    <form class="stack token-form" method="post" action="/app/settings/tokens">
      ${hiddenCsrf()}
      <label>${esc(ui.t("field.name"))} <input name="name" required placeholder="${esc(ui.t("settings.tokens.namePh"))}"></label>
      <div class="row">
        <label class="check"><input type="checkbox" name="library" value="1" checked> ${esc(ui.t("settings.tokens.libraryCheck"))}</label>
        <label class="check"><input type="checkbox" name="readOnly" value="1"> ${esc(ui.t("settings.tokens.readOnlyCheck"))}</label>
      </div>
      <label>${esc(ui.t("settings.tokens.workspaces"))} <select name="workspaceIds" multiple size="${Math.min(6, Math.max(2, workspaces.length))}">${workspaces.map((workspace) => `<option value="${esc(workspace.id)}">${esc(workspace.name)}</option>`).join("")}</select></label>
      <div><button type="submit">${esc(ui.t("settings.tokens.create"))}</button></div>
    </form>` : `<p class="muted">${esc(ui.t("settings.tokens.denied"))}</p>`}
  </section>`;
}

export function playbooksSettings(
  ui: Ui,
  overrides: PlaybookOverride[],
  workspaces: Workspace[],
  canManage: boolean,
  billingEnabled = true,
): string {
  const wsNames = new Map(workspaces.map((w) => [w.id, w.name]));
  const rows = overrides
    .map((item) => {
      const scope = item.workspaceId ? (wsNames.get(item.workspaceId) ?? item.workspaceId) : ui.t("settings.playbooks.orgScope");
      const statusLabel = item.status === "active"
        ? ui.t("settings.playbooks.active")
        : item.status === "superseded"
          ? ui.t("settings.playbooks.superseded")
          : ui.t("settings.playbooks.rolledBack");
      const statusClass = item.status === "active" ? "pill" : "pill pill-muted";
      let action = "";
      if (canManage) {
        if (item.status === "active") {
          action = `<form method="post" action="/app/settings/playbooks/reset" class="inline-form">${hiddenCsrf()}<input type="hidden" name="playbookName" value="${esc(item.playbookName)}"><input type="hidden" name="locale" value="${esc(item.locale)}"><input type="hidden" name="workspaceId" value="${esc(item.workspaceId ?? "")}"><button class="secondary danger sm" type="submit">${esc(ui.t("settings.playbooks.reset"))}</button></form>`;
        } else {
          action = `<form method="post" action="/app/settings/playbooks/${encodeURIComponent(item.id)}/rollback" class="inline-form">${hiddenCsrf()}<button class="secondary sm" type="submit">${esc(ui.t("settings.playbooks.rollback"))}</button></form>`;
        }
      }
      return `<tr>
        <td><code>${esc(item.playbookName)}</code> <span class="muted">(${esc(item.locale)} · v${item.version})</span><div class="muted">${esc(scope)}</div></td>
        <td><span class="${statusClass}">${esc(statusLabel)}</span></td>
        <td><div>${esc(item.evidenceSummary)}</div><details><summary>${esc(ui.t("settings.playbooks.viewAddendum"))}</summary><pre>${esc(item.addendum)}</pre></details></td>
        <td class="nowrap muted">${esc(when(item.createdAt, ui.locale))}</td>
        <td class="col-action">${action}</td>
      </tr>`;
    })
    .join("");
  return `<section class="panel">
    ${head(ui.t("settings.playbooks.title"), ui.t("settings.playbooks.lede"))}
    ${settingsNav(ui, "playbooks", billingEnabled)}
    <div class="table-wrap"><table>
      <thead><tr>
        <th>${esc(ui.t("settings.playbooks.col.playbook"))}</th>
        <th>${esc(ui.t("settings.playbooks.col.status"))}</th>
        <th>${esc(ui.t("settings.playbooks.col.evidence"))}</th>
        <th>${esc(ui.t("settings.playbooks.col.updated"))}</th>
        <th class="col-action">${esc(ui.t("settings.tokens.col.action"))}</th>
      </tr></thead>
      <tbody>${rows || `<tr><td colspan="5" class="empty">${esc(ui.t("settings.playbooks.empty"))}</td></tr>`}</tbody>
    </table></div>
  </section>`;
}

export function billingSettings(ui: Ui, billing: BillingOverview, selectedPlan?: "pro" | "team"): string {
  const stripe = billing.adapter.mode === "stripe_test";
  const waffo = billing.adapter.waffo;
  const external = stripe || waffo;
  const onStripe = billing.billingCustomer.provider === "stripe";
  const onWaffo = billing.billingCustomer.provider === "waffo";
  // A customer with a paid, non-canceled subscription on one provider cannot start checkout on the other.
  const paidOn = (provider: "stripe" | "waffo") =>
    billing.billingCustomer.provider === provider && billing.plan.code !== "free" && billing.subscription.status !== "canceled";
  const adapterCopy = billing.adapter.liveKeysIgnored
    ? ui.t("settings.billing.live")
    : external
      ? [stripe ? ui.t("settings.billing.stripe") : "", waffo ? ui.t("settings.billing.waffo") : ""].filter(Boolean).join(" ")
      : ui.t("settings.billing.local");
  const isCanceled = billing.subscription.status === "canceled";
  const currentCode = billing.plan.code;
  const planButton = (action: string, code: "free" | "pro" | "team", label: string, cls = "") =>
    `<form method="post" action="${action}" class="inline-form">${hiddenCsrf()}<input type="hidden" name="planCode" value="${code}"><button class="${cls}" type="submit">${esc(label)}</button></form>`;
  const checkoutButtons = (action: string) =>
    `<div class="actions">${planButton(action, "pro", ui.t("settings.billing.upgradePro"), selectedPlan === "team" ? "secondary" : "")}${planButton(action, "team", ui.t("settings.billing.upgradeTeam"), selectedPlan === "team" ? "" : "secondary")}</div>`;
  const withProviderHeading = (provider: string, body: string) =>
    stripe && waffo ? `<p class="muted">${esc(ui.t("settings.billing.payWith", { provider }))}</p>${body}` : body;
  const checkout = [
    stripe && !paidOn("waffo") && !paidOn("stripe") ? withProviderHeading("Stripe", checkoutButtons("/app/settings/billing/checkout")) : "",
    waffo && !paidOn("stripe") && !paidOn("waffo") ? withProviderHeading("Waffo", checkoutButtons("/app/settings/billing/waffo/checkout")) : "",
  ].join("");
  const portalForm = (action: string, note: "settings.billing.portalNote" | "settings.billing.waffoPortalNote") =>
    `<form method="post" action="${action}">${hiddenCsrf()}<button type="submit">${esc(ui.t("settings.billing.portal"))}</button></form><p class="muted">${esc(ui.t(note))}</p>`;
  const portal = [
    stripe && onStripe ? portalForm("/app/settings/billing/portal", "settings.billing.portalNote") : "",
    waffo && onWaffo ? portalForm("/app/settings/billing/waffo/portal", "settings.billing.waffoPortalNote") : "",
  ].join("");
  const localActions: string[] = [];
  if (!external) {
    if (currentCode === "free" || isCanceled) {
      localActions.push(planButton("/app/settings/billing/plan", "pro", ui.t("settings.billing.upgradePro"), selectedPlan === "team" ? "secondary" : ""));
      localActions.push(planButton("/app/settings/billing/plan", "team", ui.t("settings.billing.upgradeTeam"), selectedPlan === "team" ? "" : "secondary"));
    } else if (currentCode === "pro") {
      localActions.push(planButton("/app/settings/billing/plan", "team", ui.t("settings.billing.upgradeTeam")));
      localActions.push(planButton("/app/settings/billing/plan", "free", ui.t("settings.billing.cancelPlan"), "secondary danger"));
    } else if (currentCode === "team") {
      localActions.push(planButton("/app/settings/billing/plan", "pro", ui.t("settings.billing.downgradePro"), "secondary"));
      localActions.push(planButton("/app/settings/billing/plan", "free", ui.t("settings.billing.cancelPlan"), "secondary danger"));
    }
  }
  const localForm = external
    ? ""
    : `<div class="actions">${localActions.join("")}</div>
      <p class="muted">${esc(ui.t("settings.billing.downgrade"))}</p>`;
  const grace = billing.subscription.graceUntil ? ui.t("settings.billing.grace", { date: billing.subscription.graceUntil }) : "";
  return `<section class="panel">
    ${head(ui.t("settings.billing.title"), ui.t("settings.billing.lede"))}
    ${settingsNav(ui, "billing")}
    <dl class="facts">
      <div><dt>${esc(ui.t("settings.plan"))}</dt><dd>${esc(billing.plan.name)} · ${esc(billing.plan.currency)} ${(billing.plan.priceCents / 100).toFixed(2)}</dd></div>
      <div><dt>${esc(ui.t("settings.billing.status"))}</dt><dd>${esc(enumLabel(ui.locale, "subscription", billing.subscription.status))}${esc(grace)}</dd></div>
      <div><dt>${esc(ui.t("settings.usage"))}</dt><dd>${esc(usageLine(ui, billing))}</dd></div>
      <div><dt>${esc(ui.t("settings.billing.adapter"))}</dt><dd>${esc(billing.adapter.label)}</dd></div>
      <div><dt>${esc(ui.t("settings.billing.customerId"))}</dt><dd><code>${esc(billing.billingCustomer.providerCustomerId)}</code></dd></div>
    </dl>
    <p><a href="${esc(ui.href("/pricing"))}">${esc(ui.t("product.pricing.link"))}</a></p>
    <p>${esc(adapterCopy)}</p>
    ${selectedPlan ? `<p><strong>${esc(ui.t("pricing.selected", { plan: selectedPlan === "pro" ? "Pro" : "Team" }))}</strong></p>` : ""}
    ${localForm}
    ${checkout}
    ${portal}
    <h2>${esc(ui.t("settings.billing.invoices"))}</h2>
    ${billing.invoices.length ? `<ul class="plain">${billing.invoices.map((invoice) => `<li>${esc(when(invoice.issuedAt, ui.locale))} · ${esc(invoice.currency)} ${(invoice.amountCents / 100).toFixed(2)} · ${esc(enumLabel(ui.locale, "invoice", invoice.status))}</li>`).join("")}</ul>` : empty(ui.t("settings.billing.noInvoices"))}
  </section>`;
}

export function tokenPage(ui: Ui, token: string, billingEnabled = true): string {
  const copyLabel = ui.t("settings.tokens.copy");
  const copiedLabel = ui.t("settings.tokens.copied");
  return `<section class="panel narrow">
    ${settingsNav(ui, "tokens", billingEnabled)}
    <h1>${esc(ui.t("settings.tokens.onceTitle"))}</h1>
    <div class="token-box">
      <code id="new-api-key">${esc(token)}</code>
      <button type="button" class="sm" id="copy-api-key" data-copy="${esc(copyLabel)}" data-copied="${esc(copiedLabel)}">${esc(copyLabel)}</button>
    </div>
    <p class="muted">${esc(ui.t("settings.tokens.onceBody"))}</p>
    <p><a class="button secondary sm" href="/app/settings/tokens">${esc(ui.t("settings.tokens.back"))}</a></p>
    <script>
      (function () {
        var btn = document.getElementById("copy-api-key");
        var el = document.getElementById("new-api-key");
        if (!btn || !el) return;
        btn.addEventListener("click", function () {
          var text = el.textContent || "";
          var done = function () {
            btn.textContent = btn.getAttribute("data-copied") || "Copied";
            setTimeout(function () { btn.textContent = btn.getAttribute("data-copy") || "Copy"; }, 1800);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done);
          } else {
            var ta = document.createElement("textarea");
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
            done();
          }
        });
      })();
    </script>
  </section>`;
}

function logList(ui: Ui, logs: WorkLog[]): string {
  if (!logs.length) return empty(ui.t("today.log.empty"));
  return `<ul class="plain">${logs
    .map((log) => `<li><strong>${esc(log.authorLabel)}</strong> <span class="muted">${esc(when(log.createdAt, ui.locale))}</span><br>${esc(log.body)}</li>`)
    .join("")}</ul>`;
}

function activityList(ui: Ui, items: Activity[]): string {
  if (!items.length) return empty(ui.t("resource.activity.empty"));
  return `<ul class="plain">${items
    .map((item) => `<li><code>${esc(item.action)}</code> ${esc(item.entityType)} <span class="muted">${esc(when(item.createdAt, ui.locale))} · ${esc(item.actorLabel)}</span></li>`)
    .join("")}</ul>`;
}

const FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%2317382c'/%3E%3Cpath d='M9 23V9h5.2c2.8 0 4.5 1.5 4.5 3.8 0 1.6-.8 2.8-2.2 3.4L20 23h-3.4l-3-6.2H12V23H9zm3-9h2c1.2 0 1.9-.6 1.9-1.5S15.2 11 14 11h-2v3z' fill='%23f4efe6'/%3E%3C/svg%3E";

const APP_CSS = `
:root {
  color-scheme: light;
  --ink: #0f172a;
  --ink-2: #334155;
  --muted: #64748b;
  --line: #e2e8f0;
  --line-soft: #f1f5f9;
  --paper: #f8fafc;
  --card: #ffffff;
  --forest: #0f5132;
  --forest-2: #0a3622;
  --forest-soft: #ecfdf5;
  --sidebar: #ffffff;
  --side-ink: #0f172a;
  --side-muted: #64748b;
  --accent: #10b981;
  --danger: #dc2626;
  --danger-soft: #fef2f2;
  --focus: #0f5132;
  --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.04);
  --shadow: 0 1px 3px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04);
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  color: var(--ink);
  background: var(--paper);
  -webkit-font-smoothing: antialiased;
}
html[lang="zh-CN"] body { line-height: 1.62; }
a { color: var(--forest); text-decoration: none; }
a:hover { text-decoration: underline; }
h1, h2 { font-weight: 650; letter-spacing: -0.02em; color: var(--ink); }
h1 { font-size: 1.32rem; margin: 0; line-height: 1.3; }
h2 { font-size: 1rem; margin: 1.35rem 0 0.55rem; }
.skip { position: absolute; left: 12px; top: -48px; background: white; padding: 8px 12px; border-radius: 8px; box-shadow: var(--shadow); z-index: 10; }
.skip:focus { top: 12px; }
.shell { display: grid; grid-template-columns: 256px minmax(0, 1fr); min-height: 100vh; }
aside {
  background: var(--sidebar);
  color: var(--side-ink);
  border-right: 1px solid var(--line);
  padding: 20px 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  position: sticky;
  top: 0;
  height: 100vh;
  overflow-y: auto;
}
.wordmark {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink);
  text-decoration: none;
  font-weight: 700;
  font-size: 1.08rem;
  letter-spacing: -0.02em;
  padding: 4px 6px;
}
.wordmark:hover { text-decoration: none; }
.wordmark::before {
  content: "";
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: var(--forest);
  box-shadow: 0 0 0 3px var(--forest-soft);
}
.who, .context-line span, .muted { color: var(--muted); font-size: 0.88rem; }
aside .who { margin: -8px 0 0; padding: 0 6px; font-size: 0.84rem; }
aside nav { display: flex; flex-direction: column; gap: 3px; }
aside nav a {
  color: var(--ink-2);
  text-decoration: none;
  padding: 9px 12px;
  border-radius: 9px;
  font-weight: 500;
  font-size: 0.92rem;
  display: flex;
  justify-content: space-between;
  align-items: center;
  transition: background 0.12s ease, color 0.12s ease;
}
aside nav a:hover { background: var(--line-soft); color: var(--ink); text-decoration: none; }
aside nav a[aria-current="page"] { background: var(--forest-soft); color: var(--forest); font-weight: 600; }
.badge { background: var(--forest); color: white; border-radius: 999px; min-width: 1.4rem; text-align: center; font-size: 0.76rem; padding: 0 6px; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.context { background: var(--paper); border: 1px solid var(--line); border-radius: 11px; padding: 10px; display: grid; gap: 8px; }
.context label { display: grid; gap: 4px; font-size: 0.75rem; font-weight: 600; color: var(--muted); letter-spacing: 0.03em; }
.context select, .signout { width: 100%; }
.context select { background: white; color: var(--ink); border: 1px solid var(--line); border-radius: 7px; padding: 6px 8px; font-size: 0.86rem; }
.context button { width: 100%; padding: 6px 10px; font-size: 0.84rem; background: white; color: var(--ink-2); border: 1px solid var(--line); }
.context button:hover { background: var(--line-soft); color: var(--ink); }
.signout { margin-top: auto; }
.signout button { width: 100%; }
.content { min-width: 0; max-width: 1160px; padding: 24px 36px 72px; }
.context-line {
  margin: 0 0 18px;
  padding: 8px 14px;
  background: white;
  border: 1px solid var(--line);
  border-radius: 10px;
  font-size: 0.86rem;
  font-weight: 500;
  color: var(--ink-2);
  box-shadow: var(--shadow-sm);
}
.page-head { display: flex; justify-content: space-between; gap: 16px; align-items: center; margin-bottom: 18px; }
.page-head p { margin: 4px 0 0; color: var(--muted); font-size: 0.92rem; max-width: 48rem; }
.panel {
  min-width: 0;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 22px 24px;
  margin: 0 0 18px;
  box-shadow: var(--shadow);
}
.narrow { max-width: 720px; }
.split { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
.table-wrap { max-width: 100%; overflow-x: auto; border: 1px solid var(--line); border-radius: 10px; margin: 12px 0; }
table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
th, td { text-align: left; vertical-align: middle; padding: 11px 14px; border-bottom: 1px solid var(--line-soft); }
tbody tr:last-child td { border-bottom: 0; }
tbody tr:hover { background: #fafcff; }
th { background: var(--paper); font-size: 0.76rem; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--muted); white-space: nowrap; border-bottom: 1px solid var(--line); }
td { overflow-wrap: break-word; }
.nowrap { white-space: nowrap; }
.col-action { text-align: right; white-space: nowrap; width: 1%; }
.inline-form { display: inline; margin: 0; }
.key-hint {
  display: inline-block;
  background: var(--paper);
  border: 1px solid var(--line);
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 0.84rem;
  color: var(--ink-2);
}
.token-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 12px 14px;
  margin: 14px 0;
}
.token-box code { overflow-wrap: anywhere; font-weight: 600; color: var(--ink); }
.token-form { margin-top: 22px; padding-top: 18px; border-top: 1px solid var(--line); max-width: 560px; }
.pill { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 0.78rem; font-weight: 500; }
.pill-muted { background: var(--line-soft); color: var(--muted); }
.stack, .filters { display: flex; gap: 12px; flex-wrap: wrap; align-items: end; }
.stack { display: grid; gap: 14px; }
label { display: grid; gap: 5px; font-size: 0.88rem; font-weight: 500; color: var(--ink-2); }
.filters label, .row > label { flex: 1 1 160px; }
.row { display: flex; gap: 14px; flex-wrap: wrap; }
input, select, textarea, button { font: inherit; color: inherit; }
input, select, textarea {
  width: 100%;
  padding: 8px 11px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: white;
  color: var(--ink);
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}
input:focus, select:focus, textarea:focus { border-color: var(--forest); box-shadow: 0 0 0 3px rgba(15, 81, 50, 0.1); outline: none; }
textarea { min-height: 92px; }
button, .button {
  background: var(--forest);
  color: white;
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 8px 15px;
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: background 0.12s ease, border-color 0.12s ease;
}
button:hover, .button:hover { background: var(--forest-2); color: white; text-decoration: none; }
button.sm, .button.sm { padding: 5px 11px; font-size: 0.82rem; }
button.secondary, .button.secondary { background: white; color: var(--ink-2); border: 1px solid var(--line); }
button.secondary:hover, .button.secondary:hover { background: var(--paper); color: var(--ink); border-color: #cbd5e1; }
button.danger.secondary { color: var(--danger); border-color: #fecaca; }
button.danger.secondary:hover { background: var(--danger-soft); border-color: #fca5a5; color: var(--danger); }
button.ghost { background: transparent; color: var(--muted); border: 1px solid var(--line); }
button.ghost:hover { background: var(--line-soft); color: var(--ink); }
.actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.check { display: flex; gap: 8px; align-items: center; font-weight: 500; }
.check input { width: auto; }
.notice { background: var(--forest-soft); color: var(--forest); border: 1px solid #a7f3d0; padding: 10px 14px; border-radius: 10px; font-size: 0.9rem; margin: 0 0 14px; }
.error { background: var(--danger-soft); color: var(--danger); border: 1px solid #fecaca; padding: 10px 14px; border-radius: 10px; font-size: 0.9rem; margin: 0 0 14px; }
.banner { background: #fffbeb; color: #92400e; border: 1px solid #fde68a; padding: 10px 14px; border-radius: 10px; font-size: 0.9rem; margin: 0 0 14px; }
.facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 20px; margin: 0 0 14px; }
.facts div { background: var(--paper); border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; }
.facts dt { color: var(--muted); font-size: 0.75rem; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
.facts dd { margin: 4px 0 0; font-weight: 600; color: var(--ink); }
.subnav {
  display: inline-flex;
  gap: 4px;
  flex-wrap: wrap;
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 4px;
  margin: 0 0 18px;
}
.subnav a { padding: 6px 12px; border-radius: 7px; font-size: 0.86rem; font-weight: 500; color: var(--muted); text-decoration: none; }
.subnav a:hover { color: var(--ink); text-decoration: none; }
.subnav a[aria-current="page"] { background: white; color: var(--ink); font-weight: 600; box-shadow: var(--shadow-sm); }
.plain { list-style: none; padding: 0; margin: 8px 0; display: grid; gap: 8px; }
.plain li { padding: 10px 12px; background: var(--paper); border: 1px solid var(--line-soft); border-radius: 9px; font-size: 0.9rem; }
.reasons { margin: 0; padding-left: 18px; }
.empty { color: var(--muted); font-size: 0.9rem; }
.gates { display: grid; gap: 6px; }
.gates form, .actions form { margin: 0; }
pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.86em; }
pre { white-space: pre-wrap; margin: 0; }
.solo { width: min(560px, calc(100% - 32px)); margin: 56px auto; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
@media (max-width: 860px) {
  .shell { grid-template-columns: minmax(0, 1fr); }
  aside { position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--line); padding: 14px 16px; gap: 10px; }
  .split, .facts { grid-template-columns: 1fr; }
  aside, .content, .panel { max-width: 100%; }
  aside nav { flex-direction: row; max-width: 100%; overflow-x: auto; gap: 6px; padding-bottom: 2px; }
  aside nav a { white-space: nowrap; padding: 7px 10px; }
  .content { padding: 16px 14px 48px; }
  .panel { padding: 16px; border-radius: 12px; }
  .context-line, .page-head p { overflow-wrap: anywhere; }
  .page-head { flex-direction: column; align-items: start; gap: 10px; }
  .token-box { flex-direction: column; align-items: stretch; }
  .subnav { width: 100%; overflow-x: auto; flex-wrap: nowrap; }
  .subnav a { white-space: nowrap; }
}
`;
