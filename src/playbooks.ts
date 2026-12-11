import type { Locale } from "./i18n/index.js";

/**
 * Versioned with the code. Bump it whenever a playbook or shared rule changes, so an Agent can tell which
 * version it is following. The same content serves MCP prompts and sop_get.
 */
export const PLAYBOOK_VERSION = "1.0.0";

export const PLAYBOOK_NAMES = [
  "onboard-product",
  "discover-resources",
  "vet-resource",
  "create-candidate",
  "prepare-packet",
  "owner-handoff",
  "record-submission",
  "recheck-submissions",
  "triage-inbox",
  "write-daily-report",
  "evolve-playbooks",
] as const;
export type PlaybookName = (typeof PLAYBOOK_NAMES)[number];

export interface PlaybookSection {
  heading: string;
  items: string[];
  ordered?: boolean;
}

export interface Playbook {
  name: PlaybookName;
  title: string;
  summary: string;
  tools: string[];
  sections: PlaybookSection[];
}

export interface RuleGroup {
  heading: string;
  items: string[];
}

/** Rules every playbook assumes, grouped in workflow order. Agents must not work around them. */
export const SHARED_RULE_GROUPS: Record<Locale, RuleGroup[]> = {
  en: [
    {
      heading: "1. Account & access setup (owner in the web app)",
      items: [
        "Organization accounts, workspaces, API keys, Hub plans, and security settings are managed by the owner in the web app. Never ask for, store, or echo passwords, verification codes, or identity documents.",
      ],
    },
    {
      heading: "2. Research & external outreach (agent execution)",
      items: [
        "Checks are read-only: HTTPS only, no clicks on tracking, counter, or redirect endpoints, and no logins to other sites with the owner's accounts.",
        "External submissions, listings, and account registrations are carried out directly by the agent. Suggest that the owner confirms any listing fee above the budget they set.",
        "Stop at CAPTCHAs, login walls, bot checks that need a person, and any request that changes the owner's product site. Record the status as blocked with the blocker and the resume point, then hand off.",
      ],
    },
    {
      heading: "3. Recording & verification (workspace ledger)",
      items: [
        "Record only what you observed. submitted needs a receipt in evidenceUrl. live needs the live page in liveUrl. A queue message is never live.",
        "Write every change through the MCP tools. Do not invent status values, tool names, or fields.",
      ],
    },
  ],
  zh: [
    {
      heading: "一、账号与权限准备（人在网页端）",
      items: [
        "组织账号、工作区、订阅与 API Key 均由负责人在网页端管理；Agent 不索取、不保存也不回显密码、验证码或证件。",
      ],
    },
    {
      heading: "二、调研与站外执行（Agent 自主推进）",
      items: [
        "站点核验保持只读：仅访问 HTTPS 页面，不点击追踪、计数或跳转链接，不用负责人的个人账号登录无关站点。",
        "产品建档、策略配置、外站账号注册与目录提交由 Agent 自主完成；涉及外站付费上架且超出预算时，先请负责人确认。",
        "遇到验证码、登录墙、真人校验或需修改产品官网的情况，立即停止并标记为受阻，写明阻塞原因与恢复位置后交回负责人。",
      ],
    },
    {
      heading: "三、成果回写与验收（统一沉淀）",
      items: [
        "只记录观察到的事实：已提交须在 evidenceUrl 附回执，已上线须在 liveUrl 附可访问的条目页，排队提示不算上线。",
        "所有状态变更通过 MCP 工具写入，不编造状态值、工具名或字段。",
      ],
    },
  ],
};

export const SHARED_RULES: Record<Locale, string[]> = {
  en: SHARED_RULE_GROUPS.en.flatMap((group) => group.items),
  zh: SHARED_RULE_GROUPS.zh.flatMap((group) => group.items),
};

const playbook = (name: PlaybookName, title: string, summary: string, tools: string[], sections: PlaybookSection[]): Playbook => ({
  name,
  title,
  summary,
  tools,
  sections,
});

// Served to agents through sop_list and sop_get, as MCP prompts.
// The test suite checks that every tool named here is registered on the MCP server.
export const PLAYBOOKS: Record<PlaybookName, Record<Locale, Playbook>> = {
  "onboard-product": {
    en: playbook(
      "onboard-product",
      "Onboard a product",
      "Set up one product before any outreach: profile, outreach strategy, category boundary, readiness, and the campaign that carries the work.",
      ["product_create", "product_update", "strategy_list", "strategy_create", "campaign_list", "campaign_create", "work_log_write"],
      [
        { heading: "Use when", items: ["The owner adds a product, or an existing product has no profile, strategy, categories, or campaign yet."] },
        {
          heading: "Steps",
          ordered: true,
          items: [
            "Read the public pages. Confirm the name, one-line positioning, target audience, language and region, and whether the product is free.",
            "Create the product with product_create, or update it with product_update. Fix the brand name and domain spelling now. Changing them later breaks every link already built.",
            "Write the category boundary: what kind of product this is, and the kinds of platform it must not be submitted to. There is no structured blocklist field yet, so keep the list in the product background.",
            "Check readiness: five to ten substantive pages, a target page that matches the keyword, body text visible in server HTML, and no robots or CDN rule that blocks search or AI crawlers. If readiness fails, record the gaps and stop before outreach.",
            "List the assets and any gaps: name, short and long descriptions, logo sizes, screenshots, categories, tags, and contact address.",
            "Record the wording rules: mark derivative products as unofficial or not affiliated, and do not state unverified user counts, ratings, or rankings.",
            "Find or create an outreach strategy with strategy_list and strategy_create, setting budget, follow preference, and target categories.",
            "Find or create the campaign with campaign_list and campaign_create, using type directory_submission, link_exchange, or other.",
          ],
        },
        { heading: "Writes to Hub", items: ["Product profile (product_create, product_update). Outreach strategy (strategy_create). Campaign (campaign_create). Gaps, blocklist, and wording rules in the product background. A work log entry (work_log_write)."] },
        { heading: "Stop and hand off", items: ["Readiness fails: record the gaps and stop. A brand or domain change: confirm with the owner first."] },
        { heading: "Done when", items: ["The product has a profile, strategy, and campaign. The work log lists what is still missing."] },
      ],
    ),
    zh: playbook(
      "onboard-product",
      "接入产品",
      "在任何外链工作开始前，先建好一个产品：档案、推广策略、类目边界、就绪检查，以及承载工作的活动。",
      ["product_create", "product_update", "strategy_list", "strategy_create", "campaign_list", "campaign_create", "work_log_write"],
      [
        { heading: "适用场景", items: ["负责人新增产品，或现有产品还没有档案、策略、类目或活动。"] },
        {
          heading: "步骤",
          ordered: true,
          items: [
            "阅读产品的公开页面，确认名称、一句话定位、目标用户、语言与地区，以及是否免费。",
            "用 product_create 新建产品，或用 product_update 更新。现在就确定品牌名与域名拼写，之后改动会让已建立的所有外链失效。",
            "写下类目边界：产品属于什么类型，以及明确不能投的平台类型。目前没有结构化的禁投字段，禁投清单写在产品背景里。",
            "检查就绪度：5 到 10 个有实质内容的页面，目标页与目标词对应，正文在服务端 HTML 中可见，robots 与 CDN 规则没有挡住搜索或 AI 爬虫。就绪度不过关时，记录缺口并在开始外链前停下。",
            "列出素材及缺口：名称、短描述与长描述、各尺寸 Logo、截图、分类、标签、联系方式。",
            "记录措辞规则：衍生产品标注 unofficial 或 not affiliated，不写未核实的用户数、评分或排名。",
            "用 strategy_list 查找现有策略，没有则用 strategy_create 按预算、follow 偏好与目标分类新建推广策略。",
            "用 campaign_list 查找活动，没有则用 campaign_create 新建，类型选 directory_submission、link_exchange 或 other。",
          ],
        },
        { heading: "写入 Hub", items: ["产品档案（product_create、product_update）。推广策略（strategy_create）。活动（campaign_create）。缺口、禁投清单与措辞规则写入产品背景。工作日志（work_log_write）。"] },
        { heading: "停止并交回", items: ["就绪度不过关：记录缺口并停止。品牌或域名要改：先与负责人确认。"] },
        { heading: "完成标准", items: ["产品有档案，推广策略与活动已存在，工作日志列出仍缺的内容。"] },
      ],
    ),
  },
  "discover-resources": {
    en: playbook(
      "discover-resources",
      "Discover resources",
      "Find new candidate sites from several independent sources and log every lead with where it came from. Leads are not recommendations.",
      ["library_search", "work_log_write"],
      [
        { heading: "Use when", items: ["The owner asks for new directories, or a campaign needs more candidates."] },
        {
          heading: "Steps",
          ordered: true,
          items: [
            "Read the product profile and its blocklist. Run library_search first, so that known domains are not searched again.",
            "Collect leads from several sources. Record the source of each lead: the listing site's own listed-on, featured, or press pages; referring domains of similar products from a public backlink tool; sites that link to a known directory; search operators for comment-style blogs.",
            "Group sites by operator only when the evidence supports it. A shared template, nameservers, analytics IDs, or footer links point to one network. A shared registrar alone proves nothing.",
            "Stop at CAPTCHAs, login walls, and rate limits. Note the blocker, stop that source, and continue with the others. Do not register or pay to see more.",
            "Keep the leads for create-candidate. Do not write them to the library here.",
          ],
        },
        { heading: "Writes to Hub", items: ["One work log entry per sweep: each lead, its source, and the blockers. No library writes. create-candidate does that."] },
        { heading: "Done when", items: ["Every lead has a source, and the sweep is logged with its blockers."] },
      ],
    ),
    zh: playbook(
      "discover-resources",
      "发现资源",
      "从多个独立来源找到新的候选站，并记录每条线索的来源。线索不等于推荐。",
      ["library_search", "work_log_write"],
      [
        { heading: "适用场景", items: ["负责人需要新的目录站，或活动需要更多候选。"] },
        {
          heading: "步骤",
          ordered: true,
          items: [
            "阅读产品档案和禁投清单。先用 library_search 查询，避免重复调研已知域名。",
            "从多个来源收集线索，并记录每条线索的来源：站方自己的 listed-on、featured 或 press 页面；公开反链工具中同类产品的引荐域名；链接到已知目录的站点；面向评论类博客的搜索语法。",
            "只有证据支持时才把站点归为同一运营者。同模板、同 NS、统计 ID 或页脚互链指向同一网络。仅同一注册商不能证明什么。",
            "遇到验证码、登录墙和限流时，记录阻碍，停止该来源，继续其他来源。不为看到更多而注册或付费。",
            "线索交给 create-candidate。此步骤不写入资源库。",
          ],
        },
        { heading: "写入 Hub", items: ["每次搜寻一条工作日志：每条线索、其来源与阻碍。不写资源库，由 create-candidate 负责。"] },
        { heading: "完成标准", items: ["每条线索都有来源，搜寻过程与阻碍已写入工作日志。"] },
      ],
    ),
  },
  "vet-resource": {
    en: playbook(
      "vet-resource",
      "Vet a resource",
      "Decide whether a candidate is worth submitting to, using read-only evidence you can reproduce, and record the result.",
      ["library_search", "resource_update", "work_log_write"],
      [
        { heading: "Use when", items: ["A candidate needs a go or no-go decision before anything is prepared for it."] },
        {
          heading: "Steps",
          ordered: true,
          items: [
            "Answer five questions first: how the link is placed (form, email, badge, exchange, comment), the site type, language and region, whether registration or review is needed, and who publishes the listing.",
            "Read the submission page and FAQ. Note queues, paid tiers, and badge or backlink requirements. A queue position is not a backlink.",
            "Sample two to four real detail pages, not the sponsor or home page. Read the rel on every link to the target domain. No nofollow, sponsored, or ugc means dofollow. All nofollow means nofollow. A mix means mixed. Nothing found means unknown.",
            "Check how the link is built: direct, a /go or /visit redirect, a short link (302), or JavaScript rendering. Redirect links are not direct dofollow. If the static HTML has no link, record that the link is not visible. Do not record it as nofollow.",
            "Check the meta robots on the detail page. noindex means low SEO value even when the link is dofollow.",
            "Run the spam gate. Reject, or hold, when any of these apply: the domain was registered less than 90 days ago; three or more sites share one template and nameserver (treat them as a network and do not submit one by one); a backlink tool flags spam; high authority with near-zero organic traffic (treat as referral only); the listing is auto-generated (never claim it).",
            "Read cost from the public pricing. Record each tier's price and billing period. Record unknown rather than guessing free. Record authority and traffic figures side by side with source, date, and method (self-reported, third party, or measured). When they conflict, do not average them.",
            "Grade the site. A: dofollow, listing indexed, real traffic, sane outbound links; draft first. B: dofollow but needs registration, a queue, or has moderate traffic; the main work. C: nofollow or ugc, but indexed and real; low-cost. D: not indexed, a fake link, spam, or far more outbound than inbound links; not suitable.",
            "Write one evidence line using the template below, set the fields with resource_update, and add later findings with appendNotes.",
          ],
        },
        {
          heading: "Evidence template",
          items: [
            "<date, time, timezone>, <method: https read-only, browser, or email>: <what was observed>. Sample: <pages checked>. rel: <verbatim>. robots: <verbatim>. Limits: <what could not be seen, and any vendor claim marked as a claim>.",
          ],
        },
        {
          heading: "Writes to Hub",
          items: [
            "resource_update: evidence, confidence, costModel, followType, categories, lastVerifiedAt (the real check date, with timezone). status becomes rejected when a gate fails, and the gate is named in appendNotes. A passing resource can move to active only after every field above is set.",
            "work_log_write: the grade and the reason.",
          ],
        },
        { heading: "Stop and hand off", items: ["Bot wall, login wall, or CAPTCHA: record 'not visible from this machine'. Do not conclude from it, and do not reject for it."] },
        { heading: "Done when", items: ["The resource has dated evidence, a grade, cost, and follow type. Every gate failure is recorded with the gate named."] },
      ],
    ),
    zh: playbook(
      "vet-resource",
      "评估资源",
      "用可复现的只读证据判断候选站值不值得投，并记录结论。",
      ["library_search", "resource_update", "work_log_write"],
      [
        { heading: "适用场景", items: ["候选站在准备任何提交内容之前，需要一个去或不去的结论。"] },
        {
          heading: "步骤",
          ordered: true,
          items: [
            "先回答五个问题：链接如何放置（表单、邮件、徽章、互换、评论）；站点类型；语言与地区；是否需要注册或审核；发布者是谁。",
            "阅读提交页面和 FAQ。记录排队、付费档和徽章或回链要求。排队位置不是外链。",
            "抽查 2 到 4 个真实详情页，不抽赞助位或首页。读取每个指向目标域名的链接的 rel。没有 nofollow、sponsored、ugc 即为 dofollow；全部为 nofollow 即为 nofollow；有的有有的没有为 mixed；没有抽到为 unknown。",
            "核对链接形态：直链、/go 或 /visit 中转、短链（302）或 JavaScript 渲染。中转链接不能记为直接 dofollow。静态 HTML 没有链接时，记为看不到，不要记为 nofollow。",
            "检查详情页的 meta robots。即使链接是 dofollow，noindex 也意味着 SEO 价值很低。",
            "执行垃圾站闸门。以下任一情况成立时拒绝或暂缓：域名注册不足 90 天；三个或以上站点共用同一模板与 NS（视为站群，不逐个提交）；外链工具标记了垃圾；权威很高但自然流量接近零（只当引荐）；收录是自动生成的（绝不声称）。",
            "从公开定价读取费用，记录每个档位的价格与计费周期。查不到就记为 unknown，不猜 free。权威和流量数字并列记录，注明来源、日期和口径（站方自报、第三方或实测）。数字冲突时不取平均。",
            "给站点定级。A：dofollow、列表页已收录、有真实流量、出站链接正常，优先起草。B：dofollow 但需注册、排队或流量中等，是主力。C：nofollow 或 ugc，但已收录且真实，成本低。D：未收录、假链接、垃圾或出站远多于入站，不合适。",
            "按下面的模板写一条证据，用 resource_update 设置字段，后续发现用 appendNotes 追加。",
          ],
        },
        {
          heading: "证据模板",
          items: [
            "<日期、时间、时区>，<方法：https 只读、浏览器或邮件>：<观察到的事实>。样本：<检查的页面>。rel：<原样>。robots：<原样>。局限：<看不到什么，站方自述须标注为自述>。",
          ],
        },
        {
          heading: "写入 Hub",
          items: [
            "resource_update：evidence、confidence、costModel、followType、categories、lastVerifiedAt（实际核验当日，带时区）。闸门不通过时 status 改为 rejected，并在 appendNotes 中写明是哪一道闸门。以上字段全部设置后，才能把通过的资源改为 active。",
            "work_log_write：等级与理由。",
          ],
        },
        { heading: "停止并交回", items: ["遇到机器人墙、登录墙或验证码：记录为「本机看不到」。不据此下结论，也不因此拒绝。"] },
        { heading: "完成标准", items: ["资源有带日期的证据、等级、费用和 follow 类型。每条闸门不通过都已记录并写明闸门名称。"] },
      ],
    ),
  },
  "create-candidate": {
    en: playbook(
      "create-candidate",
      "Create a candidate",
      "Turn a lead into one library record, without duplicates, with a source, a first-hand evidence line, and a confidence that matches what was seen.",
      ["library_search", "resource_create", "resource_update", "work_log_write"],
      [
        { heading: "Use when", items: ["A lead from discover-resources, or a site the owner named, needs a library entry."] },
        {
          heading: "Steps",
          ordered: true,
          items: [
            "Normalize the domain: lower case, no www, no protocol, no trailing slash. Run library_search with it. If the domain exists, update that record instead of creating a duplicate.",
            "If a resource with the same name but a different URL exists, stop and confirm which site the owner means. Two directories with one name have been confused before.",
            "Create the resource with resource_create and status candidate. Set active only through vet-resource, after the evidence is complete.",
            "Set confidence on this scale: 80 or more means several first-hand samples that agree; 50 to 70 means a self-description plus one sample; 30 or less means a lead only.",
            "Leave costModel and followType as unknown until vet-resource measures them. Never guess free.",
            "Put the source in sources and the first-hand observation in evidence. Keep notes short. Add longer text with appendNotes so earlier notes survive.",
            "Check the scope. resource_update with a workspaceId moves a resource into a workspace. Passing null makes it shared.",
          ],
        },
        { heading: "Writes to Hub", items: ["resource_create or resource_update. A work log entry (work_log_write)."] },
        { heading: "Stop and hand off", items: ["The domain is ambiguous, or the category clearly conflicts with the product boundary: keep it as a candidate with the reason, or ask the owner."] },
        { heading: "Done when", items: ["Each lead has at most one record, with a source, an evidence line, a confidence value, and unknown costs marked unknown."] },
      ],
    ),
    zh: playbook(
      "create-candidate",
      "建立候选资源",
      "把线索写成一条资源库记录：不重复，带来源、第一手证据和与观察相符的置信度。",
      ["library_search", "resource_create", "resource_update", "work_log_write"],
      [
        { heading: "适用场景", items: ["来自 discover-resources 的线索，或负责人指定的站点，需要进入资源库。"] },
        {
          heading: "步骤",
          ordered: true,
          items: [
            "规范化域名：小写，去掉 www、协议和末尾斜杠。用它执行 library_search。域名已存在时更新该记录，不新建重复项。",
            "若存在同名但 URL 不同的资源，停止并确认负责人指的是哪个站点。曾经出现过两个同名目录被混淆的情况。",
            "用 resource_create 创建资源，status 为 candidate。只有在证据齐全后，才由 vet-resource 把状态改为 active。",
            "按以下口径设置 confidence：80 及以上表示多个第一手样本相互印证；50 到 70 表示站方自述加一个样本；30 及以下表示只是线索。",
            "costModel 和 followType 在 vet-resource 实测之前保持 unknown。绝不猜 free。",
            "来源写入 sources，第一手观察写入 evidence。notes 保持简短，较长内容用 appendNotes 追加，避免覆盖之前的备注。",
            "确认归属范围。resource_update 传入 workspaceId 可把资源移入工作区，传入 null 则为共享库。",
          ],
        },
        { heading: "写入 Hub", items: ["resource_create 或 resource_update。工作日志（work_log_write）。"] },
        { heading: "停止并交回", items: ["域名有歧义，或类目明显与产品边界冲突：保留为候选并写明原因，或询问负责人。"] },
        { heading: "完成标准", items: ["每条线索最多对应一条记录，有来源、证据行和置信度，未知的费用已标记为 unknown。"] },
      ],
    ),
  },
  "prepare-packet": {
    en: playbook(
      "prepare-packet",
      "Prepare a submission packet",
      "Write the listing content for one vetted resource and one product, and save it as a draft that the Agent can submit directly.",
      ["next_best_resources", "campaign_list", "accounts_list", "submission_list", "submission_draft", "work_log_write"],
      [
        { heading: "Use when", items: ["A vetted resource fits a product, and the listing content has not been written yet."] },
        {
          heading: "Steps",
          ordered: true,
          items: [
            "Read the product's blocklist and forbidden categories. If the resource's category clearly does not fit, record a skip with record-submission and the reason.",
            "Treat next_best_resources as a starting ranking. Apply the category, blocklist, and network rules yourself before drafting.",
            "Check submission_list for the same resource and for other sites in its network. Do not draft a submission that the rules already rule out.",
            "Write the packet: title, tagline, short and long description within the site's limits, category, tags, screenshot paths, anchor text, and the target page.",
            "Anchor text: mostly brand names and the bare URL, about 50 to 60 percent. Exact commercial terms at most 15 percent, and only on A or B dofollow sites. Do not repeat one exact term across sites.",
            "Check wording: label derivative products unofficial or not affiliated. Use no unverified numbers and no words the site is known to reject.",
            "Mark anything only the owner can supply as [owner to supply]. Never invent experience, testimonials, or user counts.",
            "Create the draft with submission_draft, using the campaign, the resource, and the packet as content. If the site needs an account, pick accountId from accounts_list.",
          ],
        },
        { heading: "Writes to Hub", items: ["submission_draft with the full packet as content. A work log entry (work_log_write)."] },
        { heading: "Stop and hand off", items: ["The site needs a real person's story, identity, or a change to the owner's product site: keep the draft with [owner to supply] and follow owner-handoff."] },
        { heading: "Done when", items: ["A draft exists with complete content, missing fields are tagged, and the next step is clear."] },
      ],
    ),
    zh: playbook(
      "prepare-packet",
      "准备提交内容",
      "为一个已评估的资源和一个产品撰写收录内容，保存为草稿，Agent 可以直接提交。",
      ["next_best_resources", "campaign_list", "accounts_list", "submission_list", "submission_draft", "work_log_write"],
      [
        { heading: "适用场景", items: ["已评估的资源适合某个产品，且收录内容尚未撰写。"] },
        {
          heading: "步骤",
          ordered: true,
          items: [
            "阅读产品的禁投清单和禁止类目。若资源类目明显不符，用 record-submission 记录为 skipped，并写明原因。",
            "next_best_resources 只作为起始排序。起草前自行套用类目、禁投清单和站群规则。",
            "用 submission_list 检查同一资源以及同一站群中其他站点的记录。规则已排除的，不要起草。",
            "撰写内容：标题、一句话介绍、符合站方字数限制的短描述与长描述、分类、标签、截图路径、锚文本和目标页面。",
            "锚文本：以品牌名和裸链为主，约占 50% 到 60%。精确商业词最多 15%，且只用在 A 或 B 级 dofollow 站点。同一精确词不要在多个站点重复。",
            "检查措辞：衍生产品标注 unofficial 或 not affiliated。不写未核实的数字，不用站方已知会拒收的词。",
            "负责人才能提供的内容标注为 [owner to supply]。绝不编造经历、推荐语或用户数。",
            "用 submission_draft 创建草稿，内容为完整文案。若站点需要账号，从 accounts_list 选择 accountId。",
          ],
        },
        { heading: "写入 Hub", items: ["submission_draft，内容为完整文案。工作日志（work_log_write）。"] },
        { heading: "停止并交回", items: ["站点需要真人的经历、身份，或要改动负责人的产品站：草稿保留 [owner to supply]，并按 owner-handoff 交回。"] },
        { heading: "完成标准", items: ["草稿内容完整，缺失字段已标注，下一步清楚。"] },
      ],
    ),
  },
  "owner-handoff": {
    en: playbook(
      "owner-handoff",
      "Hand off to the owner",
      "Stop at a step only a person can do, record exactly where it stopped, and hand off one clear request that the next run can resume from.",
      ["submission_update", "work_log_write"],
      [
        {
          heading: "Use when",
          items: [
            "A step needs a person: a CAPTCHA, a Cloudflare or bot check, a login to the owner's own account, an identity or phone check, a payment above the owner's budget, or a change to the product site.",
            "A new requirement appears mid-task that the owner did not approve, such as an unexpected fee, a badge request, or a document upload.",
            "The owner must act in the web app: creating, revoking, or changing API keys; Hub payments or plan changes; security settings.",
          ],
        },
        {
          heading: "Steps",
          ordered: true,
          items: [
            "Stop before the step. Never try to bypass a CAPTCHA, a bot check, or an access wall.",
            "If a submission is involved, set its status to blocked with submission_update. In content, write the blocker, the exact step, and where to resume.",
            "Write the same facts to the work log with work_log_write, so the next run can continue without asking the previous run.",
            "Send the owner one handoff: what is needed, why, the exact link, and what will be recorded afterwards.",
            "For web-only actions, point the owner to the web app. Do not perform them.",
            "When the owner replies, resume from the recorded position. Move the status to the correct value with the evidence that supports it.",
          ],
        },
        { heading: "Writes to Hub", items: ["submission_update (blocked, with content). work_log_write."] },
        { heading: "Done when", items: ["The blocker and the resume point are recorded, and the owner has a one-step handoff."] },
      ],
    ),
    zh: playbook(
      "owner-handoff",
      "交回负责人",
      "在只有真人能完成的步骤处停下，准确记录停在哪里，并交回一个清楚的请求，让下一次运行能从这里继续。",
      ["submission_update", "work_log_write"],
      [
        {
          heading: "适用场景",
          items: [
            "某一步需要真人：验证码、Cloudflare 或机器人校验、登录负责人自己的账号、身份或手机验证、超出负责人预算的付款，或要改动产品站。",
            "任务中出现负责人未批准的新要求，例如意外费用、徽章要求或上传证件。",
            "负责人必须在网页端完成：创建、注销或调整 API Key；Hub 付款或套餐变更；安全设置。",
          ],
        },
        {
          heading: "步骤",
          ordered: true,
          items: [
            "在该步骤之前停下。绝不尝试绕过验证码、机器人校验或访问墙。",
            "涉及提交时，用 submission_update 把状态设为 blocked。在 content 中写明阻碍、具体步骤和恢复位置。",
            "用 work_log_write 把同样的事实写入工作日志，让下一次运行无需询问上一次运行即可继续。",
            "给负责人一条交回消息：需要做什么、为什么、确切链接，以及之后会记录什么。",
            "网页端才能完成的操作，指引负责人去网页端，Agent 不代为执行。",
            "负责人回复后，从记录的位置继续。用有证据支持的值更新状态。",
          ],
        },
        { heading: "写入 Hub", items: ["submission_update（blocked，附 content）。work_log_write。"] },
        { heading: "完成标准", items: ["阻碍与恢复位置已记录，负责人收到了一条可直接执行的交回消息。"] },
      ],
    ),
  },
  "record-submission": {
    en: playbook(
      "record-submission",
      "Record a submission",
      "Reflect an external submission, account registration, or listing payment in the platform, with the status that the evidence supports.",
      ["submission_draft", "submission_record_fact", "submission_update", "account_create", "account_update", "accounts_list", "work_log_write"],
      [
        { heading: "Use when", items: ["A submission, account registration, or listing payment has happened outside the platform, by the Agent or by the owner."] },
        {
          heading: "Steps",
          ordered: true,
          items: [
            "Find the draft with submission_list, or create one with submission_draft. Use the same campaignId and resourceId, so one campaign and one resource stay on one row.",
            "For an account used on the site, create it with account_create, or update it with account_update. Set label, loginIdentifier (the login email), passwordManagerRef (the entry name only), and externalUserId (the site's user ID). Set registered to true once the external registration is done. Never send a password.",
            "Choose the status from what you can prove. pending_check: submitted or paid, but no receipt yet, or the result is unknown. submitted: the receipt is in evidenceUrl (a confirmation page, email, or queue message). A queue message is submitted with the expected timing in content, never live. live: liveUrl is the page that shows the link, with actualRel, linkMethod, and httpStatus as observed. rejected: the site stated the rejection; put that statement's URL in evidenceUrl. blocked: a person must act; follow owner-handoff. skipped: you decided not to submit; say why in content. cancelled: you started and stopped; say why.",
            "Backfilled records need the original date. Pass submittedAt explicitly. Without it, the record shows the time you wrote it, and the 14-day check is wrong.",
            "A fee paid outside the platform: set paid to true, with paidAmount (a decimal such as 19.99), paidCurrency (an ISO code such as USD), and paidAt (the payment date). Confirm with the owner first if the amount is above the budget.",
            "Record only observed link fields. actualRel empty means checked with no rel. Leaving it out means not checked. Never record dofollow from a vendor's claim.",
            "Write with submission_record_fact for a new fact, or submission_update for a change. Both enforce the receipt and live-URL rules, so a failed rule writes nothing.",
            "Log the action with work_log_write.",
          ],
        },
        { heading: "Writes to Hub", items: ["submission_draft, submission_record_fact, or submission_update. account_create or account_update. work_log_write."] },
        { heading: "Stop and hand off", items: ["A rule fails (submitted without a receipt, live without a liveUrl): keep the lower status, or use blocked. Do not force it."] },
        { heading: "Done when", items: ["The record shows the status, the receipt or live URL, any paid details, and the work log has the entry."] },
      ],
    ),
    zh: playbook(
      "record-submission",
      "记录提交",
      "把外部提交、账号注册或站点付费反映到平台中，状态与证据相符。",
      ["submission_draft", "submission_record_fact", "submission_update", "account_create", "account_update", "accounts_list", "work_log_write"],
      [
        { heading: "适用场景", items: ["提交、账号注册或站点付费已在平台外发生，无论由 Agent 还是负责人完成。"] },
        {
          heading: "步骤",
          ordered: true,
          items: [
            "用 submission_list 查找草稿，没有则用 submission_draft 创建。同一活动与资源使用相同的 campaignId 和 resourceId，保证一对一只有一行。",
            "站点使用的账号，用 account_create 创建或用 account_update 更新。设置 label、loginIdentifier（登录邮箱）、passwordManagerRef（仅条目名）和 externalUserId（站点用户 ID）。外部注册完成后将 registered 设为 true。绝不发送密码。",
            "根据能证明的内容选择状态。pending_check：已提交或已付费，但尚无回执或结果未知。submitted：回执在 evidenceUrl（确认页、邮件或排队消息）。排队消息记为 submitted，预计时间写入 content，绝不记为 live。live：liveUrl 为显示链接的页面，并记录观察到的 actualRel、linkMethod 和 httpStatus。rejected：站方明确拒绝，把该声明的 URL 写入 evidenceUrl。blocked：需要真人操作，按 owner-handoff 处理。skipped：决定不投，在 content 中写明原因。cancelled：开始后放弃，写明原因。",
            "补记的历史记录必须带原始日期，显式传入 submittedAt。否则记录会显示为你写入的时间，14 天复查会算错。",
            "平台外付费的，将 paid 设为 true，并填写 paidAmount（小数，如 19.99）、paidCurrency（ISO 代码，如 USD）和 paidAt（付款日期）。金额超出预算时，先与负责人确认。",
            "只记录观察到的链接字段。actualRel 为空表示已检查、没有 rel；不传表示未检查。绝不根据供应商的说法记录 dofollow。",
            "新事实用 submission_record_fact 写入，变更用 submission_update。两者执行相同的回执与上线链接规则，规则不通过时不写入任何内容。",
            "用 work_log_write 记录本次操作。",
          ],
        },
        { heading: "写入 Hub", items: ["submission_draft、submission_record_fact 或 submission_update。account_create 或 account_update。work_log_write。"] },
        { heading: "停止并交回", items: ["规则不通过（无回执却为 submitted，无 liveUrl 却为 live）：保留较低状态，或改为 blocked。不要强行写入。"] },
        { heading: "完成标准", items: ["记录显示状态、回执或上线链接、付费详情（如有），工作日志已有对应条目。"] },
      ],
    ),
  },
  "recheck-submissions": {
    en: playbook(
      "recheck-submissions",
      "Recheck submissions",
      "Check whether submitted and live links still exist and what they look like now, and change a status only when the evidence supports it.",
      ["submission_list", "submission_update", "work_log_write"],
      [
        { heading: "Use when", items: ["The daily light check, the first full check 14 days after a submission, or the quarterly survival check."] },
        {
          heading: "Steps",
          ordered: true,
          items: [
            "List submissions with submission_list, and keep those in submitted, live, or blocked. The platform has no due-date field, so keep the schedule in the work log: a daily diff, a full check at day 14, then quarterly.",
            "For each URL, make one HTTPS request. Record the final status code, the redirect chain, the title, meta robots, and each link to the target domain with its href and rel. Save the raw output with the date in the file name.",
            "Do not request counter, click-tracking, or redirect endpoints. Read the href and do not follow it. Do not log in to the site.",
            "Compare each result with the last check line in content. Process only what changed.",
            "Map the result to a status. 200 with a direct link and no nofollow: live, linkMethod direct, actualRel as seen. A link through the site's /go or /visit, or a short link: live with linkMethod internal or shortlink. Never direct dofollow. No anchor in the static HTML: record that the link is not visible, and leave followType alone. 404: keep submitted and add an observation line. Do not reject. 403, 429, 'Just a moment', or 'Verifying your connection': a bot wall, not down and not removed. Keep the status, write 'blocked by bot wall from this machine', and let the owner check in a browser. 404 turning into 403: not live, so keep the status. 5xx over HTTPS: keep the status and log the error. 200 with noindex: keep the status and note the low SEO value. Dofollow changed to nofollow: update actualRel and note it. The site states a rejection by email or public status: rejected, with that statement as evidence.",
            "Update with submission_update. Moving to live needs liveUrl. Moving to rejected needs the site's own statement. With weak evidence, change nothing and add an observation line.",
            "Append one line to content: the date, the method, and what was seen. Read the current content first, because content replaces the whole field.",
            "Summarize the run in work_log_write.",
          ],
        },
        { heading: "Writes to Hub", items: ["submission_update: status, liveUrl, actualRel, linkMethod, httpStatus, content. work_log_write."] },
        { heading: "Stop and hand off", items: ["Login wall or CAPTCHA: set the status to blocked with the resume point, and follow owner-handoff."] },
        { heading: "Done when", items: ["Each due item has a dated check line, and every status change matches its evidence."] },
      ],
    ),
    zh: playbook(
      "recheck-submissions",
      "复查提交",
      "检查已提交和已上线的链接是否仍然存在、现在长什么样；只有证据支持时才改变状态。",
      ["submission_list", "submission_update", "work_log_write"],
      [
        { heading: "适用场景", items: ["每日轻量检查、提交后第 14 天的首次完整检查，或每季度的存活检查。"] },
        {
          heading: "步骤",
          ordered: true,
          items: [
            "用 submission_list 列出记录，保留状态为 submitted、live 或 blocked 的。平台没有到期日字段，节奏记在工作日志中：每日看变化，第 14 天完整检查，之后每季度一次。",
            "每个 URL 发起一次 HTTPS 请求。记录最终状态码、跳转链、标题、meta robots，以及指向目标域名的每个链接的 href 和 rel。原始输出存档，文件名带日期。",
            "不请求计数、点击追踪或跳转端点。读取 href，但不跟随。不登录站点。",
            "将每次结果与 content 中最后一条检查记录比对，只处理有变化的内容。",
            "将结果映射为状态。200 且有直链、无 nofollow：live，linkMethod 为 direct，actualRel 按实际记录。经站内 /go 或 /visit 中转，或短链：live，linkMethod 为 internal 或 shortlink，绝不记为直接 dofollow。静态 HTML 中无链接：记为看不到，不改 followType。404：保持 submitted 并追加观察行，不拒绝。403、429、'Just a moment' 或 'Verifying your connection'：机器人墙，不是宕机，也不是下架。保持状态，写明「本机被机器人墙拦截」，由负责人用浏览器查看。404 变成 403：不能视为上线，保持原状态。HTTPS 下的 5xx：保持状态并记录错误。200 但 noindex：保持状态，注明 SEO 价值低。dofollow 变为 nofollow：更新 actualRel 并注明。站方通过邮件或公开状态明确拒绝：改为 rejected，并以该声明作为证据。",
            "用 submission_update 更新。改为 live 必须有 liveUrl，改为 rejected 必须有站方自己的声明。证据不足时不改状态，只追加观察行。",
            "在 content 中追加一行：日期、方法和观察到的内容。先读取当前 content，因为写入会替换整个字段。",
            "用 work_log_write 汇总本次运行。",
          ],
        },
        { heading: "写入 Hub", items: ["submission_update：status、liveUrl、actualRel、linkMethod、httpStatus、content。work_log_write。"] },
        { heading: "停止并交回", items: ["遇到登录墙或验证码：将状态设为 blocked 并写明恢复位置，按 owner-handoff 交回。"] },
        { heading: "完成标准", items: ["每个到期项都有带日期的检查行，每次状态变化都与证据相符。"] },
      ],
    ),
  },
  "triage-inbox": {
    en: playbook(
      "triage-inbox",
      "Triage the inbox",
      "Read-only review of the outreach mailboxes for listing results, review outcomes, and account alerts, routed to the right playbook.",
      ["submission_list", "accounts_list", "work_log_write"],
      [
        { heading: "Use when", items: ["On the daily run, or when the owner asks for an inbox check."] },
        {
          heading: "Steps",
          ordered: true,
          items: [
            "Scope: the product contact address, the support address, and the owner's address, including the Inbox, Spam, and Junk folders. The window is the time since the last triage.",
            "Read only. Do not click links, reply, change labels or read state, or copy a verification code into any file.",
            "Match each message to a submission in submission_list by domain. Listing results and review outcomes go to recheck-submissions for the status change.",
            "Treat cold pitches as leads, not recommendations. Typical signs: a claimed high authority, a promise of dofollow 'unlike the others', dollar packages, a network or PBN offer, or a pre-filled submission link. Log them. Do not act on them.",
            "A self-built listing with a claim invitation is not a submission. Claiming it acts for the owner, so it needs the owner's decision. Do not add a badge to chase dofollow.",
            "A login alert: compare its time and account with the agent action entries in the work log. If it matches, record it as an agent action. If it does not, hand off to the owner.",
            "Non-link topics (search console, audits, billing, identity checks): list them separately for the owner. Do not mix them into link conclusions.",
            "Personal addresses found on public pages: report them to the owner. Do not copy them into notes.",
          ],
        },
        { heading: "Writes to Hub", items: ["work_log_write: the window, the counts, and where each relevant message was routed."] },
        { heading: "Stop and hand off", items: ["A message asks for a code, a document, or an action on a link: stop and follow owner-handoff."] },
        { heading: "Done when", items: ["The window is logged, each relevant message is routed, and nothing was clicked or replied to."] },
      ],
    ),
    zh: playbook(
      "triage-inbox",
      "巡检邮箱",
      "只读巡检外联邮箱中的收录结果、审核结论和账号提醒，并分派给正确的 playbook。",
      ["submission_list", "accounts_list", "work_log_write"],
      [
        { heading: "适用场景", items: ["每日运行时，或负责人要求检查邮箱时。"] },
        {
          heading: "步骤",
          ordered: true,
          items: [
            "范围：产品联系邮箱、支持邮箱和负责人邮箱，包括收件箱、垃圾邮件和垃圾箱。时间窗口为上次巡检至今。",
            "只读。不点击链接，不回复，不修改标签或已读状态，不把验证码复制到任何文件。",
            "按域名把每封邮件与 submission_list 中的记录匹配。收录结果和审核结论交给 recheck-submissions 更新状态。",
            "冷推销视为线索，不视为推荐。典型特征：自称高权威、承诺「与别家不同的 dofollow」、按美元标价的套餐、站群或 PBN 提议、预填好的提交链接。记录即可，不据此行动。",
            "自建的收录页加认领邀请不是提交。认领等于以负责人名义行事，需由负责人决定。不为追求 dofollow 而挂徽章。",
            "登录提醒：将时间和账号与工作日志中的 Agent 操作记录比对。匹配则记为 Agent 操作；不匹配则交回负责人。",
            "非外链事项（站长工具、站点审计、账单、身份核验）单独列给负责人，不混入外链结论。",
            "在公开页面上发现的个人邮箱：报告给负责人，不复制进任何笔记。",
          ],
        },
        { heading: "写入 Hub", items: ["work_log_write：时间窗口、数量，以及每封相关邮件被分派到的位置。"] },
        { heading: "停止并交回", items: ["邮件要求提供验证码、证件，或要求点击链接执行操作：停止，按 owner-handoff 交回。"] },
        { heading: "完成标准", items: ["时间窗口已记录，每封相关邮件已分派，且没有点击或回复任何内容。"] },
      ],
    ),
  },
  "write-daily-report": {
    en: playbook(
      "write-daily-report",
      "Write the daily report",
      "Write the day's link-building summary in a fixed structure, with a scope statement, sourced numbers, and a clear list of what needs the owner.",
      ["submission_list", "campaign_list", "work_log_write"],
      [
        { heading: "Use when", items: ["At the end of a working day, or when the owner asks for a report."] },
        {
          heading: "Structure",
          ordered: true,
          items: [
            "Scope: what was done today, and what was not done (no submissions, no registrations, no logins, no payments, if that is the case).",
            "Submissions and status changes: today's new submissions with their receipts, new live links, and status changes. Compare submission_list with yesterday's work log entry.",
            "Checks: items due in the next 14 days, the checks completed today, and anything blocked.",
            "Inbox: the window that was triaged, and where the relevant messages were routed.",
            "Research and leads: new leads, candidates created, and resources sent to vet-resource.",
            "Waiting on the owner: blocked items, decisions, and web-only actions.",
            "Non-link issues: reported separately, such as SEO or site audit findings.",
            "Tool problems: anything that failed or behaved unexpectedly.",
          ],
        },
        {
          heading: "Rules",
          items: [
            "Every number and claim has a source. Write 'not visible from this machine' when that is true. Do not infer.",
            "A daily submission count is the number of submissions with a receipt dated today. Discussing a submission does not count.",
          ],
        },
        { heading: "Writes to Hub", items: ["work_log_write: the summary, with one entry per report."] },
        { heading: "Done when", items: ["The report is in the work log, each number has a source, and the owner can see what needs them."] },
      ],
    ),
    zh: playbook(
      "write-daily-report",
      "撰写日报",
      "按固定结构撰写当日外链推进摘要：包含范围声明、有来源的数字，以及需要负责人处理的事项清单。",
      ["submission_list", "campaign_list", "work_log_write"],
      [
        { heading: "适用场景", items: ["工作日结束时，或负责人要求日报时。"] },
        {
          heading: "结构",
          ordered: true,
          items: [
            "范围：今天做了什么，没有做什么（如适用：没有提交、没有注册、没有登录、没有付款）。",
            "提交与状态变化：今天的新提交及其回执、新上线的链接、状态变化。将 submission_list 与昨天的工作日志条目比对。",
            "复查：未来 14 天内到期的项目、今天完成的检查，以及受阻项。",
            "邮箱：已巡检的时间窗口，以及相关邮件分派到的位置。",
            "调研与线索：新线索、新建的候选资源，以及转交 vet-resource 的资源。",
            "等待负责人：受阻项、待决定事项和只能在网页端完成的操作。",
            "非外链事项：单独列出，如 SEO 或站点审计发现的问题。",
            "工具问题：任何失败或异常的行为。",
          ],
        },
        {
          heading: "规则",
          items: [
            "每个数字和结论都有来源。确实看不到时写「本机看不到」，不做推断。",
            "每日提交数是回执日期为今天的提交数。仅讨论提交不计入。",
          ],
        },
        { heading: "写入 Hub", items: ["work_log_write：摘要，每份报告一条记录。"] },
        { heading: "完成标准", items: ["报告已写入工作日志，每个数字都有来源，负责人能看到需要他们处理的事项。"] },
      ],
    ),
  },
  "evolve-playbooks": {
    en: playbook(
      "evolve-playbooks",
      "Evolve playbooks from outcomes",
      "Review recent submission outcomes and work logs, then save evidence-backed organization or workspace addenda that refine the default playbooks.",
      ["playbook_review_data", "sop_get", "playbook_evolve", "work_log_write"],
      [
        { heading: "Use when", items: ["Every 2–4 weeks, or after at least 15–20 submissions have accumulated enough live, rejected, or blocked outcomes to reveal patterns."] },
        {
          heading: "Steps",
          ordered: true,
          items: [
            "Call playbook_review_data for the target organization or workspace (default 30 days) to gather status counts, live rate, blocked/rejected samples, and recent work logs.",
            "Identify concrete, recurring patterns backed by at least two observations—such as directory categories with high rejection rates, missing copy assets causing blockers, or effective listing angles.",
            "Call sop_get for each playbook you intend to refine so you do not duplicate existing base rules or weaken any safety boundary.",
            "Draft a concise, actionable addendum (bullet points of org-specific rules, pitfalls, or preferred angles) and a clear evidenceSummary citing the observed counts and examples.",
            "Call playbook_evolve to publish the new version (it activates immediately while keeping prior versions available for rollback in the web app).",
            "Log the iteration summary with work_log_write.",
          ],
        },
        { heading: "Writes to Hub", items: ["playbook_evolve (new active addendum version with evidenceSummary). work_log_write."] },
        { heading: "Stop and hand off", items: ["Too few outcomes (< 5 submissions): log that sample size is insufficient and do not modify playbooks. Never weaken security, budget, or factual-recording rules."] },
        { heading: "Done when", items: ["Each evolved playbook addendum cites concrete evidence and previous versions remain intact for rollback."] },
      ],
    ),
    zh: playbook(
      "evolve-playbooks",
      "基于复盘进化外链指南",
      "定期分析近期的提交成败记录与工作日志，提炼有数据支撑的组织或工作区专属补丁，持续迭代默认外链指南。",
      ["playbook_review_data", "sop_get", "playbook_evolve", "work_log_write"],
      [
        { heading: "适用场景", items: ["每 2 到 4 周一次，或累计完成 15 到 20 条以上提交、已有足够上线/被拒/受阻样本时。"] },
        {
          heading: "步骤",
          ordered: true,
          items: [
            "调用 playbook_review_data 拉取目标组织或工作区近 30 天的提交状态分布、上线率、高频受阻与被拒样本及近期工作日志。",
            "识别至少有两条以上真实记录支撑的规律（例如某类目录站因特定文案被拒、某项素材缺失频繁导致受阻、某渠道上线率显著更高）。",
            "先用 sop_get 读取目标指南的当前基线与已有补丁，避免重复默认规则或削弱安全与事实记录边界。",
            "撰写简洁可执行的组织专属补丁（addendum）和带具体数字与案例的依据摘要（evidenceSummary）。",
            "调用 playbook_evolve 发布新版本（立即生效，同时完整保留历史版本供负责人在工作台随时回滚）。",
            "用 work_log_write 记录本次指南迭代摘要。",
          ],
        },
        { heading: "写入 Hub", items: ["playbook_evolve（发布带证据摘要的新生效补丁版本）。work_log_write。"] },
        { heading: "停止并交回", items: ["样本过少（不足 5 条提交）时仅记录日志，不强行修改指南。绝不削弱预算确认、安全边界或如实记录规则。"] },
        { heading: "完成标准", items: ["每条新增补丁均有真实数据依据，且历史版本完整可回滚。"] },
      ],
    ),
  },
};

export function isPlaybookName(value: string): value is PlaybookName {
  return (PLAYBOOK_NAMES as readonly string[]).includes(value);
}

export function playbookSummaries(locale: Locale): Array<{ name: PlaybookName; title: string; summary: string; version: string }> {
  return PLAYBOOK_NAMES.map((name) => {
    const doc = PLAYBOOKS[name][locale];
    return { name, title: doc.title, summary: doc.summary, version: PLAYBOOK_VERSION };
  });
}

export function playbookDetail(name: PlaybookName, locale: Locale) {
  const doc = PLAYBOOKS[name][locale];
  return {
    name,
    locale,
    version: PLAYBOOK_VERSION,
    title: doc.title,
    summary: doc.summary,
    sharedRules: SHARED_RULES[locale],
    tools: doc.tools,
    sections: doc.sections,
  };
}

const HEADINGS: Record<Locale, { rules: string; tools: string }> = {
  en: { rules: "Shared rules", tools: "MCP tools" },
  zh: { rules: "共同规则", tools: "MCP 工具" },
};

/** Markdown used by MCP prompts. Shared rules come first, so every entry point shows them. */
export function renderPlaybookMarkdown(name: PlaybookName, locale: Locale): string {
  const playbook = PLAYBOOKS[name][locale];
  const lines = [`# ${playbook.title} (\`${playbook.name}\`)`, "", playbook.summary, "", `${HEADINGS[locale].tools}: ${playbook.tools.map((tool) => `\`${tool}\``).join(", ")}`, ""];
  for (const section of playbook.sections) {
    lines.push(`## ${section.heading}`, "");
    section.items.forEach((item, index) => lines.push(section.ordered ? `${index + 1}. ${item}` : `- ${item}`));
    lines.push("");
  }
  return lines.join("\n");
}

export function renderRulesMarkdown(locale: Locale): string {
  const lines = [`## ${HEADINGS[locale].rules}`, ""];
  for (const group of SHARED_RULE_GROUPS[locale]) {
    lines.push(`### ${group.heading}`, "", ...group.items.map((rule) => `- ${rule}`), "");
  }
  return lines.join("\n");
}

/** Full SKILL.md body. Frontmatter stays in English because agent runtimes read it. */
export function renderSkillMarkdown(locale: Locale): string {
  const header = [
    "---",
    "name: backlinks-hub",
    "description: Run product link-building and directory submissions through Backlinks Hub. Use for submission records, resource vetting, submission rechecks, inbox triage, and daily link reports.",
    `version: ${PLAYBOOK_VERSION}`,
    "---",
    "",
    "# Backlinks Hub playbooks",
    "",
    `Version ${PLAYBOOK_VERSION}. Connect through the Backlinks Hub MCP server (see the connection guide on the Hub site). Every write goes through its MCP tools.`,
    "",
    renderRulesMarkdown(locale),
  ];
  const body = PLAYBOOK_NAMES.map((name) => renderPlaybookMarkdown(name, locale));
  return [...header, ...body].join("\n");
}
