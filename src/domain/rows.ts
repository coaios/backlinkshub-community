import type { SqlRow } from "../db/types.js";
import { parseStringArray } from "./validate.js";
import type {
  Activity,
  Campaign,
  Customer,
  CustomerRole,
  Job,
  MetricSnapshot,
  OutreachAccount,
  Plan,
  Product,
  Resource,
  Strategy,
  Submission,
  User,
  WorkLog,
  Workspace,
  WorkspaceRole,
} from "./types.js";

function str(value: unknown): string {
  return value == null ? "" : String(value);
}

function strOrNull(value: unknown): string | null {
  if (value == null || value === "") return null;
  return String(value);
}

function num(value: unknown): number {
  return Number(value);
}

function jsonValue(value: unknown): unknown {
  if (typeof value !== "string" || !value) return value ?? null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

export function mapUser(row: SqlRow): User {
  return {
    id: str(row.id),
    email: str(row.email),
    displayName: str(row.display_name),
    createdAt: str(row.created_at),
  };
}

export function mapCustomer(row: SqlRow): Customer {
  return {
    id: str(row.id),
    name: str(row.name),
    role: str(row.role) as CustomerRole,
    createdAt: str(row.created_at),
  };
}

export function mapWorkspace(row: SqlRow): Workspace {
  const role = strOrNull(row.member_role ?? row.role);
  return {
    id: str(row.id),
    customerId: str(row.customer_id),
    name: str(row.name),
    createdAt: str(row.created_at),
    role: role as WorkspaceRole | null,
  };
}

export function mapResource(row: SqlRow): Resource {
  return {
    id: str(row.id),
    customerId: str(row.customer_id),
    workspaceId: strOrNull(row.workspace_id),
    name: str(row.name),
    url: str(row.url),
    categories: parseStringArray(row.categories),
    region: str(row.region),
    language: str(row.language),
    costModel: str(row.cost_model) as Resource["costModel"],
    followType: str(row.follow_type) as Resource["followType"],
    qualityScore: num(row.quality_score),
    qualityRated: num(row.quality_rated) === 1,
    evidence: str(row.evidence),
    confidence: num(row.confidence),
    status: str(row.status) as Resource["status"],
    lastVerifiedAt: strOrNull(row.last_verified_at),
    verifyIntervalDays: num(row.verify_interval_days),
    sources: parseStringArray(row.sources),
    notes: str(row.notes),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export function mapProduct(row: SqlRow): Product {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    name: str(row.name),
    url: str(row.url),
    background: str(row.background),
    categories: parseStringArray(row.categories),
    region: str(row.region),
    audience: str(row.audience),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export function mapStrategy(row: SqlRow): Strategy {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    name: str(row.name),
    budget: str(row.budget) as Strategy["budget"],
    followPreference: str(row.follow_preference) as Strategy["followPreference"],
    categories: parseStringArray(row.categories),
    region: str(row.region),
    channel: str(row.channel) as Strategy["channel"],
    notes: str(row.notes),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export function mapCampaign(row: SqlRow): Campaign {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    productId: str(row.product_id),
    strategyId: str(row.strategy_id),
    name: str(row.name),
    type: str(row.campaign_type) as Campaign["type"],
    status: str(row.status) as Campaign["status"],
    startsOn: strOrNull(row.starts_on),
    endsOn: strOrNull(row.ends_on),
    notes: str(row.notes),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export function mapAccount(row: SqlRow): OutreachAccount {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    resourceId: strOrNull(row.resource_id),
    label: str(row.label),
    loginIdentifier: str(row.login_identifier),
    passwordManagerRef: str(row.password_manager_ref),
    externalUserId: str(row.external_user_id),
    notes: str(row.notes),
    registered: num(row.registered) === 1,
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export function mapSubmission(row: SqlRow): Submission {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    campaignId: str(row.campaign_id),
    productId: str(row.product_id),
    resourceId: str(row.resource_id),
    accountId: strOrNull(row.account_id),
    status: str(row.status) as Submission["status"],
    liveUrl: str(row.live_url),
    evidenceUrl: str(row.evidence_url),
    submittedAt: strOrNull(row.submitted_at),
    paid: num(row.paid) === 1,
    paidAmount: strOrNull(row.paid_amount),
    paidCurrency: strOrNull(row.paid_currency),
    paidAt: strOrNull(row.paid_at),
    anchorText: strOrNull(row.anchor_text),
    reciprocal: str(row.reciprocal) as Submission["reciprocal"],
    actualRel: row.actual_rel == null ? null : str(row.actual_rel),
    linkMethod: str(row.link_method) as Submission["linkMethod"],
    httpStatus: row.http_status == null ? null : num(row.http_status),
    content: str(row.content),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  };
}

export function mapWorkLog(row: SqlRow): WorkLog {
  return {
    id: str(row.id),
    customerId: str(row.customer_id),
    workspaceId: strOrNull(row.workspace_id),
    campaignId: strOrNull(row.campaign_id),
    submissionId: strOrNull(row.submission_id),
    resourceId: strOrNull(row.resource_id),
    body: str(row.body),
    authorLabel: str(row.author_label),
    createdAt: str(row.created_at),
  };
}

export function mapActivity(row: SqlRow): Activity {
  return {
    id: str(row.id),
    customerId: str(row.customer_id),
    workspaceId: strOrNull(row.workspace_id),
    actorLabel: str(row.actor_label),
    action: str(row.action),
    entityType: str(row.entity_type),
    entityId: str(row.entity_id),
    detail: jsonValue(row.detail),
    createdAt: str(row.created_at),
  };
}

export function mapMetric(row: SqlRow): MetricSnapshot {
  return {
    id: str(row.id),
    workspaceId: str(row.workspace_id),
    productId: str(row.product_id),
    metricName: str(row.metric_name),
    value: num(row.value),
    unit: str(row.unit),
    source: str(row.source),
    observedAt: str(row.observed_at),
    createdAt: str(row.created_at),
  };
}

export function mapJob(row: SqlRow): Job {
  return {
    id: str(row.id),
    customerId: str(row.customer_id),
    workspaceId: strOrNull(row.workspace_id),
    kind: str(row.kind) as Job["kind"],
    status: str(row.status) as Job["status"],
    runAt: str(row.run_at),
    payload: jsonValue(row.payload),
    lastError: str(row.last_error),
    createdAt: str(row.created_at),
    finishedAt: strOrNull(row.finished_at),
  };
}

export function mapPlan(row: SqlRow): Plan {
  return {
    code: str(row.code) as Plan["code"],
    name: str(row.name),
    currency: str(row.currency),
    priceCents: num(row.price_cents),
    maxWorkspaces: num(row.max_workspaces),
    maxMembers: num(row.max_members),
    maxResources: num(row.max_resources),
    maxSubmissionsPerMonth: num(row.max_submissions_per_month),
  };
}
