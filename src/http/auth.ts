import { createUi, LOCALE_SPEC, LOCALES, localizedHref, localizeMessage, type Locale } from "../i18n/index.js";
import { COMMUNITY_EDITION_URL, GITHUB_ICON_SVG, SITE_ICON_HREF } from "./brand.js";
import { esc } from "./escape.js";

export function communityHomePage(
  locale: Locale,
  options: { origin: string; signedIn: boolean },
): string {
  const spec = LOCALE_SPEC[locale];
  const zh = locale === "zh";
  const ui = createUi(locale);
  const mcpUrl = `${options.origin}/mcp`;
  const languages = LOCALES.map((loc) => {
    const item = LOCALE_SPEC[loc];
    const current = loc === locale ? ` aria-current="true"` : "";
    return `<a href="${esc(localizedHref(loc, "/"))}" hreflang="${item.hreflang}" lang="${item.htmlLang}"${current}>${esc(item.name)}</a>`;
  }).join("");
  const primaryCta = options.signedIn
    ? `<a class="btn" href="/app">${esc(ui.t("nav.openApp"))}</a>`
    : `<a class="btn" href="${esc(localizedHref(locale, "/signup"))}">${esc(zh ? "创建管理员账号" : "Create owner account")}</a><a class="btn secondary" href="${esc(localizedHref(locale, "/login"))}">${esc(ui.t("nav.signin"))}</a>`;
  const githubIcon = `<a class="icon-link" href="${esc(COMMUNITY_EDITION_URL)}" rel="noopener" aria-label="${esc(ui.t("github.community"))}" title="${esc(ui.t("github.community"))}">${GITHUB_ICON_SVG}</a>`;

  const copy = zh
    ? {
        title: "Backlinks Hub 社区版 · 自托管 AI Agent 外链工作台",
        eyebrow: "社区版 · 自托管开源",
        h1: "给你的 AI Agent 一套本地可托管的外链工作台",
        lede: "单组织、无限额、默认 SQLite（支持 PostgreSQL）。你在网页端创建账号与 API Key，Agent 通过 MCP 实时获取外链指南并自主完成建档、选站、提交与成果回写。",
        capTitle: "核心能力",
        caps: [
          ["统一外链资源库", "集中记录目录站与外链资源的分类、费用、核验依据与状态，支持按工作区隔离或组织共享。"],
          ["每日优先候选队列", "按产品分类别名、预算、follow 偏好、质量分与历史提交自动排序，给出清晰推荐理由。"],
          ["可自进化的 MCP 外链指南", "内置建档、发现、核验、提交、复查与复盘指南，经 MCP 实时下发；支持基于真实提交成败迭代专属补丁并随时一键回滚。"],
          ["可追溯成果台账", "沉淀提交回执、上线 URL、实测 rel 属性、外站付费记录与工作日志，换 Agent 也能无缝接续。"],
        ],
        mcpTitle: "3 步接入你的 AI Agent（MCP）",
        steps: [
          "1. 登录工作台，在「设置 → API 令牌」签发一枚限定工作区的 API Key（bhk_…）。",
          "2. 在你的 MCP 客户端中添加本实例的 Streamable HTTP 端点（支持 Claude Code、Cursor 等）：",
          "3. 让 Agent 先调用 accounts_list 或 library_search 验证连通，再调用 sop_list / sop_get 实时读取指南开始工作。",
        ],
        stdioNote: "也支持本机 stdio 模式：HUB_TOKEN=bhk_… npm run mcp",
      }
    : {
        title: "Backlinks Hub Community Edition · Self-Hosted AI Agent Workbench",
        eyebrow: "Community Edition · Self-Hosted",
        h1: "A self-hosted backlink workbench for your AI agents",
        lede: "Single-organization, unmetered, SQLite by default (PostgreSQL supported). Issue scoped API keys in the web app, then let your agent load live playbooks over MCP to vet directories, submit listings, and log outcomes.",
        capTitle: "Core capabilities",
        caps: [
          ["Unified resource library", "Track directories and backlink resources with categories, pricing, evidence, and status—shared across the organization or private to a workspace."],
          ["Explainable daily queue", "Rank eligible sites by category fit, budget, follow preference, quality, freshness, and past submissions with transparent reasons."],
          ["Self-evolving MCP playbooks", "Built-in playbooks served live via sop_list and sop_get—plus outcome-driven org/workspace addenda with full version history and one-click rollback."],
          ["Verifiable outreach ledger", "Preserve submission receipts, live URLs, observed rel attributes, external fees, and work logs for effortless continuity across agents."],
        ],
        mcpTitle: "Connect your AI agent over MCP in 3 steps",
        steps: [
          "1. Sign in and create a workspace-scoped API key (bhk_…) under Settings → API tokens.",
          "2. Add this instance’s Streamable HTTP MCP endpoint to your agent client:",
          "3. Run a read-only check (accounts_list or library_search), then call sop_list / sop_get to load the live playbooks.",
        ],
        stdioNote: "Local stdio mode is also supported: HUB_TOKEN=bhk_… npm run mcp",
      };

  const mcpConfig = JSON.stringify(
    {
      mcpServers: {
        "backlinks-hub": {
          url: mcpUrl,
          headers: { Authorization: "Bearer bhk_…" },
        },
      },
    },
    null,
    2,
  );

  return `<!DOCTYPE html>
<html lang="${spec.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <link rel="icon" href="${SITE_ICON_HREF}">
  <title>${esc(copy.title)}</title>
  <style>${COMMUNITY_AUTH_CSS}${COMMUNITY_HOME_CSS}</style>
</head>
<body>
  <header class="home-header">
    <span class="brand">Backlinks Hub</span>
    <div class="header-right">
      <nav class="lang" aria-label="${esc(ui.t("nav.language"))}">${languages}</nav>
      ${githubIcon}
      ${options.signedIn ? `<a class="btn sm" href="/app">${esc(ui.t("nav.openApp"))}</a>` : `<a href="${esc(localizedHref(locale, "/login"))}">${esc(ui.t("nav.signin"))}</a>`}
    </div>
  </header>
  <main class="home-main">
    <section class="hero-box">
      <p class="eyebrow">${esc(copy.eyebrow)}</p>
      <h1>${esc(copy.h1)}</h1>
      <p class="lede">${esc(copy.lede)}</p>
      <div class="cta-row">${primaryCta}</div>
    </section>
    <section class="section">
      <h2>${esc(copy.capTitle)}</h2>
      <div class="grid">
        ${copy.caps.map(([heading, body]) => `<article class="tile"><h3>${esc(heading)}</h3><p>${esc(body)}</p></article>`).join("")}
      </div>
    </section>
    <section class="section">
      <h2>${esc(copy.mcpTitle)}</h2>
      <ol class="steps">
        <li>${esc(copy.steps[0])}</li>
        <li>${esc(copy.steps[1])}
          <pre><code>${esc(mcpConfig)}</code></pre>
        </li>
        <li>${esc(copy.steps[2])}</li>
      </ol>
      <p class="muted">${esc(copy.stdioNote)}</p>
    </section>
  </main>
  <footer class="home-footer">
    <nav aria-label="${esc(ui.t("nav.footer"))}">${githubIcon}</nav>
  </footer>
</body>
</html>`;
}

export function communityAuthPage(
  mode: "login" | "signup",
  locale: Locale = "en",
  error?: string,
  options: { invitationToken?: string } = {},
): string {
  const ui = createUi(locale);
  const spec = LOCALE_SPEC[locale];
  const signup = mode === "signup";
  const acceptingInvitation = options.invitationToken !== undefined;
  const copy = acceptingInvitation ? "auth.invitation" : signup ? "auth.signup" : "auth.login";
  const title = ui.t(`${copy}.title`);
  const lede = ui.t(`${copy}.lede`);
  const path = acceptingInvitation ? "/accept-invitation" : signup ? "/signup" : "/login";
  const languages = LOCALES.map((loc) => {
    const item = LOCALE_SPEC[loc];
    const current = loc === locale ? ` aria-current="true"` : "";
    return `<a href="${esc(localizedHref(loc, path))}" hreflang="${item.hreflang}" lang="${item.htmlLang}"${current}>${esc(item.name)}</a>`;
  }).join("");

  return `<!DOCTYPE html>
<html lang="${spec.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <link rel="icon" href="${SITE_ICON_HREF}">
  <title>${esc(title)} · Backlinks Hub</title>
  <style>${COMMUNITY_AUTH_CSS}</style>
</head>
<body>
  <header class="top">
    <span class="brand">Backlinks Hub</span>
    <nav class="lang" aria-label="${esc(ui.t("nav.language"))}">${languages}</nav>
  </header>
  <main class="card">
    <p class="eyebrow">${esc(ui.t(signup ? "auth.signup.eyebrow" : "auth.login.eyebrow"))}</p>
    <h1>${esc(title)}</h1>
    <p class="lede">${esc(lede)}</p>
    ${error ? `<p class="error" role="alert">${esc(localizeMessage(locale, error) ?? "")}</p>` : ""}
    <form class="stack" method="post" action="${esc(ui.href(path))}">
      ${signup ? `<label>${esc(ui.t("auth.field.name"))} <input name="displayName" ${acceptingInvitation ? "" : "required"} autocomplete="name"></label>` : ""}
      ${signup && !acceptingInvitation ? `<label>${esc(ui.t("auth.field.customer"))} <input name="customerName" required placeholder="Northwind Studio"></label>` : ""}
      ${acceptingInvitation ? `<input type="hidden" name="invitationToken" value="${esc(options.invitationToken)}">` : ""}
      <label>${esc(ui.t("auth.field.email"))} <input name="email" type="email" required autocomplete="username"></label>
      <label>${esc(ui.t("auth.field.password"))} <input name="password" type="password" required minlength="8" autocomplete="${signup && !acceptingInvitation ? "new-password" : "current-password"}"></label>
      <button type="submit">${esc(ui.t(acceptingInvitation ? "settings.members.inviteAccept" : signup ? "auth.signup.submit" : "auth.login.submit"))}</button>
    </form>
    ${acceptingInvitation ? "" : `<p class="muted">${ui.t(signup ? "auth.signup.switch" : "auth.login.switch", {
      link: `<a href="${esc(ui.href(signup ? "/login" : "/signup"))}">${esc(ui.t(signup ? "auth.signup.link" : "auth.login.link"))}</a>`,
    })}</p>`}
  </main>
</body>
</html>`;
}

const COMMUNITY_AUTH_CSS = `
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  background: #f8fafc;
  color: #0f172a;
  font: 14px/1.6 -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
}
a { color: #0f5132; text-decoration: none; }
a:hover { text-decoration: underline; }
.top {
  max-width: 480px;
  margin: 28px auto 0;
  padding: 0 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.brand { font-weight: 700; font-size: 1.05rem; letter-spacing: -0.02em; }
.lang { display: flex; gap: 10px; font-size: 0.85rem; }
.lang [aria-current="true"] { font-weight: 600; text-decoration: underline; }
.card {
  max-width: 480px;
  margin: 18px auto 48px;
  padding: 28px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-top: 3px solid #0f5132;
  border-radius: 12px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
}
.eyebrow { margin: 0 0 8px; font-size: 0.76rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: #0f5132; }
h1 { margin: 0; font-size: 1.45rem; font-weight: 650; letter-spacing: -0.02em; }
.lede, .muted { color: #64748b; font-size: 0.9rem; margin: 8px 0 0; }
.stack { display: grid; gap: 14px; margin: 20px 0 16px; }
label { display: grid; gap: 5px; font-size: 0.88rem; font-weight: 500; color: #334155; }
input { width: 100%; padding: 8px 11px; border: 1px solid #cbd5e1; border-radius: 8px; font: inherit; background: #fff; }
input:focus { outline: none; border-color: #0f5132; box-shadow: 0 0 0 3px rgba(15, 81, 50, 0.1); }
button {
  background: #0f5132;
  color: #fff;
  border: 0;
  border-radius: 8px;
  padding: 9px 14px;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
button:hover { background: #0a3622; }
.error { background: #fef2f2; color: #dc2626; border: 1px solid #fecaca; padding: 9px 12px; border-radius: 8px; font-size: 0.88rem; margin: 14px 0 0; }
`;

const COMMUNITY_HOME_CSS = `
.home-header, .home-main { width: min(960px, calc(100% - 32px)); margin-inline: auto; }
.home-header { display: flex; align-items: center; justify-content: space-between; padding: 18px 0; border-bottom: 1px solid #e2e8f0; gap: 16px; }
.header-right { display: flex; align-items: center; gap: 16px; }
.icon-link { display: inline-flex; color: #334155; }
.icon-link:hover { color: #0f172a; }
.icon-link svg { width: 20px; height: 20px; }
.home-footer { width: min(960px, calc(100% - 32px)); margin: 0 auto; padding: 18px 0 40px; border-top: 1px solid #e2e8f0; }
.home-footer nav { display: flex; justify-content: flex-end; align-items: center; gap: 16px; font-size: 0.88rem; }
.home-footer a { color: #334155; }
.home-main { padding: 36px 0 64px; display: grid; gap: 36px; }
.hero-box { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 32px; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05); }
.hero-box h1 { font-size: clamp(1.6rem, 3vw, 2.2rem); line-height: 1.25; }
.hero-box .lede { max-width: 62ch; font-size: 0.96rem; margin-top: 12px; }
.cta-row { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 22px; }
.btn { display: inline-flex; align-items: center; justify-content: center; background: #0f5132; color: #ffffff; border: 1px solid transparent; border-radius: 8px; padding: 9px 16px; font-weight: 600; font-size: 0.9rem; text-decoration: none; }
.btn:hover { background: #0a3622; color: #ffffff; text-decoration: none; }
.btn.secondary { background: #ffffff; color: #334155; border-color: #cbd5e1; }
.btn.secondary:hover { background: #f8fafc; color: #0f172a; }
.btn.sm { padding: 6px 12px; font-size: 0.84rem; }
.section h2 { margin: 0 0 14px; font-size: 1.2rem; font-weight: 650; }
.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.tile { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 18px 20px; }
.tile h3 { margin: 0 0 6px; font-size: 0.98rem; color: #0f172a; }
.tile p { margin: 0; color: #64748b; font-size: 0.88rem; }
.steps { margin: 0; padding-left: 1.2rem; display: grid; gap: 12px; color: #334155; font-size: 0.92rem; }
pre { margin: 10px 0 0; padding: 14px 16px; background: #0f172a; color: #e2e8f0; border-radius: 10px; overflow-x: auto; font: 0.84rem/1.55 ui-monospace, SFMono-Regular, Menlo, monospace; }
@media (max-width: 680px) {
  .grid { grid-template-columns: 1fr; }
  .hero-box { padding: 22px; }
}
`;
