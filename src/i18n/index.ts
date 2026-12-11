import { en, type Catalog, type MessageId } from "./en.js";
import {
  LANG_COOKIE,
  LOCALES,
  LOCALE_SPEC,
  equivalentPublicPath,
  isLocale,
  localeFromCookie,
  localizedHref,
  stripLocalePrefix,
  type Locale,
} from "./locale.js";
import { zh } from "./zh.js";

export {
  LANG_COOKIE,
  LOCALES,
  LOCALE_SPEC,
  equivalentPublicPath,
  isLocale,
  localeFromCookie,
  localizedHref,
  stripLocalePrefix,
};
export type { Catalog, Locale, MessageId };
export { en };

const catalogs: Record<Locale, Partial<Catalog>> = { en, zh };

export function translate(
  id: MessageId,
  locale: Locale,
  catalog: Partial<Catalog> | undefined = catalogs[locale],
): string {
  const value = catalog?.[id];
  return value ? value : en[id];
}

export function t(locale: Locale, id: MessageId, vars?: Record<string, string | number>): string {
  return fill(translate(id, locale), vars);
}

function fill(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = vars[name];
    return value === undefined ? match : String(value);
  });
}

export function missingMessageKeys(locale: Locale): MessageId[] {
  const catalog = catalogs[locale];
  return (Object.keys(en) as MessageId[]).filter((id) => !catalog[id]);
}

export function messagePlaceholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? "").sort();
}

export interface Ui {
  locale: Locale;
  t: (id: MessageId, vars?: Record<string, string | number>) => string;
  href: (path: string) => string;
}

export function createUi(locale: Locale): Ui {
  return {
    locale,
    t: (id, vars) => t(locale, id, vars),
    href: (path) => localizedHref(locale, path),
  };
}

const FIELD_LABELS: Record<string, MessageId> = {
  Name: "field.name",
  Email: "field.email",
  URL: "field.url",
  Password: "field.password",
  "Customer name": "field.customerName",
  "Token name": "field.tokenName",
  "Workspace name": "field.workspaceName",
  "Product name": "field.productName",
  "Strategy name": "field.strategyName",
  "Campaign name": "field.campaignName",
  Background: "field.background",
  Region: "field.region",
  Audience: "field.audience",
  Notes: "field.notes",
  Label: "field.label",
  "Login identifier": "field.loginIdentifier",
  "Password manager reference": "field.passwordManager",
  Product: "field.product",
  Strategy: "field.strategy",
  Content: "field.content",
  Account: "field.account",
  "Work log": "field.workLog",
  Workspace: "field.workspace",
  Customer: "field.customer",
  Campaign: "field.campaign",
  Submission: "field.submission",
  Resource: "field.resource",
  "Metric name": "field.metricName",
  Unit: "field.unit",
  Source: "field.source",
  Note: "field.note",
  Evidence: "field.evidence",
  "Quality score": "field.qualityScore",
  "campaign type": "field.campaignType",
  Confidence: "field.confidence",
  plan: "field.plan",
  "follow preference": "field.followPreference",
  "cost model": "field.costModel",
  "follow type": "field.followType",
  status: "field.status",
  role: "field.role",
  budget: "field.budget",
  channel: "field.channel",
  "Resource or submission": "field.resourceOrSubmission",
};

const EXACT_MESSAGES: Record<string, MessageId> = {
  "Invalid email or password": "error.invalidLogin",
  "An account with this email already exists": "error.emailTaken",
  "Enter a valid email": "error.validEmail",
  "Password must be at least 8 characters": "error.passwordShort",
  "Password is too long": "error.passwordLong",
  "Current password is required": "error.currentPasswordRequired",
  "Current password is incorrect": "error.currentPasswordWrong",
  "New passwords do not match": "error.passwordMismatch",
  "URL must be an absolute http(s) URL": "error.url",
  "The form expired. Reload the page and try again.": "app.forbidden.expired",
  "Choose a workspace first": "error.chooseWorkspace",
  "This user has no customer": "error.noCustomer",
  "You are not a member of this customer": "error.notMember",
  "That person needs an account before they can be added": "error.needsAccount",
  "That person is already a customer member": "error.alreadyMember",
  "A workspace with this name already exists": "error.workspaceName",
  "A resource with this URL already exists in this library scope": "error.resourceUrl",
  "A product with this name already exists in the workspace": "error.productName",
  "A strategy with this name already exists in the workspace": "error.strategyName",
  "Enter rel tokens or select no rel tokens": "error.noRelConflict",
  "Resource has records outside the destination workspace": "error.resourceMoved",
  "That person is already a member": "error.alreadyWorkspaceMember",
  "This invitation is invalid or has expired": "error.invitationExpired",
  "This invitation has already been used": "error.invitationUsed",
  "Use the email address this invitation was sent to": "error.invitationEmail",
  "This installation is already set up. Join it with an invitation.": "error.installationExists",
  "Unknown user": "error.unknownUser",
  "This submission was already sent. Edit the draft fields only.": "error.submissionSent",
  "A work log needs a workspace or a customer": "error.worklogNeeds",
  "customerId is required": "error.customerId",
  "This subscription is past due and the grace period has ended. Reading still works; creating and editing are paused.":
    "error.writesBlocked",
  "Plan changes go through Stripe Checkout or the billing portal.": "error.planExternal",
  "Stripe returned an unexpected URL": "error.stripeUrl",
  "Billing is local (fake). Change the plan directly, or configure Stripe test keys.": "error.billingLocal",
  "Start a Stripe test subscription before opening the billing portal.": "error.portalNeedsSub",
  "Stripe price is not configured": "error.stripePrice",
  "Plan not found": "error.planNotFound",
  "Do not send passwords. Store a login identifier and a password-manager reference only.": "error.noPassword",
  "Request body is too large": "error.bodyLarge",
  "JSON body must be an object": "error.jsonObject",
  "JSON body is invalid": "error.jsonInvalid",
  "Sign in required": "error.signInRequired",
  "Missing CSRF token": "error.missingCsrf",
  "Not found": "error.notFound",
  "Page not found": "error.pageMissing",
  "Invalid token": "error.invalidToken",
  "Something went wrong": "error.somethingWrong",
  "Resource saved": "flash.resourceSaved",
  "Resource updated": "flash.resourceUpdated",
  "Product saved": "flash.productSaved",
  "Strategy saved": "flash.strategySaved",
  "Metric saved": "flash.metricSaved",
  "Campaign saved": "flash.campaignSaved",
  "Draft saved": "flash.draftSaved",
  "Action recorded": "flash.actionRecorded",
  "Account saved": "flash.accountSaved",
  "Work log saved": "flash.worklogSaved",
  "Decision saved": "flash.decisionSaved",
  "Plan updated": "flash.planUpdated",
  "Checkout returned. The plan updates when Stripe sends the webhook.": "flash.checkoutReturned",
  "Checkout canceled": "flash.checkoutCanceled",
  "Workspace created": "flash.workspaceCreated",
  "Member added": "flash.memberAdded",
  "Workspace role saved": "flash.workspaceRole",
  "Password updated": "flash.passwordUpdated",
  "Playbook reset": "flash.playbookReset",
  "Playbook rolled back": "flash.playbookRolledBack",
};

function fieldLabel(locale: Locale, label: string): string {
  const id = FIELD_LABELS[label];
  return id ? t(locale, id) : label;
}

/**
 * Translate a known server message for the HTML UI. English stays verbatim.
 * Unknown messages stay in English so a missing translation cannot blank the error.
 */
export function localizeMessage(locale: Locale, message: string | undefined): string | undefined {
  if (!message) return undefined;
  if (locale === "en") return message;
  const exact = EXACT_MESSAGES[message];
  if (exact) return t(locale, exact);
  const required = /^(.+) is required$/.exec(message);
  if (required?.[1]) return t(locale, "error.required", { label: fieldLabel(locale, required[1]) });
  const tooLong = /^(.+) is too long$/.exec(message);
  if (tooLong?.[1]) return t(locale, "error.tooLong", { label: fieldLabel(locale, tooLong[1]) });
  const mustText = /^(.+) must be text$/.exec(message);
  if (mustText?.[1]) return t(locale, "error.mustText", { label: fieldLabel(locale, mustText[1]) });
  const mustNumber = /^(.+) must be a number$/.exec(message);
  if (mustNumber?.[1]) return t(locale, "error.mustNumber", { label: fieldLabel(locale, mustNumber[1]) });
  const mustInt = /^(.+) must be an integer from (\d+) to (\d+)$/.exec(message);
  if (mustInt?.[1]) return t(locale, "error.mustInt", { label: fieldLabel(locale, mustInt[1]), min: mustInt[2] ?? "", max: mustInt[3] ?? "" });
  const oneOf = /^(.+) must be one of: (.+)$/.exec(message);
  if (oneOf?.[1]) {
    const label = oneOf[1];
    const group = label === "campaign type" ? "campaignType"
      : label === "status" ? "resourceStatus"
        : label === "campaign status" ? "campaignStatus"
          : "";
    const list = (oneOf[2] ?? "").split(", ").map((code) => group ? enumLabel(locale, group, code) : code).join("、");
    return t(locale, "error.mustOneOf", { label: fieldLabel(locale, label), list });
  }
  const iso = /^(.+) must be an ISO date$/.exec(message);
  if (iso?.[1]) return t(locale, "error.mustIso", { label: fieldLabel(locale, iso[1]) });
  const workspaces = /^(Free|Pro|Team) plan allows (\d+) workspaces?\.$/.exec(message);
  if (workspaces) return t(locale, "error.plan.workspaces", { plan: workspaces[1] ?? "", count: workspaces[2] ?? "" });
  const resources = /^(Free|Pro|Team) plan allows (\d+) resources\.$/.exec(message);
  if (resources) return t(locale, "error.plan.resources", { plan: resources[1] ?? "", count: resources[2] ?? "" });
  const members = /^(Free|Pro|Team) plan allows (\d+) members\.$/.exec(message);
  if (members) return t(locale, "error.plan.members", { plan: members[1] ?? "", count: members[2] ?? "" });
  return message;
}

const ENUM_GROUPS: Record<string, string> = {
  resourceStatus: "enum.resourceStatus",
  follow: "enum.follow",
  cost: "enum.cost",
  campaignStatus: "enum.campaignStatus",
  campaignType: "enum.campaignType",
  submissionStatus: "enum.submissionStatus",
  subject: "enum.subject",
  subscription: "enum.subscription",
  budget: "enum.budget",
  channel: "enum.channel",
  followPref: "enum.followPref",
  customerRole: "enum.customerRole",
  workspaceRole: "enum.workspaceRole",
  invoice: "enum.invoice",
  queueMode: "enum.queueMode",
  reciprocal: "enum.reciprocal",
  linkMethod: "enum.linkMethod",
};

export function enumLabel(locale: Locale, group: string, code: string): string {
  if (locale === "en") return code;
  const prefix = ENUM_GROUPS[group];
  if (!prefix) return code;
  const id = `${prefix}.${code}` as MessageId;
  if (!Object.prototype.hasOwnProperty.call(en, id)) return code;
  return t(locale, id);
}

/** Translate the scoring rules for the requested output locale. */
export function localizeReason(locale: Locale, reason: string): string {
  if (locale === "en") return reason;
  const rules: Array<[RegExp, (match: RegExpMatchArray) => string]> = [
    [/^category overlap \((.*)\) \+(\d+(?:\.\d+)?)$/, (m) => `分类重合（${m[1]}）+${m[2]}`],
    [/^matches the product background \+4$/, () => "与产品背景相符 +4"],
    [/^region unspecified \+8$/, () => "地区未指定 +8"],
    [/^region (.+) \+20$/, (m) => `地区 ${m[1]} +20`],
    [/^follow preference is open \+5$/, () => "follow 偏好不限 +5"],
    [/^follow (\S+) \+20$/, (m) => `follow ${m[1]} +20`],
    [/^nofollow against a dofollow preference -15$/, () => "偏好 dofollow，但这条是 nofollow -15"],
    [/^(\S+) on a (\S+) budget ([+-]\d+(?:\.\d+)?)$/, (m) => `${m[1]}，${budgetWord(m[2] ?? "")}预算 ${m[3]}`],
    [/^geo channel \+12$/, () => "geo 渠道 +12"],
    [/^dofollow for an SEO strategy \+6$/, () => "SEO 策略下的 dofollow +6"],
    [/^quality not rated$/, () => "质量尚未评分"],
    [/^quality \+([0-9.]+)$/, (m) => `质量 +${m[1]}`],
    [/^confidence \+([0-9.]+)$/, (m) => `置信度 +${m[1]}`],
    [/^active \+10$/, () => "状态为有效 +10"],
    [/^never verified -5$/, () => "从未核验 -5"],
    [/^verified in the last 90 days \+8$/, () => "过去 90 天内核验过 +8"],
    [/^already used for this product -100$/, () => "这个产品已经用过 -100"],
  ];
  for (const [pattern, render] of rules) {
    const match = pattern.exec(reason);
    if (match) return render(match);
  }
  return reason;
}

function budgetWord(code: string): string {
  if (code === "low") return "低";
  if (code === "medium") return "中";
  if (code === "high") return "高";
  return code;
}
