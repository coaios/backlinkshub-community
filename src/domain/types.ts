import type { BillingLabel } from "./billing-types.js";

export const CUSTOMER_ROLES = ["owner", "billing_admin", "member"] as const;
export type CustomerRole = (typeof CUSTOMER_ROLES)[number];

export const WORKSPACE_ROLES = ["admin", "writer", "reader"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const COST_MODELS = ["unknown", "free", "freemium", "paid"] as const;
export type CostModel = (typeof COST_MODELS)[number];

export const FOLLOW_TYPES = ["dofollow", "nofollow", "mixed", "unknown"] as const;
export type FollowType = (typeof FOLLOW_TYPES)[number];

export const RESOURCE_STATUSES = ["candidate", "active", "paused", "rejected", "retired"] as const;
export type ResourceStatus = (typeof RESOURCE_STATUSES)[number];

export const BUDGETS = ["low", "medium", "high"] as const;
export type Budget = (typeof BUDGETS)[number];

export const FOLLOW_PREFERENCES = ["dofollow", "nofollow", "any"] as const;
export type FollowPreference = (typeof FOLLOW_PREFERENCES)[number];

export const CHANNELS = ["seo", "geo", "both"] as const;
export type Channel = (typeof CHANNELS)[number];

export const CAMPAIGN_STATUSES = ["draft", "active", "paused", "completed"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

// pending_check: the Agent acted but no receipt yet. blocked: a CAPTCHA or owner-only step stopped the work; content holds the resume point.
export const SUBMISSION_STATUSES = [
  "draft",
  "pending_check",
  "blocked",
  "submitted",
  "live",
  "rejected",
  "skipped",
  "cancelled",
] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];
export const SUBMISSION_FACT_STATUSES = [
  "draft",
  "pending_check",
  "blocked",
  "submitted",
  "live",
  "rejected",
  "skipped",
  "cancelled",
] as const;
export type SubmissionFactStatus = (typeof SUBMISSION_FACT_STATUSES)[number];

export const PLAN_CODES = ["free", "pro", "team"] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const SUBSCRIPTION_STATUSES = ["active", "past_due", "canceled"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export interface PlaybookOverride {
  id: string;
  customerId: string;
  workspaceId: string | null;
  playbookName: string;
  locale: "en" | "zh";
  version: number;
  status: "active" | "superseded" | "rolled_back";
  addendum: string;
  evidenceSummary: string;
  createdBy: string;
  createdAt: string;
}

export interface PlaybookReviewData {
  customerId: string;
  workspaceId: string | null;
  days: number;
  since: string;
  totalSubmissions: number;
  statusCounts: Record<string, number>;
  liveRate: number;
  topResources: Array<{ resourceId: string; name: string; statusCounts: Record<string, number> }>;
  blockedSamples: Array<{ submissionId: string; resourceName: string; note: string; updatedAt: string }>;
  rejectedSamples: Array<{ submissionId: string; resourceName: string; note: string; updatedAt: string }>;
  recentWorkLogs: Array<{ authorLabel: string; body: string; createdAt: string }>;
}

export type Actor =
  | { type: "user"; userId: string }
  | { type: "token"; tokenId: string; customerId: string; library: boolean; readOnly: boolean; workspaceIds: Set<string> };

export interface User {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
}

export interface Customer {
  id: string;
  name: string;
  role: CustomerRole;
  createdAt: string;
}

export interface Workspace {
  id: string;
  customerId: string;
  name: string;
  createdAt: string;
  role: WorkspaceRole | null;
}

export interface Resource {
  id: string;
  customerId: string;
  workspaceId: string | null;
  name: string;
  url: string;
  categories: string[];
  region: string;
  language: string;
  costModel: CostModel;
  followType: FollowType;
  qualityScore: number;
  qualityRated: boolean;
  evidence: string;
  confidence: number;
  status: ResourceStatus;
  lastVerifiedAt: string | null;
  verifyIntervalDays: number;
  /** Origin hook. Values may later include a platform-catalog id; Phase 1 stores manual notes and URLs. */
  sources: string[];
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  workspaceId: string;
  name: string;
  url: string;
  background: string;
  categories: string[];
  region: string;
  audience: string;
  createdAt: string;
  updatedAt: string;
}

export interface Strategy {
  id: string;
  workspaceId: string;
  name: string;
  budget: Budget;
  followPreference: FollowPreference;
  categories: string[];
  region: string;
  channel: Channel;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export const CAMPAIGN_TYPES = ["directory_submission", "link_exchange", "other"] as const;
export type CampaignType = (typeof CAMPAIGN_TYPES)[number];

export interface Campaign {
  type: CampaignType;
  id: string;
  workspaceId: string;
  productId: string;
  strategyId: string;
  name: string;
  status: CampaignStatus;
  startsOn: string | null;
  endsOn: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface OutreachAccount {
  id: string;
  workspaceId: string;
  resourceId: string | null;
  label: string;
  loginIdentifier: string;
  passwordManagerRef: string;
  externalUserId: string;
  notes: string;
  registered: boolean;
  createdAt: string;
  updatedAt: string;
}

export const RECIPROCAL_VALUES = ["unknown", "yes", "no"] as const;
export const LINK_METHODS = ["unknown", "direct", "shortlink", "internal"] as const;

export interface Submission {
  anchorText: string | null;
  reciprocal: (typeof RECIPROCAL_VALUES)[number];
  actualRel: string | null;
  linkMethod: (typeof LINK_METHODS)[number];
  httpStatus: number | null;
  id: string;
  workspaceId: string;
  campaignId: string;
  productId: string;
  resourceId: string;
  accountId: string | null;
  status: SubmissionStatus;
  liveUrl: string;
  evidenceUrl: string;
  submittedAt: string | null;
  paid: boolean;
  paidAmount: string | null;
  paidCurrency: string | null;
  paidAt: string | null;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkLog {
  id: string;
  customerId: string;
  workspaceId: string | null;
  campaignId: string | null;
  submissionId: string | null;
  resourceId: string | null;
  body: string;
  authorLabel: string;
  createdAt: string;
}

export interface Activity {
  id: string;
  customerId: string;
  workspaceId: string | null;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId: string;
  detail: unknown;
  createdAt: string;
}

export interface MetricSnapshot {
  id: string;
  workspaceId: string;
  productId: string;
  metricName: string;
  value: number;
  unit: string;
  source: string;
  observedAt: string;
  createdAt: string;
}

export interface Job {
  id: string;
  customerId: string;
  workspaceId: string | null;
  kind: "reverify_resources" | "metric_pull_reminder";
  status: "pending" | "done" | "failed";
  runAt: string;
  payload: unknown;
  lastError: string;
  createdAt: string;
  finishedAt: string | null;
}

export interface Plan {
  code: PlanCode;
  name: string;
  currency: string;
  priceCents: number;
  maxWorkspaces: number;
  maxMembers: number;
  maxResources: number;
  maxSubmissionsPerMonth: number;
}

export interface BillingOverview {
  plan: Plan;
  subscription: {
    status: SubscriptionStatus;
    currentPeriodEnd: string | null;
    pastDueSince: string | null;
    graceUntil: string | null;
    writesBlocked: boolean;
  };
  usage: { workspaces: number; members: number; resources: number; submissionsThisMonth: number };
  billingCustomer: { provider: string; providerCustomerId: string };
  /** Which billing adapter is active for this process. */
  adapter: { mode: "fake" | "stripe_test"; label: BillingLabel; liveKeysIgnored: boolean; waffo: boolean };
  invoices: Array<{ id: string; amountCents: number; currency: string; status: string; issuedAt: string }>;
}
