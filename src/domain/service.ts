import { randomUUID } from "node:crypto";
import type { Db, SqlRow } from "../db/types.js";
import { isUniqueViolation } from "../db/types.js";
import { GRACE_DAYS, localBillingRuntime, writesBlocked, type BillingRuntime, type ProviderEvent, type StripeClient, type WaffoClient } from "./billing-types.js";
import { hashPassword, newSecret, sha256, verifyPassword } from "./crypto.js";
import { unlimitedEntitlements, type EntitlementPolicy } from "./entitlements.js";
import { forbidden, HubError, notFound } from "./errors.js";
import { localizeReason, LOCALES, type Locale } from "../i18n/index.js";
import { isPlaybookName } from "../playbooks.js";
import { linkObservations } from "./link-observations.js";
import { parseCsv } from "./csv.js";
import { normalizeCategory, scoreResource } from "./ranking.js";
import {
  mapAccount,
  mapActivity,
  mapCampaign,
  mapCustomer,
  mapJob,
  mapMetric,
  mapPlan,
  mapProduct,
  mapResource,
  mapStrategy,
  mapSubmission,
  mapUser,
  mapWorkLog,
  mapWorkspace,
} from "./rows.js";
import type {
  Activity,
  Actor,
  BillingOverview,
  Campaign,
  CampaignStatus,
  CampaignType,
  Customer,
  CustomerRole,
  Job,
  MetricSnapshot,
  OutreachAccount,
  Plan,
  PlanCode,
  PlaybookOverride,
  PlaybookReviewData,
  Product,
  Resource,
  Strategy,
  Submission,
  SubmissionFactStatus,
  User,
  WorkLog,
  Workspace,
} from "./types.js";
import {
  BUDGETS,
  CAMPAIGN_STATUSES,
  CAMPAIGN_TYPES,
  CHANNELS,
  COST_MODELS,
  FOLLOW_PREFERENCES,
  FOLLOW_TYPES,
  PLAN_CODES,
  RESOURCE_STATUSES,
  SUBMISSION_FACT_STATUSES,
  WORKSPACE_ROLES,
} from "./types.js";
import {
  assertNoPassword,
  likeContains,
  oneOf,
  optionalInt,
  optionalOneOf,
  optionalText,
  optionalUrl,
  requireEmail,
  requireInt,
  requireNumber,
  requirePassword,
  requireText,
  requireUrl,
  stringList,
} from "./validate.js";

const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DUMMY_PASSWORD = `scrypt$${ "00".repeat(16) }$${ "00".repeat(32) }`;

export interface SessionAuth {
  user: User;
  csrf: string;
}

export interface AuthResult extends SessionAuth {
  token: string;
  customer: Customer;
}

export interface RankedResource {
  resource: Resource;
  score: number;
  reasons: string[];
  alreadyUsed: boolean;
}

export interface ApiTokenCreated {
  id: string;
  name: string;
  token: string;
  library: boolean;
  readOnly: boolean;
  workspaceIds: string[];
}

export interface HubOptions {
  billing?: BillingRuntime;
  stripeClient?: StripeClient | null;
  waffoClient?: WaffoClient | null;
  entitlements?: EntitlementPolicy;
  membershipModel?: "workspace" | "organization";
  installationModel?: "multi-organization" | "single-organization";
}

export function userActor(userId: string): Actor {
  return { type: "user", userId };
}

const TASK_CLAIM_LEASE_MS = 30 * 60 * 1000;

function nowIso(): string {
  return new Date().toISOString();
}

function actorLabel(actor: Actor): string {
  return actor.type === "user" ? `user:${actor.userId}` : `token:${actor.tokenId}`;
}

function requireBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new HubError("validation", `${label} must be true or false`);
  return value;
}

function isoDate(value: unknown, label: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new HubError("validation", `${label} must be an ISO date`);
  }
  return new Date(value).toISOString();
}

function defaultSubmittedAt(status: string, stamp: string): string | null {
  return status === "submitted" || status === "live" ? stamp : null;
}

interface SubmissionFacts {
  liveUrl: string;
  evidenceUrl: string;
  content: string;
}

interface PaidDetail {
  paidAmount: string | null;
  paidCurrency: string | null;
  paidAt: string | null;
}

/** Merges paid detail sent in input over the stored values. Detail is cleared when paid is false. */
function resolvePaidDetail(input: Record<string, unknown>, paid: boolean, existing: PaidDetail): PaidDetail {
  const amount = optionalPaidAmount(input.paidAmount);
  const currency = optionalPaidCurrency(input.paidCurrency);
  const paidAt = isoDate(input.paidAt, "Paid at");
  if (!paid) {
    if (amount || currency || paidAt) throw new HubError("validation", "Paid amount, currency and date need paid set to true.");
    return { paidAmount: null, paidCurrency: null, paidAt: null };
  }
  const resolved = {
    paidAmount: amount === undefined ? existing.paidAmount : amount,
    paidCurrency: currency === undefined ? existing.paidCurrency : currency,
    paidAt: paidAt === undefined ? existing.paidAt : paidAt,
  };
  if (resolved.paidAmount && !resolved.paidCurrency) throw new HubError("validation", "A paid amount needs a paid currency.");
  return resolved;
}

function optionalPaidAmount(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const text = typeof value === "string" ? value.trim() : "";
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new HubError("validation", "Paid amount must be a decimal number, such as 19.99");
  return text;
}

function optionalPaidCurrency(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const text = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(text)) throw new HubError("validation", "Paid currency must be a 3-letter ISO code, such as USD");
  return text;
}

/**
 * Receipt rules from the agent workbench: a submission needs the directory's receipt before it counts as submitted,
 * a live page before it counts as live, and a blocked record must say where the work stopped.
 */
function submissionFactError(status: string, facts: SubmissionFacts): string | null {
  if (status === "submitted" && !facts.evidenceUrl) {
    return "A submitted record needs evidenceUrl, the directory's receipt. Without a receipt, record pending_check.";
  }
  if (status === "live" && !facts.liveUrl) {
    return "A live record needs liveUrl, an accessible page that links to the product.";
  }
  if (status === "blocked" && !facts.content.trim()) {
    return "A blocked record needs content: the blocker and the resume point.";
  }
  return null;
}

/**
 * Records saved before these rules may lack their proof. They stay editable while their status is unchanged, but
 * entering a status without its proof, or clearing an existing proof, is still rejected.
 */
function checkSubmissionFacts(
  status: string,
  facts: SubmissionFacts,
  previous?: SubmissionFacts & { status: string },
): void {
  const error = submissionFactError(status, facts);
  if (!error) return;
  if (previous && previous.status === status && submissionFactError(status, previous)) return;
  throw new HubError("validation", error);
}

export interface ResourceWriteFields {
  workspaceId?: string | null;
  name?: string;
  url?: string;
  categories?: string[];
  region?: string;
  language?: string;
  costModel?: string;
  followType?: string;
  qualityScore?: number | null;
  evidence?: string;
  confidence?: number;
  status?: string;
  lastVerifiedAt?: string | null;
  verifyIntervalDays?: number;
  sources?: string[];
  notes?: string;
}

export interface ResourceImportResult {
  dryRun: boolean;
  columns: { header: string; field: string | null }[];
  rows: number;
  importable: number;
  imported: number;
  /** Whether all importable rows fit the plan's resource limit. A commit is rejected when they do not. */
  fitsPlan: boolean;
  duplicates: { row: number; url: string; reason: string }[];
  invalid: { row: number; reason: string }[];
}

const IMPORT_HEADER_FIELDS: Record<string, string> = {
  name: "name",
  url: "url",
  categories: "categories",
  region: "region",
  language: "language",
  cost_model: "costModel",
  follow_type: "followType",
  follow: "followType",
  evidence: "evidence",
  confidence: "confidence",
  sources: "sources",
  notes: "notes",
};
const IMPORT_LIST_FIELDS = new Set(["categories", "sources"]);
const IMPORT_DEFAULT_EVIDENCE = "Imported from CSV; not reviewed yet.";
const MAX_IMPORT_ROWS = 2000;

export class Hub {
  private readonly billing: BillingRuntime;
  private readonly stripeClient: StripeClient | null;
  private readonly waffoClient: WaffoClient | null;
  private readonly entitlements: EntitlementPolicy;
  private readonly membershipModel: "workspace" | "organization";
  private readonly installationModel: "multi-organization" | "single-organization";

  constructor(
    private readonly db: Db,
    options: HubOptions = {},
  ) {
    this.billing = options.billing ?? localBillingRuntime();
    this.stripeClient = options.stripeClient ?? null;
    this.waffoClient = options.waffoClient ?? null;
    this.entitlements = options.entitlements ?? unlimitedEntitlements;
    this.membershipModel = options.membershipModel ?? "workspace";
    this.installationModel = options.installationModel ?? "multi-organization";
  }

  get billingRuntime(): BillingRuntime {
    return this.billing;
  }

  /** True when any external provider (Stripe test or Waffo test) owns subscription state. */
  get externalBillingEnabled(): boolean {
    return this.billing.mode === "stripe_test" || this.billing.waffo !== null;
  }

  async recordRequest(clientClass: string, surface: string): Promise<void> {
    await this.db.run(
      `INSERT INTO agent_visits (day, client_class, surface, requests) VALUES (?, ?, ?, 1)
       ON CONFLICT (day, client_class, surface) DO UPDATE SET requests = agent_visits.requests + 1`,
      [new Date().toISOString().slice(0, 10), clientClass, surface],
    );
  }

  async signUp(input: Record<string, unknown>): Promise<AuthResult> {
    if (this.installationModel === "single-organization" && (await this.hasInstalledOrganization())) {
      throw new HubError("invitation_required", "This installation is already set up. Join it with an invitation.", 403);
    }
    const email = requireEmail(input.email);
    const password = requirePassword(input.password);
    const displayName = requireText(input.displayName, "Name", 120);
    const customerName = requireText(input.customerName, "Customer name", 160);
    const passwordHash = await hashPassword(password);
    const stamp = nowIso();
    try {
      return await this.db.transaction(async () => {
        const userId = randomUUID();
        const customerId = randomUUID();
        await this.db.run(
          `INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)`,
          [userId, email, displayName, passwordHash, stamp],
        );
        await this.db.run(`INSERT INTO customers (id, name, created_at) VALUES (?, ?, ?)`, [customerId, customerName, stamp]);
        await this.db.run(
          `INSERT INTO customer_members (id, customer_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)`,
          [randomUUID(), customerId, userId, stamp],
        );
        if (this.installationModel === "single-organization") {
          await this.db.run(`INSERT INTO installation (id, customer_id, created_at) VALUES ('primary', ?, ?)`, [customerId, stamp]);
        } else {
          await this.entitlements.provisionCustomer(customerId, stamp);
        }
        const session = await this.openSession(userId, stamp);
        const user = await this.requireUser(userId);
        const customer = await this.requireCustomerForUser(userId, customerId);
        return { user, customer, ...session };
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        if (this.installationModel === "single-organization" && (await this.hasInstalledOrganization())) {
          throw new HubError("invitation_required", "This installation is already set up. Join it with an invitation.", 403);
        }
        throw new HubError("conflict", "An account with this email already exists", 409);
      }
      throw err;
    }
  }

  async hasInstalledOrganization(): Promise<boolean> {
    if (this.installationModel !== "single-organization") return false;
    return Boolean(await this.db.get(`SELECT id FROM installation WHERE id = 'primary'`));
  }

  async createCustomerInvitation(
    actor: Actor,
    customerId: string,
    input: { email: unknown },
  ): Promise<{ email: string; token: string; expiresAt: string }> {
    if (actor.type !== "user" || (await this.customerRole(actor.userId, customerId)) !== "owner") {
      throw forbidden("Only the organization owner can invite members");
    }
    const email = requireEmail(input.email);
    const existing = await this.db.get<SqlRow>(
      `SELECT user_id FROM customer_members m JOIN users u ON u.id = m.user_id
       WHERE m.customer_id = ? AND lower(u.email) = ?`,
      [customerId, email],
    );
    if (existing) throw new HubError("conflict", "That person is already a member", 409);

    const token = newSecret("bhi");
    const stamp = nowIso();
    const expiresAt = new Date(Date.parse(stamp) + 7 * DAY_MS).toISOString();
    await this.db.transaction(async () => {
      await this.ensureWritesOpen(customerId);
      await this.db.run(
        `UPDATE customer_invitations SET expires_at = ? WHERE customer_id = ? AND lower(email) = ? AND accepted_at IS NULL`,
        [stamp, customerId, email],
      );
      await this.db.run(
        `INSERT INTO customer_invitations (id, customer_id, email, token_hash, created_by_user_id, created_at, expires_at, accepted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
        [randomUUID(), customerId, email, sha256(token), actor.userId, stamp, expiresAt],
      );
      await this.audit(customerId, null, actor, "member.invite", "customer_invitation", email, { expiresAt });
    });
    return { email, token, expiresAt };
  }

  async acceptCustomerInvitation(input: Record<string, unknown>): Promise<AuthResult> {
    const email = requireEmail(input.email);
    const password = requirePassword(input.password);
    const token = requireText(input.invitationToken, "Invitation token", 256);
    const existingUser = await this.db.get<SqlRow>(`SELECT * FROM users WHERE lower(email) = ?`, [email]);
    if (existingUser && !(await verifyPassword(password, String(existingUser.password_hash)))) {
      throw new HubError("unauthorized", "Invalid email or password", 401);
    }
    const displayName = existingUser ? String(existingUser.display_name) : requireText(input.displayName, "Name", 120);
    const passwordHash = existingUser ? String(existingUser.password_hash) : await hashPassword(password);
    const stamp = nowIso();
    try {
      return await this.db.transaction(async () => {
        const invitation = await this.db.get<SqlRow>(
          `SELECT id, customer_id, email, expires_at, accepted_at FROM customer_invitations WHERE token_hash = ?`,
          [sha256(token)],
        );
        if (!invitation || invitation.accepted_at != null || Date.parse(String(invitation.expires_at)) <= Date.now()) {
          throw new HubError("invitation_invalid", "This invitation is invalid or has expired", 400);
        }
        if (String(invitation.email).toLowerCase() !== email) {
          throw new HubError("invitation_email", "Use the email address this invitation was sent to", 403);
        }
        const userId = existingUser ? String(existingUser.id) : randomUUID();
        const customerId = String(invitation.customer_id);
        await this.lockCustomer(customerId);
        await this.ensureWritesOpen(customerId);
        const accepted = await this.db.run(
          `UPDATE customer_invitations SET accepted_at = ? WHERE id = ? AND accepted_at IS NULL AND expires_at > ?`,
          [stamp, String(invitation.id), nowIso()],
        );
        if (accepted.changes !== 1) throw new HubError("invitation_invalid", "This invitation is invalid or has expired", 400);
        if (await this.customerRole(userId, customerId)) throw new HubError("conflict", "That person is already a member", 409);
        if (!(await this.isCountedMember(customerId, userId))) await this.ensureMemberCapacity(customerId);
        if (!existingUser) {
          await this.db.run(
            `INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)`,
            [userId, email, displayName, passwordHash, stamp],
          );
        }
        await this.db.run(
          `INSERT INTO customer_members (id, customer_id, user_id, role, created_at) VALUES (?, ?, ?, 'member', ?)`,
          [randomUUID(), customerId, userId, stamp],
        );
        await this.audit(customerId, null, userActor(userId), "member.accept_invitation", "customer_invitation", String(invitation.id), { email });
        const session = await this.openSession(userId, stamp);
        const user = await this.requireUser(userId);
        const customer = await this.requireCustomerForUser(userId, customerId);
        return { user, customer, ...session };
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new HubError("conflict", "An account with this email already exists", 409);
      throw err;
    }
  }

  async signIn(input: Record<string, unknown>): Promise<AuthResult> {
    const email = requireEmail(input.email);
    const password = requirePassword(input.password);
    const row = await this.db.get<SqlRow>(`SELECT * FROM users WHERE lower(email) = ?`, [email]);
    const ok = await verifyPassword(password, row ? String(row.password_hash) : DUMMY_PASSWORD);
    if (!row || !ok) throw new HubError("unauthorized", "Invalid email or password", 401);
    const stamp = nowIso();
    const session = await this.openSession(String(row.id), stamp);
    const user = mapUser(row);
    const customer = await this.firstCustomer(user.id);
    if (!customer) throw new HubError("forbidden", "This user has no customer", 403);
    return { user, customer, ...session };
  }

  async logout(rawToken: string): Promise<void> {
    await this.db.run(`DELETE FROM sessions WHERE token_hash = ?`, [sha256(rawToken)]);
  }

  async changePassword(actor: Actor, input: { currentPassword: unknown; newPassword: unknown; confirmPassword?: unknown }): Promise<void> {
    if (actor.type !== "user") throw forbidden("API tokens cannot change user passwords");
    const currentPassword = typeof input.currentPassword === "string" ? input.currentPassword : "";
    const newPassword = typeof input.newPassword === "string" ? input.newPassword : "";
    const confirmPassword = typeof input.confirmPassword === "string" ? input.confirmPassword : "";
    if (!currentPassword) throw new HubError("validation", "Current password is required", 400);
    if (newPassword.length < 8) throw new HubError("validation", "Password must be at least 8 characters", 400);
    if (newPassword.length > 200) throw new HubError("validation", "Password is too long", 400);
    if (confirmPassword !== newPassword) throw new HubError("validation", "New passwords do not match", 400);
    const row = await this.db.get<SqlRow>(`SELECT id, password_hash FROM users WHERE id = ?`, [actor.userId]);
    if (!row) throw notFound("User not found");
    const ok = await verifyPassword(currentPassword, String(row.password_hash));
    if (!ok) throw new HubError("validation", "Current password is incorrect", 400);
    const passwordHash = await hashPassword(newPassword);
    await this.db.run(`UPDATE users SET password_hash = ? WHERE id = ?`, [passwordHash, actor.userId]);
  }

  async authenticateSession(rawToken: string | undefined | null): Promise<SessionAuth | null> {
    if (!rawToken) return null;
    const row = await this.db.get<SqlRow>(
      `SELECT u.id, u.email, u.display_name, u.created_at, s.csrf_token, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
      [sha256(rawToken)],
    );
    if (!row) return null;
    if (Date.parse(String(row.expires_at)) <= Date.now()) return null;
    return { user: mapUser(row), csrf: String(row.csrf_token) };
  }

  /** Local CLI/MCP convenience. The HTTP API does not expose this; it trusts whoever can read the database file. */
  async localActorByEmail(email: unknown): Promise<Actor> {
    const normalized = requireEmail(email);
    const row = await this.db.get<SqlRow>(`SELECT id FROM users WHERE lower(email) = ?`, [normalized]);
    if (!row) throw new HubError("unauthorized", "Unknown user", 401);
    return userActor(String(row.id));
  }

  async actorFromApiToken(rawToken: string | undefined | null): Promise<Actor | null> {
    if (!rawToken) return null;
    const row = await this.db.get<SqlRow>(
      `SELECT id, customer_id, library_access, read_only FROM api_tokens WHERE token_hash = ? AND revoked_at IS NULL`,
      [sha256(rawToken)],
    );
    if (!row) return null;
    const grants = await this.db.all<SqlRow>(`SELECT workspace_id FROM api_token_workspaces WHERE token_id = ?`, [String(row.id)]);
    return {
      type: "token",
      tokenId: String(row.id),
      customerId: String(row.customer_id),
      library: Number(row.library_access) === 1,
      readOnly: Number(row.read_only) === 1,
      workspaceIds: new Set(grants.map((grant) => String(grant.workspace_id))),
    };
  }

  async createApiToken(
    actor: Actor,
    input: { customerId: string; name: unknown; library?: boolean; readOnly?: boolean; workspaceIds?: string[] },
  ): Promise<ApiTokenCreated> {
    await this.mustManageBilling(actor, input.customerId);
    const name = requireText(input.name, "Token name", 120);
    const workspaceIds = [...new Set(input.workspaceIds ?? [])];
    for (const workspaceId of workspaceIds) {
      const workspace = await this.workspaceRow(workspaceId);
      if (workspace.customer_id !== input.customerId) throw notFound("Workspace not found");
    }
    const stamp = nowIso();
    const id = randomUUID();
    const token = newSecret("bhk");
    const tokenHint = `${token.slice(0, 8)}…${token.slice(-4)}`;
    await this.db.transaction(async () => {
      await this.db.run(
        `INSERT INTO api_tokens (id, customer_id, created_by_user_id, name, token_hash, token_hint, library_access, read_only, revoked_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
        [id, input.customerId, actor.type === "user" ? actor.userId : "", name, sha256(token), tokenHint, input.library ? 1 : 0, input.readOnly ? 1 : 0, stamp],
      );
      for (const workspaceId of workspaceIds) {
        await this.db.run(`INSERT INTO api_token_workspaces (token_id, workspace_id) VALUES (?, ?)`, [id, workspaceId]);
      }
      await this.audit(input.customerId, null, actor, "api_token.create", "api_token", id, {
        name,
        library: Boolean(input.library),
        readOnly: Boolean(input.readOnly),
        workspaceIds,
      });
    });
    return { id, name, token, library: Boolean(input.library), readOnly: Boolean(input.readOnly), workspaceIds };
  }

  async listCustomers(actor: Actor): Promise<Customer[]> {
    if (actor.type === "token") {
      const row = await this.db.get<SqlRow>(`SELECT id, name, created_at FROM customers WHERE id = ?`, [actor.customerId]);
      if (!row) return [];
      return [mapCustomer({ ...row, role: "member" })];
    }
    const rows = await this.db.all<SqlRow>(
      `SELECT c.id, c.name, c.created_at, m.role
       FROM customers c JOIN customer_members m ON m.customer_id = c.id
       WHERE m.user_id = ? ORDER BY lower(c.name)`,
      [actor.userId],
    );
    return rows.map(mapCustomer);
  }

  async billingOverview(actor: Actor, customerId: string): Promise<BillingOverview> {
    await this.mustCustomerRead(actor, customerId);
    const [planRow, workspaces, members, resources, submissionsThisMonth, billing, invoices] = await Promise.all([
      this.planContext(customerId),
      this.count(`SELECT COUNT(*) AS n FROM workspaces WHERE customer_id = ?`, [customerId]),
      this.memberCount(customerId),
      this.count(`SELECT COUNT(*) AS n FROM resources WHERE customer_id = ?`, [customerId]),
      this.submissionsThisMonth(customerId),
      this.db.get<SqlRow>(`SELECT * FROM billing_customers WHERE customer_id = ?`, [customerId]),
      this.db.all<SqlRow>(
        `SELECT * FROM invoices WHERE customer_id = ? ORDER BY issued_at DESC`,
        [customerId],
      ),
    ]);
    const usage = { workspaces, members, resources, submissionsThisMonth };
    return {
      plan: planRow.plan,
      subscription: {
        status: planRow.status,
        currentPeriodEnd: planRow.currentPeriodEnd,
        pastDueSince: planRow.pastDueSince,
        graceUntil: planRow.graceUntil,
        writesBlocked: writesBlocked(planRow.status, planRow.graceUntil),
      },
      usage,
      billingCustomer: {
        provider: billing ? String(billing.provider) : "fake",
        providerCustomerId: billing ? String(billing.provider_customer_id) : "",
      },
      adapter: {
        mode: this.billing.mode,
        label: this.billing.label,
        liveKeysIgnored: this.billing.liveKeysIgnored,
        waffo: this.billing.waffo !== null,
      },
      invoices: invoices.map((invoice) => ({
        id: String(invoice.id),
        amountCents: Number(invoice.amount_cents),
        currency: String(invoice.currency),
        status: String(invoice.status),
        issuedAt: String(invoice.issued_at),
      })),
    };
  }

  async changePlan(actor: Actor, customerId: string, planCode: unknown): Promise<BillingOverview> {
    await this.mustManageBilling(actor, customerId);
    const code = oneOf(planCode, PLAN_CODES, "plan");
    const plan = await this.db.get<SqlRow>(`SELECT * FROM plans WHERE code = ?`, [code]);
    if (!plan) throw notFound("Plan not found");
    const stamp = nowIso();
    await this.db.transaction(async () => {
      const current = await this.planContext(customerId);
      const periodEnd = new Date(Date.parse(stamp) + 30 * DAY_MS).toISOString();
      await this.db.run(
        `UPDATE subscriptions
         SET plan_code = ?, status = 'active', current_period_end = ?, past_due_since = NULL, grace_until = NULL, updated_at = ?
         WHERE customer_id = ?`,
        [code, periodEnd, stamp, customerId],
      );
      if (Number(plan.price_cents) > 0) {
        await this.db.run(
          `INSERT INTO invoices (id, customer_id, subscription_id, amount_cents, currency, status, issued_at)
           VALUES (?, ?, ?, ?, 'USD', 'paid', ?)`,
          [randomUUID(), customerId, current.subscriptionId, Number(plan.price_cents), stamp],
        );
      }
      await this.audit(customerId, null, actor, "billing.plan", "subscription", current.subscriptionId, { plan: code });
    });
    return this.billingOverview(actor, customerId);
  }

  /** Fake billing adapter control. Lets a local operator simulate past-due without a payment provider. */
  async simulateBilling(
    actor: Actor,
    customerId: string,
    input: { status: unknown; graceUntil?: unknown; pastDueSince?: unknown },
  ): Promise<BillingOverview> {
    if (this.externalBillingEnabled) {
      throw new HubError("billing_external", "Past-due simulation is only available on the local billing adapter.", 400);
    }
    await this.mustManageBilling(actor, customerId);
    const status = oneOf(input.status, ["active", "past_due", "canceled"] as const, "status");
    const stamp = nowIso();
    const graceUntil = isoDate(input.graceUntil, "Grace until");
    const pastDueSince = isoDate(input.pastDueSince, "Past due since");
    await this.db.run(
      `UPDATE subscriptions
       SET status = ?, grace_until = ?, past_due_since = ?, updated_at = ?
       WHERE customer_id = ?`,
      [
        status,
        graceUntil === undefined ? null : graceUntil,
        status === "past_due" ? (pastDueSince === undefined ? stamp : pastDueSince) : null,
        stamp,
        customerId,
      ],
    );
    return this.billingOverview(actor, customerId);
  }

  async beginCheckout(
    actor: Actor,
    customerId: string,
    planCode: unknown,
    urls: { successUrl: string; cancelUrl: string },
  ): Promise<{ url: string }> {
    this.requireStripe();
    await this.mustManageBilling(actor, customerId);
    const code = oneOf(planCode, ["pro", "team"] as const, "plan");
    const priceId = code === "pro" ? this.billing.pricePro : this.billing.priceTeam;
    if (!priceId) throw new HubError("billing", "Stripe price is not configured", 500);
    await this.assertNoOtherProvider(customerId, "stripe");
    const providerCustomerId = await this.ensureStripeCustomer(actor, customerId);
    const session = await this.stripeClient!.createCheckoutSession({
      customer: providerCustomerId,
      priceId,
      successUrl: urls.successUrl,
      cancelUrl: urls.cancelUrl,
      clientReferenceId: customerId,
      metadata: { customerId, planCode: code },
    });
    await this.audit(customerId, null, actor, "billing.checkout", "subscription", customerId, { plan: code });
    return { url: session.url };
  }

  async beginPortal(actor: Actor, customerId: string, returnUrl: string): Promise<{ url: string }> {
    this.requireStripe();
    await this.mustManageBilling(actor, customerId);
    const row = await this.db.get<SqlRow>(`SELECT provider, provider_customer_id FROM billing_customers WHERE customer_id = ?`, [
      customerId,
    ]);
    const providerCustomerId = row ? String(row.provider_customer_id) : "";
    if (!row || String(row.provider) !== "stripe" || !providerCustomerId.startsWith("cus_")) {
      throw new HubError("billing_local", "Start a Stripe test subscription before opening the billing portal.", 400);
    }
    const session = await this.stripeClient!.createPortalSession({ customer: providerCustomerId, returnUrl });
    return { url: session.url };
  }

  async beginWaffoCheckout(
    actor: Actor,
    customerId: string,
    planCode: unknown,
    urls: { successUrl: string },
  ): Promise<{ url: string }> {
    this.requireWaffo();
    await this.mustManageBilling(actor, customerId);
    const code = oneOf(planCode, ["pro", "team"] as const, "plan");
    const waffo = this.billing.waffo!;
    await this.assertNoOtherProvider(customerId, "waffo");
    const session = await this.waffoClient!.createCheckout({
      productId: code === "pro" ? waffo.productPro : waffo.productTeam,
      buyerIdentity: customerId,
      successUrl: urls.successUrl,
      metadata: { customerId, planCode: code },
    });
    // Bind only after the session exists, so a failed checkout leaves the existing binding untouched.
    await this.db.run(`UPDATE billing_customers SET provider = 'waffo', provider_customer_id = ? WHERE customer_id = ?`, [
      customerId,
      customerId,
    ]);
    await this.audit(customerId, null, actor, "billing.checkout", "subscription", customerId, { plan: code, provider: "waffo" });
    return { url: session.url };
  }

  async beginWaffoPortal(actor: Actor, customerId: string): Promise<{ url: string }> {
    this.requireWaffo();
    await this.mustManageBilling(actor, customerId);
    const row = await this.db.get<SqlRow>(`SELECT provider FROM billing_customers WHERE customer_id = ?`, [customerId]);
    if (!row || String(row.provider) !== "waffo") {
      throw new HubError("billing_local", "Start a Waffo test subscription before opening the billing portal.", 400);
    }
    const session = await this.waffoClient!.createPortalLink({ storeId: this.billing.waffo!.storeId, buyerIdentity: customerId });
    return { url: session.url };
  }

  /**
   * Apply one verified Stripe event onto the local subscription, invoice, grace, and quota state.
   * Pass `now` in tests to move the grace window.
   */
  async applyBillingEvent(event: ProviderEvent, options?: { now?: string }): Promise<{ applied: boolean; duplicate: boolean; ignored: boolean }> {
    if (this.billing.mode !== "stripe_test") {
      throw new HubError("billing_local", "Stripe webhooks are ignored while billing is local (fake).", 400);
    }
    return this.applyProviderEvent("stripe", event, options);
  }

  /** Apply one verified Waffo event. Same state machine as Stripe; only the provider namespace differs. */
  async applyWaffoEvent(event: ProviderEvent, options?: { now?: string }): Promise<{ applied: boolean; duplicate: boolean; ignored: boolean }> {
    if (!this.billing.waffo) {
      throw new HubError("billing_local", "Waffo webhooks are ignored because Waffo test keys are not configured.", 400);
    }
    return this.applyProviderEvent("waffo", event, options);
  }

  private async applyProviderEvent(
    provider: "stripe" | "waffo",
    event: ProviderEvent,
    options?: { now?: string },
  ): Promise<{ applied: boolean; duplicate: boolean; ignored: boolean }> {
    const stamp = options?.now ?? nowIso();
    let duplicate = false;
    let ignored = event.type === "ignored";
    let applied = false;
    await this.db.transaction(async () => {
      const fresh = await this.rememberBillingEvent(provider, event.id, event.type === "ignored" ? event.originalType : event.type);
      if (!fresh) {
        duplicate = true;
        ignored = false;
        return;
      }
      if (event.type === "ignored") return;
      const customerId = await this.customerIdForProvider(provider, event.providerCustomerId, event.customerId);
      if (!customerId) {
        ignored = true;
        return;
      }
      if (event.type === "subscription.upsert" || event.type === "subscription.deleted") {
        await this.applySubscriptionEvent(provider, customerId, event, stamp);
      } else if (event.type === "invoice.paid" || event.type === "invoice.payment_failed") {
        await this.applyInvoiceEvent(customerId, event, stamp);
      }
      applied = true;
      ignored = false;
    });
    return { applied, duplicate, ignored };
  }

  async listCustomerMembers(
    actor: Actor,
    customerId: string,
  ): Promise<Array<{ userId: string; email: string; displayName: string; role: CustomerRole }>> {
    await this.mustCustomerRead(actor, customerId);
    const rows = await this.db.all<SqlRow>(
      `SELECT u.id, u.email, u.display_name, m.role
       FROM customer_members m JOIN users u ON u.id = m.user_id
       WHERE m.customer_id = ? ORDER BY lower(u.email)`,
      [customerId],
    );
    return rows.map((row) => ({
      userId: String(row.id),
      email: String(row.email),
      displayName: String(row.display_name),
      role: String(row.role) as CustomerRole,
    }));
  }

  async listWorkspaceMembers(
    actor: Actor,
    workspaceId: string,
  ): Promise<Array<{ userId: string; email: string; displayName: string; role: string }>> {
    if (this.membershipModel === "organization") return [];
    await this.mustWorkspace(actor, workspaceId, "read");
    const rows = await this.db.all<SqlRow>(
      `SELECT u.id, u.email, u.display_name, wm.role
       FROM workspace_members wm JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = ? ORDER BY lower(u.email)`,
      [workspaceId],
    );
    return rows.map((row) => ({
      userId: String(row.id),
      email: String(row.email),
      displayName: String(row.display_name),
      role: String(row.role),
    }));
  }

  async listApiTokens(
    actor: Actor,
    customerId: string,
  ): Promise<Array<{ id: string; name: string; tokenHint: string; library: boolean; readOnly: boolean; workspaceIds: string[]; createdAt: string; revokedAt: string | null }>> {
    await this.mustManageBilling(actor, customerId);
    const rows = await this.db.all<SqlRow>(
      `SELECT id, name, token_hint, library_access, read_only, created_at, revoked_at FROM api_tokens WHERE customer_id = ? ORDER BY created_at DESC`,
      [customerId],
    );
    if (!rows.length) return [];
    const grants = await this.db.all<SqlRow>(
      `SELECT g.token_id, g.workspace_id
       FROM api_token_workspaces g
       JOIN api_tokens t ON t.id = g.token_id
       WHERE t.customer_id = ?`,
      [customerId],
    );
    const byToken = new Map<string, string[]>();
    for (const grant of grants) {
      const tokenId = String(grant.token_id);
      const list = byToken.get(tokenId) ?? [];
      list.push(String(grant.workspace_id));
      byToken.set(tokenId, list);
    }
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      tokenHint: String(row.token_hint || ""),
      library: Number(row.library_access) === 1,
      readOnly: Number(row.read_only) === 1,
      workspaceIds: byToken.get(String(row.id)) ?? [],
      createdAt: String(row.created_at),
      revokedAt: row.revoked_at == null ? null : String(row.revoked_at),
    }));
  }

  async revokeApiToken(actor: Actor, customerId: string, tokenId: string): Promise<void> {
    await this.mustManageBilling(actor, customerId);
    await this.db.transaction(async () => {
      const result = await this.db.run(
        `UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND customer_id = ? AND revoked_at IS NULL`,
        [nowIso(), tokenId, customerId],
      );
      if (result.changes === 0) {
        const existing = await this.db.get(
          `SELECT id FROM api_tokens WHERE id = ? AND customer_id = ?`,
          [tokenId, customerId],
        );
        if (!existing) throw notFound("API token not found");
        return;
      }
      await this.audit(customerId, null, actor, "api_token.revoke", "api_token", tokenId, {});
    });
  }

  async getProduct(actor: Actor, workspaceId: string, productId: string): Promise<Product> {
    await this.mustWorkspace(actor, workspaceId, "read");
    return this.requireProduct(workspaceId, productId);
  }

  async getCampaign(actor: Actor, workspaceId: string, campaignId: string): Promise<Campaign> {
    await this.mustWorkspace(actor, workspaceId, "read");
    return this.requireCampaign(workspaceId, campaignId);
  }

  async listResourceActivity(actor: Actor, resourceId: string): Promise<Activity[]> {
    const resource = await this.getResource(actor, resourceId);
    const scope = await this.libraryScope(actor, resource.customerId, false);
    const rows = await this.db.all<SqlRow>(
      `SELECT * FROM activity_log WHERE customer_id = ? AND entity_id = ?${scope.sql} ORDER BY created_at DESC LIMIT 30`,
      [resource.customerId, resource.id, ...scope.params],
    );
    return rows.map(mapActivity);
  }

  async addCustomerMember(
    actor: Actor,
    customerId: string,
    input: Record<string, unknown>,
  ): Promise<{ userId: string; role: CustomerRole }> {
    await this.mustManageBilling(actor, customerId);
    const email = requireEmail(input.email);
    const role = oneOf(
      input.role,
      this.membershipModel === "organization" ? (["member"] as const) : (["billing_admin", "member"] as const),
      "role",
    );
    if (role === "billing_admin") {
      const actorRole = await this.customerRole(actor.type === "user" ? actor.userId : "", customerId);
      if (actorRole !== "owner") throw forbidden("Only an owner can add a billing admin");
    }
    const user = await this.db.get<SqlRow>(`SELECT id FROM users WHERE lower(email) = ?`, [email]);
    if (!user) throw new HubError("not_found", "That person needs an account before they can be added", 404);
    await this.db.transaction(async () => {
      await this.lockCustomer(customerId);
      await this.ensureWritesOpen(customerId);
      const existing = await this.db.get(`SELECT id FROM customer_members WHERE customer_id = ? AND user_id = ?`, [
        customerId,
        String(user.id),
      ]);
      if (existing) throw new HubError("conflict", "That person is already a customer member", 409);
      if (!(await this.isCountedMember(customerId, String(user.id)))) await this.ensureMemberCapacity(customerId);
      await this.db.run(
        `INSERT INTO customer_members (id, customer_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)`,
        [randomUUID(), customerId, String(user.id), role, nowIso()],
      );
      await this.audit(customerId, null, actor, "member.add", "customer_member", String(user.id), { role, email });
    });
    return { userId: String(user.id), role };
  }

  async addWorkspaceMember(
    actor: Actor,
    workspaceId: string,
    input: { email: unknown; role: unknown },
  ): Promise<void> {
    if (this.membershipModel === "organization") throw notFound("Workspace-specific roles are disabled");
    const workspace = await this.workspaceRow(workspaceId);
    await this.mustManageWorkspace(actor, workspace);
    const email = requireEmail(input.email);
    const role = oneOf(input.role, WORKSPACE_ROLES, "role");
    const user = await this.db.get<SqlRow>(`SELECT id FROM users WHERE lower(email) = ?`, [email]);
    if (!user) throw new HubError("not_found", "That person needs an account before they can be added", 404);
    await this.db.transaction(async () => {
      await this.lockCustomer(workspace.customer_id);
      await this.ensureWritesOpen(workspace.customer_id);
      const existing = await this.db.get<{ id: string }>(`SELECT id FROM workspace_members WHERE workspace_id = ? AND user_id = ?`, [
        workspaceId,
        String(user.id),
      ]);
      if (!existing && !(await this.isCountedMember(workspace.customer_id, String(user.id)))) {
        await this.ensureMemberCapacity(workspace.customer_id);
      }
      if (existing) {
        await this.db.run(`UPDATE workspace_members SET role = ? WHERE id = ?`, [role, String(existing.id)]);
      } else {
        await this.db.run(
          `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)`,
          [randomUUID(), workspaceId, String(user.id), role, nowIso()],
        );
      }
      await this.audit(workspace.customer_id, workspaceId, actor, "workspace.member", "workspace_member", String(user.id), { role });
    });
  }

  async createWorkspace(actor: Actor, input: { customerId: string; name: unknown }): Promise<Workspace> {
    await this.mustManageBilling(actor, input.customerId);
    const name = requireText(input.name, "Workspace name", 160);
    const stamp = nowIso();
    const id = randomUUID();
    await this.db.transaction(async () => {
      await this.ensureWritesOpen(input.customerId);
      await this.ensureWorkspaceCapacity(input.customerId);
      try {
        await this.db.run(`INSERT INTO workspaces (id, customer_id, name, created_at) VALUES (?, ?, ?, ?)`, [
          id,
          input.customerId,
          name,
          stamp,
        ]);
      } catch (err) {
        if (isUniqueViolation(err)) throw new HubError("conflict", "A workspace with this name already exists", 409);
        throw err;
      }
      if (actor.type === "user" && this.membershipModel === "workspace") {
        await this.db.run(
          `INSERT INTO workspace_members (id, workspace_id, user_id, role, created_at) VALUES (?, ?, ?, 'admin', ?)`,
          [randomUUID(), id, actor.userId, stamp],
        );
      }
      await this.audit(input.customerId, id, actor, "workspace.create", "workspace", id, { name });
    });
    return this.getWorkspace(actor, id);
  }

  async listWorkspaces(actor: Actor, customerId: string): Promise<Workspace[]> {
    if (actor.type === "token") {
      if (actor.customerId !== customerId) throw forbidden("Token cannot access this customer");
      if (actor.workspaceIds.size === 0) return [];
      const ids = [...actor.workspaceIds];
      const rows = await this.db.all<SqlRow>(
        `SELECT id, customer_id, name, created_at FROM workspaces
         WHERE customer_id = ? AND id IN (${ids.map(() => "?").join(", ")}) ORDER BY lower(name)`,
        [customerId, ...ids],
      );
      return rows.map((row) => mapWorkspace({ ...row, member_role: "writer" }));
    }
    const role = await this.mustCustomerMember(actor.userId, customerId);
    const rows = await this.db.all<SqlRow>(
      `SELECT w.id, w.customer_id, w.name, w.created_at, m.role AS member_role
       FROM workspaces w
       LEFT JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = ?
       WHERE w.customer_id = ?
       ORDER BY lower(w.name)`,
      [actor.userId, customerId],
    );
    const privileged = role === "owner" || role === "billing_admin";
    return rows.filter((row) => this.membershipModel === "organization" || privileged || row.member_role).map(mapWorkspace);
  }

  async getWorkspace(actor: Actor, workspaceId: string): Promise<Workspace> {
    await this.mustWorkspace(actor, workspaceId, "read");
    const row = await this.workspaceRow(workspaceId);
    if (actor.type === "token") return mapWorkspace({ ...row, member_role: "writer" });
    const member = await this.db.get<SqlRow>(
      `SELECT role AS member_role FROM workspace_members WHERE workspace_id = ? AND user_id = ?`,
      [workspaceId, actor.userId],
    );
    return mapWorkspace({ ...row, member_role: member?.member_role ?? null });
  }

  async searchResources(
    actor: Actor,
    input: { customerId: string; workspaceId?: string | null; q?: string; status?: string },
  ): Promise<Resource[]> {
    const params: unknown[] = [input.customerId];
    let visibility = "";
    if (input.workspaceId) {
      const workspace = await this.mustWorkspace(actor, input.workspaceId, "read");
      if (workspace.customer_id !== input.customerId) throw notFound("Workspace not found");
      visibility = ` AND (workspace_id IS NULL OR workspace_id = ?)`;
      params.push(input.workspaceId);
    } else {
      const scoped = await this.libraryScope(actor, input.customerId, true);
      visibility = scoped.sql;
      params.push(...scoped.params);
    }
    let filter = "";
    if (input.q?.trim()) {
      const like = likeContains(input.q);
      filter += ` AND (lower(name) LIKE ? ESCAPE '\\' OR lower(url) LIKE ? ESCAPE '\\' OR lower(evidence) LIKE ? ESCAPE '\\' OR lower(notes) LIKE ? ESCAPE '\\')`;
      params.push(like, like, like, like);
    }
    if (input.status) {
      filter += ` AND status = ?`;
      params.push(oneOf(input.status, RESOURCE_STATUSES, "status"));
    }
    const rows = await this.db.all<SqlRow>(
      `SELECT * FROM resources WHERE customer_id = ?${visibility}${filter} ORDER BY lower(name)`,
      params,
    );
    return rows.map(mapResource);
  }

  async getResource(actor: Actor, resourceId: string): Promise<Resource> {
    const resource = await this.resourceRow(resourceId);
    await this.assertResourceVisible(actor, resource);
    return resource;
  }

  async createResource(actor: Actor, input: Record<string, unknown> & { customerId: string }): Promise<Resource> {
    const parsed = this.parseResourceWrite(input, true);
    const workspaceId = parsed.workspaceId ?? null;
    if (workspaceId) {
      const workspace = await this.mustWorkspace(actor, workspaceId, "write");
      if (workspace.customer_id !== input.customerId) throw notFound("Workspace not found");
    } else {
      await this.mustLibrary(actor, input.customerId, true);
    }
    const stamp = nowIso();
    const id = await this.db.transaction(async () => {
      await this.ensureWritesOpen(input.customerId);
      await this.ensureResourceCapacity(input.customerId);
      const created = await this.insertResource(input.customerId, workspaceId, parsed, stamp);
      await this.audit(input.customerId, workspaceId, actor, "resource.create", "resource", created, { name: parsed.name, url: parsed.url });
      return created;
    });
    return this.getResource(actor, id);
  }

  /**
   * Imports a CSV resource list. A dry run previews the field mapping, duplicates and invalid rows.
   * A commit inserts every importable row or none: capacity is checked for the whole batch first.
   */
  async importResources(
    actor: Actor,
    input: { customerId: string; workspaceId?: unknown; csv: unknown; dryRun?: unknown },
  ): Promise<ResourceImportResult> {
    const { customerId } = input;
    const workspaceId = input.workspaceId == null || input.workspaceId === "" ? null : requireText(input.workspaceId, "Workspace");
    const dryRun = input.dryRun !== false;
    if (workspaceId) {
      const workspace = await this.mustWorkspace(actor, workspaceId, "write");
      if (workspace.customer_id !== customerId) throw notFound("Workspace not found");
    } else {
      await this.mustLibrary(actor, customerId, true);
    }
    if (dryRun) {
      const { result, rowsToInsert } = await this.planResourceImport(customerId, workspaceId, input.csv, true);
      return { ...result, fitsPlan: await this.resourcesFitPlan(customerId, rowsToInsert.length) };
    }

    const stamp = nowIso();
    return this.db.transaction(async () => {
      await this.ensureWritesOpen(customerId);
      await this.lockCustomer(customerId);
      const { result, rowsToInsert } = await this.planResourceImport(customerId, workspaceId, input.csv, false);
      if (rowsToInsert.length === 0) return result;
      await this.ensureResourceCapacity(customerId, rowsToInsert.length);
      for (const row of rowsToInsert) await this.insertResource(customerId, workspaceId, row, stamp);
      await this.audit(customerId, workspaceId, actor, "resource.import", "resource", workspaceId ?? customerId, {
        imported: rowsToInsert.length,
        duplicates: result.duplicates.length,
        invalid: result.invalid.length,
      });
      return { ...result, dryRun: false, imported: rowsToInsert.length };
    });
  }

  private async planResourceImport(
    customerId: string,
    workspaceId: string | null,
    csv: unknown,
    dryRun: boolean,
  ): Promise<{ result: ResourceImportResult; rowsToInsert: ResourceWriteFields[] }> {
    if (typeof csv !== "string" || !csv.trim()) throw new HubError("validation", "CSV text is required");
    const records = parseCsv(csv);
    const [header = [], ...dataRows] = records;
    const columns = header.map((raw) => {
      const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
      return { header: raw.trim(), field: IMPORT_HEADER_FIELDS[key] ?? null };
    });
    const mapped = columns.map((column) => column.field).filter((field): field is string => field !== null);
    if (new Set(mapped).size !== mapped.length) throw new HubError("validation", "Each CSV column can map to only one resource field");
    if (!mapped.includes("name") || !mapped.includes("url")) throw new HubError("validation", "CSV must include name and url columns");
    if (dataRows.length > MAX_IMPORT_ROWS) throw new HubError("validation", `CSV can contain at most ${MAX_IMPORT_ROWS} rows`);

    const existing = new Set(
      (await this.db.all<SqlRow>(`SELECT lower(url) AS url FROM resources WHERE customer_id = ? AND coalesce(workspace_id, '') = ?`, [
        customerId,
        workspaceId ?? "",
      ])).map((row) => String(row.url)),
    );
    const seen = new Set<string>();
    const rowsToInsert: ResourceWriteFields[] = [];
    const duplicates: ResourceImportResult["duplicates"] = [];
    const invalid: ResourceImportResult["invalid"] = [];
    let total = 0;
    dataRows.forEach((cells, index) => {
      const row = index + 2;
      if (cells.every((cell) => cell.trim() === "")) return;
      total += 1;
      const input: Record<string, unknown> = { evidence: IMPORT_DEFAULT_EVIDENCE, confidence: 0 };
      columns.forEach((column, position) => {
        const value = (cells[position] ?? "").trim();
        if (!column.field || value === "") return;
        input[column.field] = IMPORT_LIST_FIELDS.has(column.field) ? value.split(";").map((item) => item.trim()).filter(Boolean) : value;
      });
      let parsed: ResourceWriteFields;
      try {
        parsed = this.parseResourceWrite({ ...input, workspaceId }, true);
      } catch (err) {
        if (!(err instanceof HubError)) throw err;
        invalid.push({ row, reason: err.message });
        return;
      }
      const url = parsed.url ?? "";
      const key = url.toLowerCase();
      if (existing.has(key)) duplicates.push({ row, url, reason: "Already in this library" });
      else if (seen.has(key)) duplicates.push({ row, url, reason: "Repeated in this file" });
      else {
        seen.add(key);
        rowsToInsert.push(parsed);
      }
    });
    return {
      result: {
        dryRun,
        columns,
        rows: total,
        importable: rowsToInsert.length,
        imported: 0,
        fitsPlan: true,
        duplicates,
        invalid,
      },
      rowsToInsert,
    };
  }

  private async insertResource(customerId: string, workspaceId: string | null, parsed: ResourceWriteFields, stamp: string): Promise<string> {
    const id = randomUUID();
    try {
      await this.db.run(
        `INSERT INTO resources (
          id, customer_id, workspace_id, name, url, categories, region, language, cost_model, follow_type,
          quality_score, quality_rated, evidence, confidence, status, last_verified_at, verify_interval_days, sources, notes,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          customerId,
          workspaceId,
          parsed.name,
          parsed.url,
          JSON.stringify(parsed.categories),
          parsed.region,
          parsed.language,
          parsed.costModel,
          parsed.followType,
          parsed.qualityScore ?? 0,
          parsed.qualityScore == null ? 0 : 1,
          parsed.evidence,
          parsed.confidence,
          parsed.status,
          parsed.lastVerifiedAt,
          parsed.verifyIntervalDays,
          JSON.stringify(parsed.sources),
          parsed.notes,
          stamp,
          stamp,
        ],
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new HubError("conflict", "A resource with this URL already exists in this library scope", 409);
      throw err;
    }
    return id;
  }

  async updateResource(actor: Actor, resourceId: string, input: Record<string, unknown>): Promise<Resource> {
    const stamp = nowIso();
    await this.db.transaction(async () => {
      const current = await this.resourceRow(resourceId, true);
      if (current.workspaceId) await this.mustWorkspace(actor, current.workspaceId, "write");
      else await this.mustLibrary(actor, current.customerId, true);
      const parsed = this.parseResourceWrite(input, false);
      const sets: string[] = ["updated_at = ?"];
      const params: unknown[] = [stamp];
      const assign = (column: string, value: unknown) => {
        sets.push(`${column} = ?`);
        params.push(value);
      };
      const destination = parsed.workspaceId;
      if (destination !== undefined && destination !== current.workspaceId) {
        if (destination === null) {
          await this.mustLibrary(actor, current.customerId, true);
        } else {
          const target = await this.mustWorkspace(actor, destination, "write");
          if (target.customer_id !== current.customerId) throw notFound("Workspace not found");
          const reference = await this.db.get(
            `SELECT 1 FROM submissions WHERE resource_id = ? AND workspace_id <> ?
             UNION ALL SELECT 1 FROM outreach_accounts WHERE resource_id = ? AND workspace_id <> ?
             UNION ALL SELECT 1 FROM work_logs WHERE resource_id = ? AND (workspace_id IS NULL OR workspace_id <> ?)
             LIMIT 1`,
            [resourceId, destination, resourceId, destination, resourceId, destination],
          );
          if (reference) throw new HubError("conflict", "Resource has records outside the destination workspace", 409);
        }
        assign("workspace_id", destination);
      }
      if (parsed.name !== undefined) assign("name", parsed.name);
      if (parsed.url !== undefined) assign("url", parsed.url);
      if (parsed.categories !== undefined) assign("categories", JSON.stringify(parsed.categories));
      if (parsed.region !== undefined) assign("region", parsed.region);
      if (parsed.language !== undefined) assign("language", parsed.language);
      if (parsed.costModel !== undefined) assign("cost_model", parsed.costModel);
      if (parsed.followType !== undefined) assign("follow_type", parsed.followType);
      if (parsed.qualityScore !== undefined) {
        assign("quality_score", parsed.qualityScore ?? 0);
        assign("quality_rated", parsed.qualityScore === null ? 0 : 1);
      }
      if (parsed.evidence !== undefined) assign("evidence", parsed.evidence);
      if (parsed.confidence !== undefined) assign("confidence", parsed.confidence);
      if (parsed.status !== undefined) assign("status", parsed.status);
      if (parsed.lastVerifiedAt !== undefined) assign("last_verified_at", parsed.lastVerifiedAt);
      if (parsed.verifyIntervalDays !== undefined) assign("verify_interval_days", parsed.verifyIntervalDays);
      if (parsed.sources !== undefined) assign("sources", JSON.stringify(parsed.sources));
      if (parsed.notes !== undefined) assign("notes", parsed.notes);
      else if (typeof input.appendNotes === "string" && input.appendNotes.trim()) {
        const addition = requireText(input.appendNotes, "Appended notes", 4000);
        const row = await this.db.get<SqlRow>(`SELECT notes FROM resources WHERE id = ?`, [resourceId]);
        const existing = String(row?.notes ?? "");
        assign("notes", existing ? `${existing}\n${addition}` : addition);
      }
      params.push(resourceId);
      try {
        await this.db.run(`UPDATE resources SET ${sets.join(", ")} WHERE id = ?`, params);
      } catch (err) {
        if (isUniqueViolation(err)) throw new HubError("conflict", "A resource with this URL already exists in this library scope", 409);
        throw err;
      }
      await this.audit(current.customerId, current.workspaceId, actor, "resource.update", "resource", resourceId, { ...input, previousWorkspaceId: current.workspaceId });
    });
    return this.getResource(actor, resourceId);
  }

  async listProducts(actor: Actor, workspaceId: string): Promise<Product[]> {
    await this.mustWorkspace(actor, workspaceId, "read");
    const rows = await this.db.all<SqlRow>(`SELECT * FROM products WHERE workspace_id = ? ORDER BY lower(name)`, [workspaceId]);
    return rows.map(mapProduct);
  }

  async createProduct(actor: Actor, workspaceId: string, input: Record<string, unknown>): Promise<Product> {
    await this.mustWorkspace(actor, workspaceId, "write");
    const name = requireText(input.name, "Product name", 160);
    const url = optionalUrl(input.url) ?? "";
    const background = optionalText(input.background, "Background", 8000) ?? "";
    const categories = stringList(input.categories);
    const region = (optionalText(input.region, "Region", 80) ?? "").toLowerCase();
    const audience = optionalText(input.audience, "Audience", 500) ?? "";
    const stamp = nowIso();
    const id = randomUUID();
    const workspace = await this.workspaceRow(workspaceId);
    await this.db.transaction(async () => {
      await this.ensureWritesOpen(workspace.customer_id);
      try {
        await this.db.run(
          `INSERT INTO products (id, workspace_id, name, url, background, categories, region, audience, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, workspaceId, name, url, background, JSON.stringify(categories), region, audience, stamp, stamp],
        );
      } catch (err) {
        if (isUniqueViolation(err)) throw new HubError("conflict", "A product with this name already exists in the workspace", 409);
        throw err;
      }
      await this.audit(workspace.customer_id, workspaceId, actor, "product.create", "product", id, { name });
    });
    return this.requireProduct(workspaceId, id);
  }

  async updateProduct(actor: Actor, workspaceId: string, productId: string, input: Record<string, unknown>): Promise<Product> {
    await this.mustWorkspace(actor, workspaceId, "write");
    const current = await this.requireProduct(workspaceId, productId);
    const name = input.name === undefined ? current.name : requireText(input.name, "Product name", 160);
    const url = input.url === undefined ? current.url : (optionalUrl(input.url) ?? "");
    const background = input.background === undefined ? current.background : (optionalText(input.background, "Background", 8000) ?? "");
    const categories = input.categories === undefined ? current.categories : stringList(input.categories);
    const region = input.region === undefined ? current.region : (optionalText(input.region, "Region", 80) ?? "").toLowerCase();
    const audience = input.audience === undefined ? current.audience : (optionalText(input.audience, "Audience", 500) ?? "");
    const workspace = await this.workspaceRow(workspaceId);
    await this.db.transaction(async () => {
      await this.ensureWritesOpen(workspace.customer_id);
      try {
        await this.db.run(
          `UPDATE products SET name = ?, url = ?, background = ?, categories = ?, region = ?, audience = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`,
          [name, url, background, JSON.stringify(categories), region, audience, nowIso(), productId, workspaceId],
        );
      } catch (err) {
        if (isUniqueViolation(err)) throw new HubError("conflict", "A product with this name already exists in the workspace", 409);
        throw err;
      }
      await this.audit(workspace.customer_id, workspaceId, actor, "product.update", "product", productId, input);
    });
    return this.requireProduct(workspaceId, productId);
  }

  async listStrategies(actor: Actor, workspaceId: string): Promise<Strategy[]> {
    await this.mustWorkspace(actor, workspaceId, "read");
    const rows = await this.db.all<SqlRow>(`SELECT * FROM strategies WHERE workspace_id = ? ORDER BY lower(name)`, [workspaceId]);
    return rows.map(mapStrategy);
  }

  async createStrategy(actor: Actor, workspaceId: string, input: Record<string, unknown>): Promise<Strategy> {
    await this.mustWorkspace(actor, workspaceId, "write");
    const name = requireText(input.name, "Strategy name", 160);
    const budget = oneOf(input.budget ?? "low", BUDGETS, "budget");
    const followPreference = oneOf(input.followPreference ?? input.follow ?? "dofollow", FOLLOW_PREFERENCES, "follow preference");
    const categories = stringList(input.categories);
    const region = (optionalText(input.region, "Region", 80) ?? "").toLowerCase();
    const channel = oneOf(input.channel ?? "seo", CHANNELS, "channel");
    const notes = optionalText(input.notes, "Notes", 4000) ?? "";
    const stamp = nowIso();
    const id = randomUUID();
    const workspace = await this.workspaceRow(workspaceId);
    await this.db.transaction(async () => {
      await this.ensureWritesOpen(workspace.customer_id);
      try {
        await this.db.run(
          `INSERT INTO strategies (
            id, workspace_id, name, budget, follow_preference, categories, region, channel, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, workspaceId, name, budget, followPreference, JSON.stringify(categories), region, channel, notes, stamp, stamp],
        );
      } catch (err) {
        if (isUniqueViolation(err)) throw new HubError("conflict", "A strategy with this name already exists in the workspace", 409);
        throw err;
      }
      await this.audit(workspace.customer_id, workspaceId, actor, "strategy.create", "strategy", id, { name });
    });
    return this.requireStrategy(workspaceId, id);
  }

  async listCampaigns(actor: Actor, workspaceId: string, type?: string): Promise<Campaign[]> {
    await this.mustWorkspace(actor, workspaceId, "read");
    const rows = type
      ? await this.db.all<SqlRow>(`SELECT * FROM campaigns WHERE workspace_id = ? AND campaign_type = ? ORDER BY created_at DESC`, [workspaceId, oneOf(type, CAMPAIGN_TYPES, "campaign type")])
      : await this.db.all<SqlRow>(`SELECT * FROM campaigns WHERE workspace_id = ? ORDER BY created_at DESC`, [workspaceId]);
    return rows.map(mapCampaign);
  }

  async createCampaign(actor: Actor, workspaceId: string, input: Record<string, unknown>): Promise<Campaign> {
    await this.mustWorkspace(actor, workspaceId, "write");
    const name = requireText(input.name, "Campaign name", 160);
    const product = await this.requireProduct(workspaceId, requireText(input.productId, "Product"));
    const strategy = await this.requireStrategy(workspaceId, requireText(input.strategyId, "Strategy"));
    const status = oneOf(input.status ?? "draft", CAMPAIGN_STATUSES, "status") as CampaignStatus;
    const type = oneOf(input.type ?? "directory_submission", CAMPAIGN_TYPES, "campaign type") as CampaignType;
    const startsOn = isoDate(input.startsOn, "Start date") ?? null;
    const endsOn = isoDate(input.endsOn, "End date") ?? null;
    const notes = optionalText(input.notes, "Notes", 4000) ?? "";
    const stamp = nowIso();
    const id = randomUUID();
    const workspace = await this.workspaceRow(workspaceId);
    await this.db.transaction(async () => {
      await this.ensureWritesOpen(workspace.customer_id);
      await this.db.run(
        `INSERT INTO campaigns (
          id, workspace_id, product_id, strategy_id, name, campaign_type, status, starts_on, ends_on, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, workspaceId, product.id, strategy.id, name, type, status, startsOn, endsOn, notes, stamp, stamp],
      );
      await this.audit(workspace.customer_id, workspaceId, actor, "campaign.create", "campaign", id, { name, productId: product.id, strategyId: strategy.id });
    });
    return this.requireCampaign(workspaceId, id);
  }

  async updateCampaign(actor: Actor, workspaceId: string, campaignId: string, input: Record<string, unknown>): Promise<Campaign> {
    await this.mustWorkspace(actor, workspaceId, "write");
    const current = await this.requireCampaign(workspaceId, campaignId);
    const name = input.name === undefined ? current.name : requireText(input.name, "Campaign name", 160);
    const type = input.type === undefined ? current.type : (oneOf(input.type, CAMPAIGN_TYPES, "campaign type") as CampaignType);
    const status = input.status === undefined ? current.status : (oneOf(input.status, CAMPAIGN_STATUSES, "status") as CampaignStatus);
    const productId = input.productId === undefined ? current.productId : (await this.requireProduct(workspaceId, requireText(input.productId, "Product"))).id;
    const strategyId = input.strategyId === undefined ? current.strategyId : (await this.requireStrategy(workspaceId, requireText(input.strategyId, "Strategy"))).id;
    const startsOn = input.startsOn === undefined ? current.startsOn : (isoDate(input.startsOn, "Start date") ?? null);
    const endsOn = input.endsOn === undefined ? current.endsOn : (isoDate(input.endsOn, "End date") ?? null);
    const notes = input.notes === undefined ? current.notes : (optionalText(input.notes, "Notes", 4000) ?? "");
    const workspace = await this.workspaceRow(workspaceId);
    await this.db.transaction(async () => {
      await this.ensureWritesOpen(workspace.customer_id);
      await this.db.run(
        `UPDATE campaigns SET name = ?, campaign_type = ?, status = ?, product_id = ?, strategy_id = ?, starts_on = ?, ends_on = ?, notes = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
        [name, type, status, productId, strategyId, startsOn, endsOn, notes, nowIso(), campaignId, workspaceId],
      );
      await this.audit(workspace.customer_id, workspaceId, actor, "campaign.update", "campaign", campaignId, input);
    });
    return this.requireCampaign(workspaceId, campaignId);
  }

  async listOutreachAccounts(actor: Actor, workspaceId: string): Promise<OutreachAccount[]> {
    await this.mustWorkspace(actor, workspaceId, "read");
    const rows = await this.db.all<SqlRow>(`SELECT * FROM outreach_accounts WHERE workspace_id = ? ORDER BY lower(label)`, [workspaceId]);
    return rows.map(mapAccount);
  }

  async createOutreachAccount(actor: Actor, workspaceId: string, input: Record<string, unknown>): Promise<OutreachAccount> {
    assertNoPassword(input);
    await this.mustWorkspace(actor, workspaceId, "write");
    const label = requireText(input.label, "Label", 160);
    const loginIdentifier = requireText(input.loginIdentifier ?? input.login, "Login identifier", 320);
    const passwordManagerRef = optionalText(input.passwordManagerRef ?? input.credentialRef, "Password manager reference", 500) ?? "";
    const externalUserId = optionalText(input.externalUserId, "External user ID", 200) ?? "";
    const notes = optionalText(input.notes, "Notes", 2000) ?? "";
    const registered = input.registered === undefined ? false : requireBoolean(input.registered, "Registered");
    const resourceId = input.resourceId ? requireText(input.resourceId, "Resource") : null;
    const stamp = nowIso();
    const id = randomUUID();
    const workspace = await this.workspaceRow(workspaceId);
    await this.db.transaction(async () => {
      if (resourceId) this.assertResourceInWorkspace(await this.resourceRow(resourceId, true), workspace);
      await this.ensureWritesOpen(workspace.customer_id);
      await this.db.run(
        `INSERT INTO outreach_accounts (
          id, workspace_id, resource_id, label, login_identifier, password_manager_ref, external_user_id, notes, registered, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, workspaceId, resourceId, label, loginIdentifier, passwordManagerRef, externalUserId, notes, registered ? 1 : 0, stamp, stamp],
      );
      await this.audit(workspace.customer_id, workspaceId, actor, "account.create", "outreach_account", id, {
        label,
        loginIdentifier,
        passwordManagerRef,
        externalUserId,
      });
    });
    return this.requireAccount(workspaceId, id);
  }

  async updateOutreachAccount(actor: Actor, workspaceId: string, accountId: string, input: Record<string, unknown>): Promise<OutreachAccount> {
    assertNoPassword(input);
    await this.mustWorkspace(actor, workspaceId, "write");
    const current = await this.requireAccount(workspaceId, accountId);
    const label = input.label === undefined ? undefined : requireText(input.label, "Label", 160);
    const loginIdentifier = input.loginIdentifier === undefined && input.login === undefined
      ? undefined
      : requireText(input.loginIdentifier ?? input.login, "Login identifier", 320);
    const passwordManagerRef =
      input.passwordManagerRef === undefined && input.credentialRef === undefined
        ? undefined
        : optionalText(input.passwordManagerRef ?? input.credentialRef, "Password manager reference", 500) ?? "";
    const externalUserId = input.externalUserId === undefined ? undefined : optionalText(input.externalUserId, "External user ID", 200) ?? "";
    const notes = input.notes === undefined ? undefined : optionalText(input.notes, "Notes", 2000) ?? "";
    const registered = input.registered === undefined ? undefined : requireBoolean(input.registered, "Registered");
    let resourceId = current.resourceId;
    if (input.resourceId !== undefined) {
      if (input.resourceId === null || input.resourceId === "") {
        resourceId = null;
      } else {
        resourceId = requireText(input.resourceId, "Resource");
      }
    }
    const stamp = nowIso();
    const workspace = await this.workspaceRow(workspaceId);
    await this.db.transaction(async () => {
      if (resourceId) this.assertResourceInWorkspace(await this.resourceRow(resourceId, true), workspace);
      await this.ensureWritesOpen(workspace.customer_id);
      await this.db.run(
        `UPDATE outreach_accounts SET label = ?, login_identifier = ?, password_manager_ref = ?, external_user_id = ?, notes = ?,
          registered = ?, resource_id = ?, updated_at = ? WHERE id = ? AND workspace_id = ?`,
        [
          label ?? current.label,
          loginIdentifier ?? current.loginIdentifier,
          passwordManagerRef ?? current.passwordManagerRef,
          externalUserId ?? current.externalUserId,
          notes ?? current.notes,
          registered === undefined ? (current.registered ? 1 : 0) : (registered ? 1 : 0),
          resourceId,
          stamp,
          accountId,
          workspaceId,
        ],
      );
      await this.audit(workspace.customer_id, workspaceId, actor, "account.update", "outreach_account", accountId, input);
    });
    return this.requireAccount(workspaceId, accountId);
  }

  async listSubmissions(actor: Actor, workspaceId: string, filters: Record<string, unknown> = {}): Promise<Submission[]> {
    await this.mustWorkspace(actor, workspaceId, "read");
    const where = ["workspace_id = ?"];
    const params: unknown[] = [workspaceId];
    for (const [column, value] of linkObservations(filters)) {
      if (column === "actual_rel" && typeof value === "string" && value) {
        for (const token of value.split(" ")) {
          where.push(`replace(' ' || actual_rel || ' ', ?, '') <> (' ' || actual_rel || ' ')`);
          params.push(` ${token} `);
        }
      } else if (value === null) {
        where.push(`${column} IS NULL`);
      } else {
        where.push(`${column} = ?`);
        params.push(value);
      }
    }
    const rows = await this.db.all<SqlRow>(`SELECT * FROM submissions WHERE ${where.join(" AND ")} ORDER BY updated_at DESC`, params);
    return rows.map(mapSubmission);
  }

  private async saveLinkObservations(submissionId: string, input: Record<string, unknown>): Promise<void> {
    const fields = linkObservations(input);
    if (!fields.size) return;
    const assignments = [...fields.keys()].map((column) => `${column} = ?`).join(", ");
    await this.db.run(`UPDATE submissions SET ${assignments} WHERE id = ?`, [...fields.values(), submissionId]);
  }

  async draftSubmission(actor: Actor, workspaceId: string, input: Record<string, unknown>): Promise<Submission> {
    await this.mustWorkspace(actor, workspaceId, "write");
    const campaign = await this.requireCampaign(workspaceId, requireText(input.campaignId, "Campaign"));
    const resourceId = requireText(input.resourceId, "Resource");
    const workspace = await this.workspaceRow(workspaceId);
    const content = optionalText(input.content, "Content", 20000) ?? "";
    let accountId: string | null = null;
    if (input.accountId) {
      const account = await this.requireAccount(workspaceId, requireText(input.accountId, "Account"));
      accountId = account.id;
    }
    const stamp = nowIso();
    const id = await this.db.transaction(async () => {
      this.assertResourceInWorkspace(await this.resourceRow(resourceId, true), workspace);
      await this.ensureWritesOpen(workspace.customer_id);
      const existing = await this.db.get<SqlRow>(
        `SELECT * FROM submissions WHERE campaign_id = ? AND resource_id = ?`,
        [campaign.id, resourceId],
      );
      if (existing) {
        if (existing.status === "submitted" || existing.status === "live") {
          throw new HubError("conflict", "This submission was already sent. Record its outcome with submission record-fact instead.", 409);
        }
        await this.db.run(
          `UPDATE submissions SET content = ?, account_id = ?, updated_at = ? WHERE id = ?`,
          [content, accountId ?? existing.account_id, stamp, String(existing.id)],
        );
        await this.saveLinkObservations(String(existing.id), input);
        return String(existing.id);
      }
      const id = randomUUID();
      await this.ensureSubmissionCapacity(workspace.customer_id);
      await this.db.run(
          `INSERT INTO submissions (id, workspace_id, campaign_id, product_id, resource_id, account_id, status, live_url, content, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', '', ?, ?, ?)`,
        [id, workspaceId, campaign.id, campaign.productId, resourceId, accountId, content, stamp, stamp],
      );
      await this.saveLinkObservations(id, input);
      await this.audit(workspace.customer_id, workspaceId, actor, "submission.draft", "submission", id, { resourceId });
      return id;
    });
    return this.requireSubmission(workspaceId, id);
  }

  async updateSubmission(actor: Actor, workspaceId: string, submissionId: string, input: Record<string, unknown>): Promise<Submission> {
    await this.mustWorkspace(actor, workspaceId, "write");
    const current = await this.requireSubmission(workspaceId, submissionId);
    const status = optionalOneOf(input.status, SUBMISSION_FACT_STATUSES, "status") as SubmissionFactStatus | undefined;
    const content = input.content === undefined ? current.content : (optionalText(input.content, "Content", 20000) ?? "");
    const liveUrl = input.liveUrl === undefined ? current.liveUrl : input.liveUrl === "" ? "" : requireUrl(input.liveUrl);
    const evidenceUrl = input.evidenceUrl === undefined ? current.evidenceUrl : input.evidenceUrl === "" ? "" : requireUrl(input.evidenceUrl);
    const stamp = nowIso();
    const nextStatus = status ?? current.status;
    const submittedAt =
      input.submittedAt === undefined
        ? (current.submittedAt ?? defaultSubmittedAt(nextStatus, stamp))
        : (isoDate(input.submittedAt, "Submitted at") ?? null);
    const paid = input.paid === undefined ? current.paid : requireBoolean(input.paid, "Paid");
    const paidDetail = resolvePaidDetail(input, paid, {
      paidAmount: current.paidAmount,
      paidCurrency: current.paidCurrency,
      paidAt: current.paidAt,
    });
    checkSubmissionFacts(nextStatus, { liveUrl, evidenceUrl, content }, current);
    const workspace = await this.workspaceRow(workspaceId);
    await this.db.transaction(async () => {
      await this.ensureWritesOpen(workspace.customer_id);
      await this.db.run(
        `UPDATE submissions SET status = ?, content = ?, live_url = ?, evidence_url = ?, submitted_at = ?, paid = ?, paid_amount = ?, paid_currency = ?, paid_at = ?, updated_at = ? WHERE id = ?`,
        [nextStatus, content, liveUrl, evidenceUrl, submittedAt, paid ? 1 : 0, paidDetail.paidAmount, paidDetail.paidCurrency, paidDetail.paidAt, stamp, submissionId],
      );
      await this.saveLinkObservations(submissionId, input);
      await this.audit(workspace.customer_id, workspaceId, actor, "submission.update", "submission", submissionId, input);
    });
    return this.requireSubmission(workspaceId, submissionId);
  }

  async recordSubmissionFact(actor: Actor, workspaceId: string, input: Record<string, unknown>): Promise<Submission> {
    await this.mustWorkspace(actor, workspaceId, "write");
    const campaign = await this.requireCampaign(workspaceId, requireText(input.campaignId, "Campaign"));
    const resourceId = requireText(input.resourceId, "Resource");
    const workspace = await this.workspaceRow(workspaceId);
    const status = oneOf(input.status, SUBMISSION_FACT_STATUSES, "status") as SubmissionFactStatus;
    const content = optionalText(input.content, "Content", 20000) ?? "";
    const liveUrl =
      input.liveUrl === undefined || input.liveUrl === null || input.liveUrl === ""
        ? undefined
        : requireUrl(input.liveUrl);
    const evidenceUrl =
      input.evidenceUrl === undefined || input.evidenceUrl === null || input.evidenceUrl === ""
        ? undefined
        : requireUrl(input.evidenceUrl);
    const submittedAtInput = isoDate(input.submittedAt, "Submitted at");
    const paidInput = input.paid === undefined ? undefined : requireBoolean(input.paid, "Paid");
    let accountId: string | null = null;
    if (input.accountId) accountId = (await this.requireAccount(workspaceId, requireText(input.accountId, "Account"))).id;
    const stamp = nowIso();
    const id = randomUUID();
    await this.db.transaction(async () => {
      await this.ensureWritesOpen(workspace.customer_id);
      this.assertResourceInWorkspace(await this.resourceRow(resourceId, true), workspace);
      const existing = await this.db.get<SqlRow>(
        `SELECT * FROM submissions WHERE campaign_id = ? AND resource_id = ?`,
        [campaign.id, resourceId],
      );
      const submissionId = existing ? String(existing.id) : id;
      const paid = paidInput ?? (existing ? Number(existing.paid) === 1 : false);
      const mergedLiveUrl = liveUrl ?? (existing ? String(existing.live_url ?? "") : "");
      const mergedEvidenceUrl = evidenceUrl ?? (existing ? String(existing.evidence_url ?? "") : "");
      const mergedContent = input.content === undefined && existing ? String(existing.content ?? "") : content;
      checkSubmissionFacts(
        status,
        { liveUrl: mergedLiveUrl, evidenceUrl: mergedEvidenceUrl, content: mergedContent },
        existing
          ? {
              status: String(existing.status),
              liveUrl: String(existing.live_url ?? ""),
              evidenceUrl: String(existing.evidence_url ?? ""),
              content: String(existing.content ?? ""),
            }
          : undefined,
      );
      const paidDetail = resolvePaidDetail(input, paid, {
        paidAmount: existing?.paid_amount == null ? null : String(existing.paid_amount),
        paidCurrency: existing?.paid_currency == null ? null : String(existing.paid_currency),
        paidAt: existing?.paid_at == null ? null : String(existing.paid_at),
      });
      if (existing) {
        await this.db.run(
          `UPDATE submissions SET account_id = ?, status = ?, live_url = ?, evidence_url = ?, submitted_at = ?, content = ?, paid = ?, paid_amount = ?, paid_currency = ?, paid_at = ?, updated_at = ? WHERE id = ?`,
          [
            input.accountId === undefined ? existing.account_id : accountId,
            status,
            mergedLiveUrl,
            mergedEvidenceUrl,
            submittedAtInput !== undefined ? submittedAtInput : (existing.submitted_at ?? defaultSubmittedAt(status, stamp)),
            mergedContent,
            paid ? 1 : 0,
            paidDetail.paidAmount,
            paidDetail.paidCurrency,
            paidDetail.paidAt,
            stamp,
            submissionId,
          ],
        );
      } else {
        await this.ensureSubmissionCapacity(workspace.customer_id);
        await this.db.run(
          `INSERT INTO submissions (
            id, workspace_id, campaign_id, product_id, resource_id, account_id, status, live_url, evidence_url, submitted_at, content, paid, paid_amount, paid_currency, paid_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            submissionId, workspaceId, campaign.id, campaign.productId, resourceId, accountId, status,
            mergedLiveUrl, mergedEvidenceUrl,
            submittedAtInput !== undefined ? submittedAtInput : defaultSubmittedAt(status, stamp),
            mergedContent, paid ? 1 : 0,
            paidDetail.paidAmount, paidDetail.paidCurrency, paidDetail.paidAt,
            stamp, stamp,
          ],
        );
      }
      await this.saveLinkObservations(submissionId, input);
      await this.audit(workspace.customer_id, workspaceId, actor, "submission.fact.record", "submission", submissionId, {
        campaignId: campaign.id,
        resourceId,
        status,
        liveUrl: mergedLiveUrl,
      });
    });
    const recorded = await this.db.get<SqlRow>(
      `SELECT id FROM submissions WHERE campaign_id = ? AND resource_id = ?`,
      [campaign.id, resourceId],
    );
    if (!recorded) throw notFound("Submission not found");
    return this.requireSubmission(workspaceId, String(recorded.id));
  }

  /** Reserves a client Idempotency-Key inside the caller's transaction. Returns the stored response for a completed key. */
  private async idempotencyReplay<T>(scope: string, key: string): Promise<T | undefined> {
    const reserved = await this.db.run(
      `INSERT INTO idempotency_keys (scope, key, response, created_at) VALUES (?, ?, NULL, ?)
       ON CONFLICT (scope, key) DO NOTHING`,
      [scope, key, nowIso()],
    );
    if (reserved.changes === 1) return undefined;
    const row = await this.db.get<SqlRow>(`SELECT response FROM idempotency_keys WHERE scope = ? AND key = ?`, [scope, key]);
    if (!row || row.response === null) throw new HubError("conflict", "This Idempotency-Key is still in use; retry", 409);
    return JSON.parse(String(row.response)) as T;
  }

  private async idempotencyStore(scope: string, key: string, response: unknown): Promise<void> {
    await this.db.run(`UPDATE idempotency_keys SET response = ? WHERE scope = ? AND key = ?`, [JSON.stringify(response), scope, key]);
  }

  /** Lease one resource for one product. A live lease rejects the claim; a lapsed one is taken over. The token is returned once and stored only as a hash. */
  async claimTask(
    actor: Actor,
    workspaceId: string,
    input: { productId?: unknown; resourceId?: unknown },
    idempotencyKey?: string,
  ): Promise<{ id: string; token: string | null; expiresAt: string }> {
    const workspace = await this.mustWorkspace(actor, workspaceId, "write");
    const productId = String(input.productId ?? "");
    const resourceId = String(input.resourceId ?? "");
    await this.requireProduct(workspaceId, productId);
    const resource = await this.db.get<SqlRow>(`SELECT id FROM resources WHERE id = ? AND customer_id = ?`, [
      resourceId,
      workspace.customer_id,
    ]);
    if (!resource) throw notFound("Resource not found");
    const stamp = nowIso();
    const expiresAt = new Date(Date.now() + TASK_CLAIM_LEASE_MS).toISOString();
    const token = randomUUID();
    const tokenHash = sha256(token);
    const scope = `claim:${workspaceId}:${actorLabel(actor)}`;
    return this.db.transaction(async () => {
      await this.ensureWritesOpen(workspace.customer_id);
      if (idempotencyKey) {
        const prior = await this.idempotencyReplay<{ id: string; token: string | null; expiresAt: string }>(scope, idempotencyKey);
        if (prior) return prior;
      }
      const claimed = await this.db.run(
        `INSERT INTO task_claims (id, customer_id, workspace_id, product_id, resource_id, holder, token_hash, claimed_at, expires_at, released_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT (workspace_id, product_id, resource_id) WHERE released_at IS NULL
         DO UPDATE SET holder = excluded.holder, token_hash = excluded.token_hash, claimed_at = excluded.claimed_at, expires_at = excluded.expires_at
         WHERE task_claims.expires_at <= ?`,
        [
          randomUUID(),
          workspace.customer_id,
          workspaceId,
          productId,
          resourceId,
          actorLabel(actor),
          tokenHash,
          stamp,
          expiresAt,
          stamp,
        ],
      );
      if (claimed.changes !== 1) throw new HubError("conflict", "This resource is already claimed for this product", 409);
      const row = await this.db.get<SqlRow>(`SELECT id FROM task_claims WHERE token_hash = ?`, [tokenHash]);
      const claimId = String(row?.id);
      await this.audit(workspace.customer_id, workspaceId, actor, "task.claim", "task_claim", claimId, { productId, resourceId });
      // A replay omits the token (returned as null) so the database never holds a usable lease credential.
      if (idempotencyKey) await this.idempotencyStore(scope, idempotencyKey, { id: claimId, token: null, expiresAt });
      return { id: claimId, token, expiresAt };
    });
  }

  /** Release a lease. Only the token from the claim response works, so a taken-over lease cannot be released by its old holder. */
  async releaseTask(actor: Actor, claimId: string, token: string): Promise<void> {
    const claim = await this.db.get<SqlRow>(`SELECT customer_id, workspace_id FROM task_claims WHERE id = ?`, [claimId]);
    if (!claim) throw notFound("Claim not found");
    await this.mustWorkspace(actor, String(claim.workspace_id), "write");
    await this.db.transaction(async () => {
      const released = await this.db.run(
        `UPDATE task_claims SET released_at = ? WHERE id = ? AND token_hash = ? AND released_at IS NULL`,
        [nowIso(), claimId, sha256(token)],
      );
      if (released.changes !== 1) throw new HubError("conflict", "This claim was already released or taken over", 409);
      await this.audit(String(claim.customer_id), String(claim.workspace_id), actor, "task.release", "task_claim", claimId, {});
    });
  }

  async nextBest(
    actor: Actor,
    input: { workspaceId: string; productId: string; strategyId: string; limit?: number; mode?: string; locale?: string },
  ): Promise<RankedResource[]> {
    await this.mustWorkspace(actor, input.workspaceId, "read");
    const product = await this.requireProduct(input.workspaceId, input.productId);
    const strategy = await this.requireStrategy(input.workspaceId, input.strategyId);
    const workspace = await this.workspaceRow(input.workspaceId);
    const resources = await this.searchResources(actor, { customerId: workspace.customer_id, workspaceId: input.workspaceId });
    const usedRows = await this.db.all<SqlRow>(
      `SELECT resource_id, status FROM submissions WHERE workspace_id = ? AND product_id = ?`,
      [input.workspaceId, product.id],
    );
    const used = new Set(
      usedRows.filter((row) => String(row.status) !== "skipped").map((row) => String(row.resource_id)),
    );
    const mode = oneOf(input.mode ?? "daily", ["daily", "explore"] as const, "Queue mode");
    const locale = oneOf(input.locale ?? "en", LOCALES, "Locale");
    const limit = Math.min(100, Math.max(1, input.limit ?? 20));
    const now = Date.now();
    const categories = new Set([...product.categories, ...strategy.categories].map(normalizeCategory));
    const blocked = new Set(
      usedRows.filter((row) => !["draft", "cancelled"].includes(String(row.status))).map((row) => String(row.resource_id)),
    );
    return resources
      .filter((resource) => {
        if (mode === "explore") return resource.status === "active" || resource.status === "candidate";
        return resource.status === "active" && !blocked.has(resource.id)
          && resource.categories.some((category) => categories.has(normalizeCategory(category)));
      })
      .map((resource) => {
        const alreadyUsed = used.has(resource.id);
        const ranked = scoreResource({
          resource,
          product: { categories: product.categories, region: product.region, background: product.background },
          strategy,
          alreadyUsed: mode === "explore" && alreadyUsed,
          now,
        });
        return { resource, score: ranked.score, reasons: ranked.reasons.map((reason) => localizeReason(locale, reason)), alreadyUsed };
      })
      .sort((a, b) => b.score - a.score || a.resource.name.localeCompare(b.resource.name) || a.resource.url.localeCompare(b.resource.url) || a.resource.id.localeCompare(b.resource.id))
      .slice(0, limit);
  }

  async addWorkLog(actor: Actor, input: Record<string, unknown> & { workspaceId?: string }): Promise<WorkLog> {
    const body = requireText(input.body, "Work log", 20000);
    const workspaceId = optionalText(input.workspaceId, "Workspace");
    let customerId: string;
    if (workspaceId) {
      const workspace = await this.mustWorkspace(actor, workspaceId, "write");
      customerId = workspace.customer_id;
    } else if (input.customerId) {
      customerId = requireText(input.customerId, "Customer");
      await this.mustLibrary(actor, customerId, true);
    } else {
      throw new HubError("validation", "A work log needs a workspace or a customer");
    }
    const campaignId = optionalText(input.campaignId, "Campaign") ?? null;
    const submissionId = optionalText(input.submissionId, "Submission") ?? null;
    const resourceId = optionalText(input.resourceId, "Resource") ?? null;
    if (workspaceId && campaignId) await this.requireCampaign(workspaceId, campaignId);
    if (workspaceId && submissionId) await this.requireSubmission(workspaceId, submissionId);
    const id = randomUUID();
    const stamp = nowIso();
    const author = await this.authorLabel(actor);
    await this.db.transaction(async () => {
      if (resourceId) {
        const resource = await this.resourceRow(resourceId, true);
        if (resource.customerId !== customerId || (resource.workspaceId && resource.workspaceId !== workspaceId)) throw notFound("Resource not found");
      }
      await this.ensureWritesOpen(customerId);
      await this.db.run(
        `INSERT INTO work_logs (
          id, customer_id, workspace_id, campaign_id, submission_id, resource_id, body, author_label, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, customerId, workspaceId ?? null, campaignId, submissionId, resourceId, body, author, stamp],
      );
    });
    const row = await this.db.get<SqlRow>(`SELECT * FROM work_logs WHERE id = ?`, [id]);
    if (!row) throw notFound("Work log not found");
    return mapWorkLog(row);
  }

  async listWorkLogs(
    actor: Actor,
    input: { workspaceId?: string; customerId?: string; campaignId?: string; resourceId?: string; submissionId?: string },
  ): Promise<WorkLog[]> {
    if (input.resourceId && !input.workspaceId) {
      const resource = await this.getResource(actor, input.resourceId);
      const scope = await this.libraryScope(actor, resource.customerId, false);
      const rows = await this.db.all<SqlRow>(
        `SELECT * FROM work_logs WHERE customer_id = ? AND resource_id = ?${scope.sql} ORDER BY created_at DESC`,
        [resource.customerId, resource.id, ...scope.params],
      );
      return rows.map(mapWorkLog);
    }
    if (input.workspaceId) {
      const workspace = await this.mustWorkspace(actor, input.workspaceId, "read");
      const filters = ["workspace_id = ?"];
      const params: unknown[] = [workspace.id];
      if (input.campaignId) {
        filters.push("campaign_id = ?");
        params.push(input.campaignId);
      }
      if (input.resourceId) {
        filters.push("resource_id = ?");
        params.push(input.resourceId);
      }
      if (input.submissionId) {
        filters.push("submission_id = ?");
        params.push(input.submissionId);
      }
      const rows = await this.db.all<SqlRow>(
        `SELECT * FROM work_logs WHERE ${filters.join(" AND ")} ORDER BY created_at DESC`,
        params,
      );
      return rows.map(mapWorkLog);
    }
    if (!input.customerId) throw new HubError("validation", "customerId is required");
    await this.mustCustomerRead(actor, input.customerId);
    const rows = await this.db.all<SqlRow>(
      `SELECT * FROM work_logs WHERE customer_id = ? ORDER BY created_at DESC`,
      [input.customerId],
    );
    return rows.map(mapWorkLog);
  }

  async reviewPlaybookData(
    actor: Actor,
    input: { customerId?: string; workspaceId?: string; days?: number } = {},
  ): Promise<PlaybookReviewData> {
    let customerId = input.customerId;
    const workspaceId = input.workspaceId ?? null;
    if (workspaceId) {
      const workspace = await this.mustWorkspace(actor, workspaceId, "read");
      customerId = workspace.customer_id;
    } else {
      if (!customerId && actor.type === "token") customerId = actor.customerId;
      if (!customerId) {
        const customers = await this.listCustomers(actor);
        customerId = customers[0]?.id;
      }
      if (!customerId) throw new HubError("validation", "customerId or workspaceId is required", 400);
      await this.mustCustomerRead(actor, customerId);
    }
    const days = Math.min(365, Math.max(1, Math.floor(input.days ?? 30)));
    const since = new Date(Date.now() - days * DAY_MS).toISOString();
    const subRows = workspaceId
      ? await this.db.all<SqlRow>(
          `SELECT s.id, s.resource_id, s.status, s.content, s.updated_at, r.name AS resource_name
           FROM submissions s JOIN resources r ON r.id = s.resource_id
           WHERE s.workspace_id = ? AND s.updated_at >= ?
           ORDER BY s.updated_at DESC`,
          [workspaceId, since],
        )
      : await this.db.all<SqlRow>(
          `SELECT s.id, s.resource_id, s.status, s.content, s.updated_at, r.name AS resource_name
           FROM submissions s
           JOIN workspaces w ON w.id = s.workspace_id
           JOIN resources r ON r.id = s.resource_id
           WHERE w.customer_id = ? AND s.updated_at >= ?
           ORDER BY s.updated_at DESC`,
          [customerId, since],
        );
    const statusCounts: Record<string, number> = {};
    const byResource = new Map<string, { resourceId: string; name: string; total: number; statusCounts: Record<string, number> }>();
    const blockedSamples: PlaybookReviewData["blockedSamples"] = [];
    const rejectedSamples: PlaybookReviewData["rejectedSamples"] = [];
    for (const row of subRows) {
      const status = String(row.status);
      statusCounts[status] = (statusCounts[status] ?? 0) + 1;
      const resourceId = String(row.resource_id);
      const resourceName = String(row.resource_name);
      const entry = byResource.get(resourceId) ?? { resourceId, name: resourceName, total: 0, statusCounts: {} };
      entry.total += 1;
      entry.statusCounts[status] = (entry.statusCounts[status] ?? 0) + 1;
      byResource.set(resourceId, entry);
      if (status === "blocked" && blockedSamples.length < 10) {
        blockedSamples.push({ submissionId: String(row.id), resourceName, note: String(row.content || ""), updatedAt: String(row.updated_at) });
      }
      if (status === "rejected" && rejectedSamples.length < 10) {
        rejectedSamples.push({ submissionId: String(row.id), resourceName, note: String(row.content || ""), updatedAt: String(row.updated_at) });
      }
    }
    const logRows = workspaceId
      ? await this.db.all<SqlRow>(
          `SELECT author_label, body, created_at FROM work_logs WHERE workspace_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 25`,
          [workspaceId, since],
        )
      : await this.db.all<SqlRow>(
          `SELECT author_label, body, created_at FROM work_logs WHERE customer_id = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 25`,
          [customerId, since],
        );
    const totalSubmissions = subRows.length;
    const liveRate = totalSubmissions ? Math.round(((statusCounts.live ?? 0) / totalSubmissions) * 1000) / 10 : 0;
    const topResources = [...byResource.values()]
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
      .slice(0, 15)
      .map(({ resourceId, name, statusCounts: counts }) => ({ resourceId, name, statusCounts: counts }));
    return {
      customerId,
      workspaceId,
      days,
      since,
      totalSubmissions,
      statusCounts,
      liveRate,
      topResources,
      blockedSamples,
      rejectedSamples,
      recentWorkLogs: logRows.map((row) => ({
        authorLabel: String(row.author_label),
        body: String(row.body),
        createdAt: String(row.created_at),
      })),
    };
  }

  async evolvePlaybook(
    actor: Actor,
    input: { customerId?: string; workspaceId?: string | null; playbookName: string; locale?: string; addendum: unknown; evidenceSummary: unknown },
  ): Promise<PlaybookOverride> {
    if (actor.type === "token" && actor.readOnly) throw forbidden("Read-only token cannot modify playbooks");
    const playbookName = requireText(input.playbookName, "Playbook name", 80);
    if (!isPlaybookName(playbookName)) throw new HubError("validation", `Unknown playbook: ${playbookName}`, 400);
    const locale = oneOf(input.locale ?? "en", LOCALES, "Locale");
    const addendum = requireText(input.addendum, "Playbook addendum", 20000);
    const evidenceSummary = requireText(input.evidenceSummary, "Evidence summary", 4000);
    let customerId = input.customerId;
    const workspaceId = input.workspaceId ?? null;
    if (workspaceId) {
      const workspace = await this.mustWorkspace(actor, workspaceId, "write");
      customerId = workspace.customer_id;
    } else {
      if (!customerId && actor.type === "token") customerId = actor.customerId;
      if (!customerId) {
        const customers = await this.listCustomers(actor);
        customerId = customers[0]?.id;
      }
      if (!customerId) throw new HubError("validation", "customerId or workspaceId is required", 400);
      if (actor.type === "token") {
        if (actor.customerId !== customerId) throw forbidden("Token cannot access this organization");
      } else {
        await this.mustCustomerRead(actor, customerId);
      }
    }
    const stamp = nowIso();
    const id = randomUUID();
    const createdBy = await this.authorLabel(actor);
    let version = 1;
    await this.db.transaction(async () => {
      await this.ensureWritesOpen(customerId!);
      const scopeSql = workspaceId ? "workspace_id = ?" : "workspace_id IS NULL";
      const scopeParams = workspaceId ? [customerId!, workspaceId, playbookName, locale] : [customerId!, playbookName, locale];
      const maxRow = await this.db.get<{ v: number | null }>(
        `SELECT MAX(version) AS v FROM playbook_overrides WHERE customer_id = ? AND ${scopeSql} AND playbook_name = ? AND locale = ?`,
        scopeParams,
      );
      version = Number(maxRow?.v ?? 0) + 1;
      await this.db.run(
        `UPDATE playbook_overrides SET status = 'superseded' WHERE customer_id = ? AND ${scopeSql} AND playbook_name = ? AND locale = ? AND status = 'active'`,
        scopeParams,
      );
      await this.db.run(
        `INSERT INTO playbook_overrides (id, customer_id, workspace_id, playbook_name, locale, version, status, addendum, evidence_summary, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
        [id, customerId!, workspaceId, playbookName, locale, version, addendum, evidenceSummary, createdBy, stamp],
      );
      await this.audit(customerId!, workspaceId, actor, "playbook.evolve", "playbook_override", id, {
        playbookName,
        locale,
        version,
      });
    });
    return {
      id,
      customerId: customerId!,
      workspaceId,
      playbookName,
      locale,
      version,
      status: "active",
      addendum,
      evidenceSummary,
      createdBy,
      createdAt: stamp,
    };
  }

  async listPlaybookOverrides(
    actor: Actor,
    customerId: string,
    options: { workspaceId?: string; playbookName?: string; locale?: Locale; activeOnly?: boolean } = {},
  ): Promise<PlaybookOverride[]> {
    await this.mustCustomerRead(actor, customerId);
    const clauses = ["customer_id = ?"];
    const params: unknown[] = [customerId];
    if (options.workspaceId) {
      clauses.push("(workspace_id IS NULL OR workspace_id = ?)");
      params.push(options.workspaceId);
    }
    if (options.playbookName) {
      clauses.push("playbook_name = ?");
      params.push(options.playbookName);
    }
    if (options.locale) {
      clauses.push("locale = ?");
      params.push(options.locale);
    }
    if (options.activeOnly) {
      clauses.push("status = 'active'");
    }
    const rows = await this.db.all<SqlRow>(
      `SELECT * FROM playbook_overrides WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC, version DESC`,
      params,
    );
    return rows.map((row) => ({
      id: String(row.id),
      customerId: String(row.customer_id),
      workspaceId: row.workspace_id == null ? null : String(row.workspace_id),
      playbookName: String(row.playbook_name),
      locale: String(row.locale) as "en" | "zh",
      version: Number(row.version),
      status: String(row.status) as PlaybookOverride["status"],
      addendum: String(row.addendum),
      evidenceSummary: String(row.evidence_summary),
      createdBy: String(row.created_by),
      createdAt: String(row.created_at),
    }));
  }

  async activePlaybookAddenda(
    actor: Actor,
    input: { customerId?: string; workspaceId?: string; playbookName: string; locale: Locale },
  ): Promise<PlaybookOverride[]> {
    let customerId = input.customerId;
    if (input.workspaceId) {
      const workspace = await this.mustWorkspace(actor, input.workspaceId, "read");
      customerId = workspace.customer_id;
    } else if (!customerId && actor.type === "token") {
      customerId = actor.customerId;
    } else if (!customerId && actor.type === "user") {
      const customers = await this.listCustomers(actor);
      customerId = customers[0]?.id;
    }
    if (!customerId) return [];
    const overrides = await this.listPlaybookOverrides(actor, customerId, {
      workspaceId: input.workspaceId,
      playbookName: input.playbookName,
      locale: input.locale,
      activeOnly: true,
    });
    // Org-level addendum first, then workspace-level addendum.
    return overrides.sort((a, b) => Number(Boolean(a.workspaceId)) - Number(Boolean(b.workspaceId)));
  }

  async rollbackPlaybookOverride(actor: Actor, customerId: string, overrideId: string): Promise<PlaybookOverride> {
    await this.mustManageBilling(actor, customerId);
    const target = await this.db.get<SqlRow>(
      `SELECT * FROM playbook_overrides WHERE id = ? AND customer_id = ?`,
      [overrideId, customerId],
    );
    if (!target) throw notFound("Playbook version not found");
    return this.evolvePlaybook(actor, {
      customerId,
      workspaceId: target.workspace_id == null ? null : String(target.workspace_id),
      playbookName: String(target.playbook_name),
      locale: String(target.locale),
      addendum: String(target.addendum),
      evidenceSummary: `Rolled back to v${Number(target.version)}`,
    });
  }

  async resetPlaybookOverride(
    actor: Actor,
    customerId: string,
    input: { workspaceId?: string | null; playbookName: string; locale: string },
  ): Promise<void> {
    await this.mustManageBilling(actor, customerId);
    const workspaceId = input.workspaceId ?? null;
    const scopeSql = workspaceId ? "workspace_id = ?" : "workspace_id IS NULL";
    const params = workspaceId ? [customerId, workspaceId, input.playbookName, input.locale] : [customerId, input.playbookName, input.locale];
    await this.db.transaction(async () => {
      await this.db.run(
        `UPDATE playbook_overrides SET status = 'rolled_back' WHERE customer_id = ? AND ${scopeSql} AND playbook_name = ? AND locale = ? AND status = 'active'`,
        params,
      );
      await this.audit(customerId, workspaceId, actor, "playbook.reset", "playbook_override", input.playbookName, {
        playbookName: input.playbookName,
        locale: input.locale,
      });
    });
  }

  async addMetric(actor: Actor, workspaceId: string, input: Record<string, unknown>): Promise<MetricSnapshot> {
    await this.mustWorkspace(actor, workspaceId, "write");
    const product = await this.requireProduct(workspaceId, requireText(input.productId, "Product"));
    const metricName = requireText(input.metricName ?? input.name, "Metric name", 80);
    const value = requireNumber(input.value, "Value");
    const unit = optionalText(input.unit, "Unit", 40) ?? "";
    const source = requireText(input.source, "Source", 200);
    const observedAt = isoDate(input.observedAt, "Observed at") ?? nowIso();
    const stamp = nowIso();
    const id = randomUUID();
    const workspace = await this.workspaceRow(workspaceId);
    await this.db.transaction(async () => {
      await this.ensureWritesOpen(workspace.customer_id);
      await this.db.run(
        `INSERT INTO metric_snapshots (id, workspace_id, product_id, metric_name, value, unit, source, observed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, workspaceId, product.id, metricName, value, unit, source, observedAt, stamp],
      );
      await this.audit(workspace.customer_id, workspaceId, actor, "metric.add", "metric_snapshot", id, { metricName, value, source });
    });
    const row = await this.db.get<SqlRow>(`SELECT * FROM metric_snapshots WHERE id = ?`, [id]);
    if (!row) throw notFound("Metric not found");
    return mapMetric(row);
  }

  async listMetrics(actor: Actor, workspaceId: string, productId?: string): Promise<MetricSnapshot[]> {
    await this.mustWorkspace(actor, workspaceId, "read");
    const rows = productId
      ? await this.db.all<SqlRow>(
          `SELECT * FROM metric_snapshots WHERE workspace_id = ? AND product_id = ? ORDER BY observed_at DESC`,
          [workspaceId, productId],
        )
      : await this.db.all<SqlRow>(`SELECT * FROM metric_snapshots WHERE workspace_id = ? ORDER BY observed_at DESC`, [workspaceId]);
    return rows.map(mapMetric);
  }

  async listActivity(actor: Actor, customerId: string, limit = 30): Promise<Activity[]> {
    await this.mustCustomerRead(actor, customerId);
    const rows = await this.db.all<SqlRow>(
      `SELECT * FROM activity_log WHERE customer_id = ? ORDER BY created_at DESC LIMIT ?`,
      [customerId, Math.min(200, Math.max(1, limit))],
    );
    return rows.map(mapActivity);
  }

  async resourcesDue(actor: Actor, customerId: string, now = Date.now()): Promise<Resource[]> {
    const scoped = await this.libraryScope(actor, customerId, false);
    const rows = await this.db.all<SqlRow>(
      `SELECT * FROM resources WHERE customer_id = ? AND status IN ('active', 'candidate')${scoped.sql}`,
      [customerId, ...scoped.params],
    );
    return rows
      .map(mapResource)
      .filter((resource) => {
        if (!resource.lastVerifiedAt) return true;
        return Date.parse(resource.lastVerifiedAt) + resource.verifyIntervalDays * DAY_MS <= now;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async runJobs(actor: Actor, customerId: string): Promise<Job[]> {
    await this.mustCustomerRead(actor, customerId);
    this.assertTokenWritable(actor);
    if (actor.type === "token" && !actor.library) throw forbidden("Token cannot run customer jobs without library access");
    const stamp = nowIso();
    const created: string[] = [];
    await this.db.transaction(async () => {
      const due = await this.resourcesDue(actor, customerId);
      const pending = await this.db.all<SqlRow>(
        `SELECT kind, payload FROM jobs WHERE customer_id = ? AND status = 'pending'`,
        [customerId],
      );
      const pendingKeys = new Set(pending.map((row) => `${row.kind}:${row.payload}`));
      for (const resource of due) {
        const payload = JSON.stringify({ resourceId: resource.id });
        const key = `reverify_resources:${payload}`;
        if (pendingKeys.has(key)) continue;
        const id = randomUUID();
        await this.db.run(
          `INSERT INTO jobs (id, customer_id, workspace_id, kind, status, run_at, payload, last_error, created_at, finished_at)
           VALUES (?, ?, ?, 'reverify_resources', 'pending', ?, ?, '', ?, NULL)`,
          [id, customerId, resource.workspaceId, stamp, payload, stamp],
        );
        created.push(id);
        pendingKeys.add(key);
      }
      const products = await this.db.all<SqlRow>(
        `SELECT p.id, p.workspace_id FROM products p JOIN workspaces w ON w.id = p.workspace_id WHERE w.customer_id = ?`,
        [customerId],
      );
      const metrics = await this.db.all<SqlRow>(
        `SELECT m.product_id, m.observed_at FROM metric_snapshots m
         JOIN products p ON p.id = m.product_id
         JOIN workspaces w ON w.id = p.workspace_id
         WHERE w.customer_id = ?`,
        [customerId],
      );
      const latest = new Map<string, number>();
      for (const metric of metrics) {
        const at = Date.parse(String(metric.observed_at));
        const prev = latest.get(String(metric.product_id)) ?? 0;
        if (at > prev) latest.set(String(metric.product_id), at);
      }
      const now = Date.now();
      for (const product of products) {
        const seen = latest.get(String(product.id));
        if (seen && now - seen < 30 * DAY_MS) continue;
        const payload = JSON.stringify({ productId: String(product.id), metricName: "traffic" });
        const key = `metric_pull_reminder:${payload}`;
        if (pendingKeys.has(key)) continue;
        const id = randomUUID();
        await this.db.run(
          `INSERT INTO jobs (id, customer_id, workspace_id, kind, status, run_at, payload, last_error, created_at, finished_at)
           VALUES (?, ?, ?, 'metric_pull_reminder', 'pending', ?, ?, '', ?, NULL)`,
          [id, customerId, String(product.workspace_id), stamp, payload, stamp],
        );
        created.push(id);
        pendingKeys.add(key);
      }
    });
    if (created.length === 0) return [];
    const rows = await this.db.all<SqlRow>(
      `SELECT * FROM jobs WHERE id IN (${created.map(() => "?").join(", ")}) ORDER BY created_at`,
      created,
    );
    return rows.map(mapJob);
  }

  async listJobs(actor: Actor, customerId: string): Promise<Job[]> {
    await this.mustCustomerRead(actor, customerId);
    const rows = await this.db.all<SqlRow>(`SELECT * FROM jobs WHERE customer_id = ? ORDER BY created_at DESC`, [customerId]);
    return rows.map(mapJob);
  }

  private parseResourceWrite(input: Record<string, unknown>, creating: boolean): ResourceWriteFields {
    const workspaceId = input.workspaceId === undefined ? (creating ? null : undefined) : input.workspaceId === null || (creating && input.workspaceId === "") ? null : requireText(input.workspaceId, "Workspace");
    const name = input.name === undefined && !creating ? undefined : requireText(input.name, "Name", 200);
    const url = input.url === undefined && !creating ? undefined : requireUrl(input.url);
    const categories = input.categories === undefined && !creating ? undefined : stringList(input.categories);
    const region = input.region === undefined && !creating ? undefined : (optionalText(input.region, "Region", 80) ?? "").toLowerCase();
    const language = input.language === undefined && !creating ? undefined : (optionalText(input.language, "Language", 40) ?? "").toLowerCase();
    const costModel = input.costModel === undefined && !creating ? undefined : oneOf(input.costModel ?? "unknown", COST_MODELS, "cost model");
    const followType = input.followType === undefined && !creating ? undefined : oneOf(input.followType ?? input.follow ?? "unknown", FOLLOW_TYPES, "follow type");
    const qualityScore = input.qualityScore === undefined && !creating ? undefined : (optionalInt(input.qualityScore, "Quality score", 0, 100) ?? null);
    const evidence = input.evidence === undefined && !creating ? undefined : requireText(input.evidence, "Evidence", 20000);
    const confidence = input.confidence === undefined && !creating ? undefined : requireInt(input.confidence, "Confidence", 0, 100);
    const status = input.status === undefined && !creating ? undefined : oneOf(input.status ?? "candidate", RESOURCE_STATUSES, "status");
    const lastVerifiedAt = input.lastVerifiedAt === undefined && !creating ? undefined : isoDate(input.lastVerifiedAt, "Last verified");
    const verifyIntervalDays = optionalInt(input.verifyIntervalDays, "Verify interval", 1, 3650);
    const sources = input.sources === undefined && !creating ? undefined : stringList(input.sources);
    const notes = input.notes === undefined && !creating ? undefined : (optionalText(input.notes, "Notes", 8000) ?? "");
    return {
      workspaceId,
      name,
      url,
      categories,
      region,
      language,
      costModel,
      followType,
      qualityScore,
      evidence,
      confidence,
      status,
      lastVerifiedAt,
      verifyIntervalDays: verifyIntervalDays ?? (creating ? 30 : undefined),
      sources,
      notes,
    };
  }

  private assertResourceInWorkspace(resource: Resource, workspace: { id: string; customer_id: string }): void {
    if (resource.customerId !== workspace.customer_id) throw notFound("Resource not found");
    if (resource.workspaceId && resource.workspaceId !== workspace.id) throw forbidden("That resource is private to another workspace");
  }

  private async assertResourceVisible(actor: Actor, resource: Resource): Promise<void> {
    if (!this.tokenSeesResource(actor, resource)) throw notFound("Resource not found");
    if (actor.type === "token") {
      if (actor.customerId !== resource.customerId) throw notFound("Resource not found");
      return;
    }
    await this.mustCustomerMember(actor.userId, resource.customerId);
    if (resource.workspaceId) await this.mustWorkspace(actor, resource.workspaceId, "read");
  }

  private tokenSeesResource(actor: Actor, resource: Resource): boolean {
    if (actor.type === "user") return true;
    if (actor.customerId !== resource.customerId) return false;
    if (resource.workspaceId) return actor.workspaceIds.has(resource.workspaceId);
    return actor.library || actor.workspaceIds.size > 0;
  }

  private async mustWorkspace(actor: Actor, workspaceId: string, mode: "read" | "write"): Promise<{ id: string; customer_id: string; name: string }> {
    const workspace = await this.workspaceRow(workspaceId);
    if (actor.type === "token") {
      if (actor.customerId !== workspace.customer_id || !actor.workspaceIds.has(workspaceId)) {
        throw forbidden("Token cannot access this workspace");
      }
      if (mode === "write") this.assertTokenWritable(actor);
    } else {
      const role = await this.customerRole(actor.userId, workspace.customer_id);
      if (this.membershipModel === "organization") {
        if (!role) throw forbidden("Not a member of this organization");
        if (mode === "write") await this.ensureWritesOpen(workspace.customer_id);
        return workspace;
      }
      const member = await this.db.get<SqlRow>(
        `SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?`,
        [workspaceId, actor.userId],
      );
      const privileged = role === "owner" || role === "billing_admin";
      if (!member && !privileged) throw forbidden("Not a member of this workspace");
      if (mode === "write" && member?.role === "reader" && !privileged) throw forbidden("Reader cannot modify this workspace");
    }
    if (mode === "write") await this.ensureWritesOpen(workspace.customer_id);
    return workspace;
  }

  private async mustManageWorkspace(actor: Actor, workspace: { id: string; customer_id: string }): Promise<void> {
    if (actor.type !== "user") throw forbidden("Only a person can manage workspace members");
    const role = await this.customerRole(actor.userId, workspace.customer_id);
    if (this.membershipModel === "organization") {
      if (role !== "owner") throw forbidden("Only the organization owner can manage this");
      return;
    }
    if (role === "owner" || role === "billing_admin") return;
    const member = await this.db.get<SqlRow>(
      `SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?`,
      [workspace.id, actor.userId],
    );
    if (member?.role !== "admin") throw forbidden("A workspace admin has to do this");
  }

  private async mustManageBilling(actor: Actor, customerId: string): Promise<void> {
    if (actor.type !== "user") throw forbidden("Only a customer owner or billing admin can do this");
    const role = await this.customerRole(actor.userId, customerId);
    if (this.membershipModel === "organization" && role !== "owner") {
      throw forbidden("Only the organization owner can manage this");
    }
    if (role !== "owner" && role !== "billing_admin") throw forbidden("Only a customer owner or billing admin can do this");
  }

  private async mustLibrary(actor: Actor, customerId: string, write: boolean): Promise<void> {
    if (actor.type === "token") {
      if (actor.customerId !== customerId || !actor.library) throw forbidden("Token cannot access this customer library");
      if (write) this.assertTokenWritable(actor);
    } else {
      const role = await this.customerRole(actor.userId, customerId);
      if (!role) throw forbidden("You are not a member of this customer");
      if (write && role !== "owner" && role !== "billing_admin" && role !== "member") {
        throw forbidden("You cannot edit this library");
      }
    }
    if (write) await this.ensureWritesOpen(customerId);
  }

  private assertTokenWritable(actor: Actor): void {
    if (actor.type === "token" && actor.readOnly) throw forbidden("Read-only token cannot modify records");
  }

  private async mustCustomerRead(actor: Actor, customerId: string): Promise<void> {
    if (actor.type === "token") {
      if (actor.customerId !== customerId || (!actor.library && actor.workspaceIds.size === 0)) {
        throw forbidden("Token cannot access this customer");
      }
      return;
    }
    await this.mustCustomerMember(actor.userId, customerId);
  }

  private async mustCustomerMember(userId: string, customerId: string): Promise<CustomerRole> {
    const role = await this.customerRole(userId, customerId);
    if (!role) throw forbidden("You are not a member of this customer");
    return role;
  }

  private async customerRole(userId: string, customerId: string): Promise<CustomerRole | null> {
    const row = await this.db.get<SqlRow>(`SELECT role FROM customer_members WHERE customer_id = ? AND user_id = ?`, [customerId, userId]);
    return row ? (String(row.role) as CustomerRole) : null;
  }

  private async ensureWritesOpen(customerId: string): Promise<void> {
    await this.entitlements.assertWritable(customerId);
  }

  private async ensureWorkspaceCapacity(customerId: string): Promise<void> {
    await this.lockCustomer(customerId);
    const count = await this.count(`SELECT COUNT(*) AS n FROM workspaces WHERE customer_id = ?`, [customerId]);
    await this.entitlements.assertCapacity(customerId, "workspaces", count);
  }

  private async ensureResourceCapacity(customerId: string, incoming = 1): Promise<void> {
    await this.lockCustomer(customerId);
    const count = await this.count(`SELECT COUNT(*) AS n FROM resources WHERE customer_id = ?`, [customerId]);
    await this.entitlements.assertCapacity(customerId, "resources", count, incoming);
  }

  private async resourcesFitPlan(customerId: string, incoming: number): Promise<boolean> {
    const count = await this.count(`SELECT COUNT(*) AS n FROM resources WHERE customer_id = ?`, [customerId]);
    try {
      await this.entitlements.assertCapacity(customerId, "resources", count, incoming);
      return true;
    } catch (err) {
      if (err instanceof HubError && err.code === "limit_exceeded") return false;
      throw err;
    }
  }

  private async ensureMemberCapacity(customerId: string): Promise<void> {
    await this.lockCustomer(customerId);
    const count = await this.memberCount(customerId);
    await this.entitlements.assertCapacity(customerId, "members", count);
  }

  /** Counts submission records created in the current UTC calendar month; updating existing records is not counted. */
  private async submissionsThisMonth(customerId: string): Promise<number> {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    return this.count(
      `SELECT COUNT(*) AS n FROM submissions s JOIN workspaces w ON w.id = s.workspace_id
       WHERE w.customer_id = ? AND s.created_at >= ?`,
      [customerId, monthStart],
    );
  }

  private async ensureSubmissionCapacity(customerId: string): Promise<void> {
    await this.lockCustomer(customerId);
    const count = await this.submissionsThisMonth(customerId);
    await this.entitlements.assertCapacity(customerId, "submissions", count);
  }

  /**
   * Serialize capacity checks per customer across Postgres connections. Each count-then-insert
   * runs inside a transaction, so the row lock is held until commit. SQLite serializes writers already.
   */
  private async lockCustomer(customerId: string): Promise<void> {
    if (this.db.dialect === "postgres") {
      await this.db.get(`SELECT id FROM customers WHERE id = ? FOR NO KEY UPDATE`, [customerId]);
    }
  }

  private async isCountedMember(customerId: string, userId: string): Promise<boolean> {
    const row = await this.db.get(
      `SELECT user_id FROM customer_members WHERE customer_id = ? AND user_id = ?
       UNION
       SELECT wm.user_id FROM workspace_members wm
       JOIN workspaces w ON w.id = wm.workspace_id
       WHERE w.customer_id = ? AND wm.user_id = ?`,
      [customerId, userId, customerId, userId],
    );
    return Boolean(row);
  }

  /** Shared library plus private resources this actor is allowed to see. */
  private async libraryScope(
    actor: Actor,
    customerId: string,
    requireLibraryGrant: boolean,
  ): Promise<{ sql: string; params: unknown[] }> {
    if (actor.type === "token") {
      if (actor.customerId !== customerId) throw forbidden("Token cannot access this customer library");
      if (requireLibraryGrant && !actor.library) throw forbidden("Token cannot access this customer library");
      if (!actor.library && actor.workspaceIds.size === 0) throw forbidden("Token cannot access this customer library");
      const ids = [...actor.workspaceIds];
      return ids.length
        ? { sql: ` AND (workspace_id IS NULL OR workspace_id IN (${ids.map(() => "?").join(", ")}))`, params: ids }
        : { sql: ` AND workspace_id IS NULL`, params: [] };
    }
    const role = await this.mustCustomerMember(actor.userId, customerId);
    if (this.membershipModel === "organization") return { sql: "", params: [] };
    if (role === "owner" || role === "billing_admin") return { sql: "", params: [] };
    const rows = await this.db.all<SqlRow>(
      `SELECT wm.workspace_id FROM workspace_members wm
       JOIN workspaces w ON w.id = wm.workspace_id
       WHERE wm.user_id = ? AND w.customer_id = ?`,
      [actor.userId, customerId],
    );
    const ids = rows.map((row) => String(row.workspace_id));
    return ids.length
      ? { sql: ` AND (workspace_id IS NULL OR workspace_id IN (${ids.map(() => "?").join(", ")}))`, params: ids }
      : { sql: ` AND workspace_id IS NULL`, params: [] };
  }

  private async memberCount(customerId: string): Promise<number> {
    return this.count(
      `SELECT COUNT(*) AS n FROM (
        SELECT user_id FROM customer_members WHERE customer_id = ?
        UNION
        SELECT wm.user_id FROM workspace_members wm
        JOIN workspaces w ON w.id = wm.workspace_id
        WHERE w.customer_id = ?
      ) members`,
      [customerId, customerId],
    );
  }

  private async planContext(customerId: string): Promise<{
    plan: Plan;
    status: BillingOverview["subscription"]["status"];
    graceUntil: string | null;
    pastDueSince: string | null;
    currentPeriodEnd: string | null;
    subscriptionId: string;
  }> {
    const row = await this.db.get<SqlRow>(
      `SELECT s.id AS subscription_id, s.status, s.grace_until, s.past_due_since, s.current_period_end,
              p.code, p.name, p.currency, p.price_cents, p.max_workspaces, p.max_members, p.max_resources, p.max_submissions_per_month
       FROM subscriptions s JOIN plans p ON p.code = s.plan_code WHERE s.customer_id = ?`,
      [customerId],
    );
    if (!row) throw notFound("Subscription not found");
    return {
      plan: mapPlan(row),
      status: String(row.status) as BillingOverview["subscription"]["status"],
      graceUntil: row.grace_until == null ? null : String(row.grace_until),
      pastDueSince: row.past_due_since == null ? null : String(row.past_due_since),
      currentPeriodEnd: row.current_period_end == null ? null : String(row.current_period_end),
      subscriptionId: String(row.subscription_id),
    };
  }

  private async count(sql: string, params: unknown[]): Promise<number> {
    const row = await this.db.get<SqlRow>(sql, params);
    return Number(row?.n ?? 0);
  }

  private async openSession(userId: string, stamp: string): Promise<{ token: string; csrf: string }> {
    const token = newSecret("bhs");
    const csrf = newSecret("csrf");
    await this.db.run(
      `INSERT INTO sessions (id, user_id, token_hash, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [randomUUID(), userId, sha256(token), csrf, new Date(Date.parse(stamp) + SESSION_MS).toISOString(), stamp],
    );
    return { token, csrf };
  }

  private async authorLabel(actor: Actor): Promise<string> {
    if (actor.type === "token") return `token:${actor.tokenId.slice(0, 8)}`;
    const user = await this.requireUser(actor.userId);
    return user.displayName;
  }

  private async requireUser(userId: string): Promise<User> {
    const row = await this.db.get<SqlRow>(`SELECT id, email, display_name, created_at FROM users WHERE id = ?`, [userId]);
    if (!row) throw notFound("User not found");
    return mapUser(row);
  }

  private async requireCustomerForUser(userId: string, customerId: string): Promise<Customer> {
    const row = await this.db.get<SqlRow>(
      `SELECT c.id, c.name, c.created_at, m.role
       FROM customers c JOIN customer_members m ON m.customer_id = c.id
       WHERE c.id = ? AND m.user_id = ?`,
      [customerId, userId],
    );
    if (!row) throw notFound("Customer not found");
    return mapCustomer(row);
  }

  private async firstCustomer(userId: string): Promise<Customer | null> {
    const row = await this.db.get<SqlRow>(
      `SELECT c.id, c.name, c.created_at, m.role
       FROM customers c JOIN customer_members m ON m.customer_id = c.id
       WHERE m.user_id = ? ORDER BY c.created_at LIMIT 1`,
      [userId],
    );
    return row ? mapCustomer(row) : null;
  }

  private async workspaceRow(workspaceId: string): Promise<{ id: string; customer_id: string; name: string }> {
    const row = await this.db.get<SqlRow>(`SELECT id, customer_id, name FROM workspaces WHERE id = ?`, [workspaceId]);
    if (!row) throw notFound("Workspace not found");
    return { id: String(row.id), customer_id: String(row.customer_id), name: String(row.name) };
  }

  private async resourceRow(resourceId: string, lock = false): Promise<Resource> {
    const suffix = lock && this.db.dialect === "postgres" ? " FOR UPDATE" : "";
    const row = await this.db.get<SqlRow>(`SELECT * FROM resources WHERE id = ?${suffix}`, [resourceId]);
    if (!row) throw notFound("Resource not found");
    return mapResource(row);
  }

  private async requireProduct(workspaceId: string, productId: string): Promise<Product> {
    const row = await this.db.get<SqlRow>(`SELECT * FROM products WHERE id = ? AND workspace_id = ?`, [productId, workspaceId]);
    if (!row) throw notFound("Product not found");
    return mapProduct(row);
  }

  private async requireStrategy(workspaceId: string, strategyId: string): Promise<Strategy> {
    const row = await this.db.get<SqlRow>(`SELECT * FROM strategies WHERE id = ? AND workspace_id = ?`, [strategyId, workspaceId]);
    if (!row) throw notFound("Strategy not found");
    return mapStrategy(row);
  }

  private async requireCampaign(workspaceId: string, campaignId: string): Promise<Campaign> {
    const row = await this.db.get<SqlRow>(`SELECT * FROM campaigns WHERE id = ? AND workspace_id = ?`, [campaignId, workspaceId]);
    if (!row) throw notFound("Campaign not found");
    return mapCampaign(row);
  }

  private async requireSubmission(workspaceId: string, submissionId: string): Promise<Submission> {
    const row = await this.db.get<SqlRow>(`SELECT * FROM submissions WHERE id = ? AND workspace_id = ?`, [submissionId, workspaceId]);
    if (!row) throw notFound("Submission not found");
    return mapSubmission(row);
  }

  private async requireAccount(workspaceId: string, accountId: string): Promise<OutreachAccount> {
    const row = await this.db.get<SqlRow>(`SELECT * FROM outreach_accounts WHERE id = ? AND workspace_id = ?`, [accountId, workspaceId]);
    if (!row) throw notFound("Account not found");
    return mapAccount(row);
  }

  private requireStripe(): void {
    if (this.billing.mode !== "stripe_test" || !this.stripeClient) {
      throw new HubError("billing_local", "Billing is local (fake). Change the plan directly, or configure Stripe test keys.", 400);
    }
  }

  private requireWaffo(): void {
    if (!this.billing.waffo || !this.waffoClient) {
      throw new HubError("billing_local", "Waffo test keys are not configured.", 400);
    }
  }

  /**
   * One billing provider per customer: refuse a checkout on `provider` while the customer's
   * subscription is live on the other provider. Switching is allowed once that one is canceled.
   */
  private async assertNoOtherProvider(customerId: string, provider: "stripe" | "waffo"): Promise<void> {
    const row = await this.db.get<SqlRow>(
      `SELECT b.provider, s.status, s.provider_subscription_id
       FROM billing_customers b LEFT JOIN subscriptions s ON s.customer_id = b.customer_id
       WHERE b.customer_id = ?`,
      [customerId],
    );
    if (!row) throw notFound("Billing customer not found");
    const bound = String(row.provider);
    if (bound === provider || bound === "fake") return;
    const live = ["active", "past_due"].includes(String(row.status)) && row.provider_subscription_id != null;
    if (live) {
      throw new HubError(
        "billing_provider_conflict",
        "This customer already has a live subscription on another billing provider. Cancel it before switching.",
        409,
      );
    }
  }

  private planCodeForPrice(priceId: string | null): PlanCode | null {
    if (!priceId) return null;
    if (priceId === this.billing.pricePro) return "pro";
    if (priceId === this.billing.priceTeam) return "team";
    return null;
  }

  private async ensureStripeCustomer(actor: Actor, customerId: string): Promise<string> {
    const row = await this.db.get<SqlRow>(`SELECT provider, provider_customer_id FROM billing_customers WHERE customer_id = ?`, [
      customerId,
    ]);
    if (!row) throw notFound("Billing customer not found");
    const existing = String(row.provider_customer_id);
    if (String(row.provider) === "stripe" && existing.startsWith("cus_")) return existing;
    const customer = await this.db.get<SqlRow>(`SELECT name FROM customers WHERE id = ?`, [customerId]);
    let email: string | undefined;
    if (actor.type === "user") email = (await this.requireUser(actor.userId)).email;
    const created = await this.stripeClient!.createCustomer({
      name: customer ? String(customer.name) : "Customer",
      email,
      metadata: { customerId },
    });
    await this.db.run(`UPDATE billing_customers SET provider = 'stripe', provider_customer_id = ? WHERE customer_id = ?`, [
      created.id,
      customerId,
    ]);
    return created.id;
  }

  private async rememberBillingEvent(provider: "stripe" | "waffo", eventId: string, eventType: string): Promise<boolean> {
    const existing = await this.db.get(`SELECT id FROM billing_events WHERE provider = ? AND event_id = ?`, [provider, eventId]);
    if (existing) return false;
    await this.db.run(
      `INSERT INTO billing_events (id, provider, event_id, event_type, received_at) VALUES (?, ?, ?, ?, ?)`,
      [randomUUID(), provider, eventId, eventType, nowIso()],
    );
    return true;
  }

  private async customerIdForProvider(
    provider: "stripe" | "waffo",
    providerCustomerId: string,
    metadataCustomerId: string | null,
  ): Promise<string | null> {
    if (providerCustomerId) {
      const byProvider = await this.db.get<SqlRow>(
        `SELECT customer_id FROM billing_customers WHERE provider = ? AND provider_customer_id = ?`,
        [provider, providerCustomerId],
      );
      if (byProvider) return String(byProvider.customer_id);
    }
    if (!metadataCustomerId) return null;
    const row = await this.db.get<SqlRow>(`SELECT customer_id, provider FROM billing_customers WHERE customer_id = ?`, [
      metadataCustomerId,
    ]);
    if (!row) return null;
    // A late event from one provider must not rebind a customer that has since moved to the other.
    const bound = String(row.provider);
    if (bound !== provider && bound !== "fake") return null;
    if (providerCustomerId) {
      await this.db.run(`UPDATE billing_customers SET provider = ?, provider_customer_id = ? WHERE customer_id = ?`, [
        provider,
        providerCustomerId,
        metadataCustomerId,
      ]);
    }
    return metadataCustomerId;
  }

  private async applySubscriptionEvent(
    provider: "stripe" | "waffo",
    customerId: string,
    event: Extract<ProviderEvent, { type: "subscription.upsert" | "subscription.deleted" }>,
    stamp: string,
  ): Promise<void> {
    const current = await this.planContext(customerId);
    const mappedPlan = event.planCode ?? this.planCodeForPrice(event.priceId);
    const plan = mappedPlan ?? current.plan.code;
    let status = event.type === "subscription.deleted" ? "canceled" : event.status;
    let grace = current.graceUntil;
    let past = current.pastDueSince;
    if (status === "ignored") {
      await this.db.run(
        `UPDATE subscriptions
         SET provider_subscription_id = ?, provider_price_id = COALESCE(?, provider_price_id), updated_at = ?
         WHERE customer_id = ?`,
        [event.providerSubscriptionId || null, event.priceId, stamp, customerId],
      );
      return;
    }
    if (status === "active") {
      grace = null;
      past = null;
    } else if (status === "past_due") {
      if (current.status !== "past_due" || !current.graceUntil) {
        past = stamp;
        grace = new Date(Date.parse(stamp) + GRACE_DAYS * DAY_MS).toISOString();
      }
    } else {
      grace = null;
      past = null;
      status = "canceled";
    }
    await this.db.run(
      `UPDATE subscriptions
       SET plan_code = ?, status = ?, current_period_end = ?, past_due_since = ?, grace_until = ?,
           provider_subscription_id = ?, provider_price_id = ?, updated_at = ?
       WHERE customer_id = ?`,
      [
        plan,
        status,
        event.currentPeriodEnd ?? current.currentPeriodEnd,
        past,
        grace,
        event.providerSubscriptionId || null,
        event.priceId,
        stamp,
        customerId,
      ],
    );
    await this.db.run(
      `INSERT INTO activity_log (id, customer_id, workspace_id, actor_label, action, entity_type, entity_id, detail, created_at)
       VALUES (?, ?, NULL, ?, 'billing.subscription', 'subscription', ?, ?, ?)`,
      [
        randomUUID(),
        customerId,
        `billing:${provider}`,
        current.subscriptionId,
        JSON.stringify({ status, plan, priceId: event.priceId, eventId: event.id }),
        stamp,
      ],
    );
  }

  private async applyInvoiceEvent(
    customerId: string,
    event: Extract<ProviderEvent, { type: "invoice.paid" | "invoice.payment_failed" }>,
    stamp: string,
  ): Promise<void> {
    const current = await this.planContext(customerId);
    const status = event.type === "invoice.paid" ? "paid" : "open";
    const existing = event.providerInvoiceId
      ? await this.db.get<SqlRow>(`SELECT id FROM invoices WHERE provider_invoice_id = ?`, [event.providerInvoiceId])
      : undefined;
    if (existing) {
      await this.db.run(`UPDATE invoices SET status = ?, amount_cents = ?, currency = ? WHERE id = ?`, [
        status,
        event.amountCents,
        event.currency,
        String(existing.id),
      ]);
    } else {
      await this.db.run(
        `INSERT INTO invoices (id, customer_id, subscription_id, amount_cents, currency, status, issued_at, provider_invoice_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [randomUUID(), customerId, current.subscriptionId, event.amountCents, event.currency, status, stamp, event.providerInvoiceId || null],
      );
    }
    if (event.type === "invoice.paid") {
      if (current.status === "past_due") {
        await this.db.run(
          `UPDATE subscriptions SET status = 'active', past_due_since = NULL, grace_until = NULL, updated_at = ? WHERE customer_id = ?`,
          [stamp, customerId],
        );
      }
      return;
    }
    if (current.status === "canceled") return;
    let grace = current.graceUntil;
    let past = current.pastDueSince ?? stamp;
    if (current.status !== "past_due" || !current.graceUntil) {
      past = stamp;
      grace = new Date(Date.parse(stamp) + GRACE_DAYS * DAY_MS).toISOString();
    }
    await this.db.run(
      `UPDATE subscriptions SET status = 'past_due', past_due_since = ?, grace_until = ?, updated_at = ? WHERE customer_id = ?`,
      [past, grace, stamp, customerId],
    );
  }

  private async audit(
    customerId: string,
    workspaceId: string | null,
    actor: Actor,
    action: string,
    entityType: string,
    entityId: string,
    detail: unknown,
  ): Promise<void> {
    await this.db.run(
      `INSERT INTO activity_log (id, customer_id, workspace_id, actor_label, action, entity_type, entity_id, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [randomUUID(), customerId, workspaceId, actorLabel(actor), action, entityType, entityId, JSON.stringify(detail ?? {}), nowIso()],
    );
  }
}
