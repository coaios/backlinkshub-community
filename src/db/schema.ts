/** One schema, written in the overlapping subset of SQLite and Postgres. */

export const MIGRATION_ID = "001_init";

export const STRIPE_STATEMENTS: readonly string[] = [
  `ALTER TABLE subscriptions ADD COLUMN provider_subscription_id TEXT`,
  `ALTER TABLE subscriptions ADD COLUMN provider_price_id TEXT`,
  `ALTER TABLE invoices ADD COLUMN provider_invoice_id TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS invoices_provider_invoice ON invoices (provider_invoice_id) WHERE provider_invoice_id IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS billing_customers_provider_id ON billing_customers (provider_customer_id)`,
  `CREATE TABLE IF NOT EXISTS billing_events (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    event_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    received_at TEXT NOT NULL,
    UNIQUE (provider, event_id)
  )`,
];

export const COMMUNITY_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS installation (
    id TEXT PRIMARY KEY CHECK (id = 'primary'),
    customer_id TEXT NOT NULL UNIQUE REFERENCES customers (id),
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS customer_invitations (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    accepted_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS customer_invitations_pending
    ON customer_invitations (customer_id, lower(email), expires_at)`,
];

const SQLITE_RESOURCE_RETIRED_STATEMENTS: readonly string[] = [
  `CREATE TABLE resources_new (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    workspace_id TEXT REFERENCES workspaces (id),
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    categories TEXT NOT NULL,
    region TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    cost_model TEXT NOT NULL CHECK (cost_model IN ('free', 'freemium', 'paid')),
    follow_type TEXT NOT NULL CHECK (follow_type IN ('dofollow', 'nofollow', 'mixed', 'unknown')),
    quality_score INTEGER NOT NULL CHECK (quality_score BETWEEN 0 AND 100),
    evidence TEXT NOT NULL DEFAULT '',
    confidence INTEGER NOT NULL CHECK (confidence BETWEEN 0 AND 100),
    status TEXT NOT NULL CHECK (status IN ('candidate', 'active', 'paused', 'rejected', 'retired')),
    last_verified_at TEXT,
    verify_interval_days INTEGER NOT NULL DEFAULT 30,
    sources TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `INSERT INTO resources_new (
    id, customer_id, workspace_id, name, url, categories, region, language, cost_model, follow_type,
    quality_score, evidence, confidence, status, last_verified_at, verify_interval_days, sources, notes,
    created_at, updated_at
  ) SELECT
    id, customer_id, workspace_id, name, url, categories, region, language, cost_model, follow_type,
    quality_score, evidence, confidence, status, last_verified_at, verify_interval_days, sources, notes,
    created_at, updated_at
  FROM resources`,
  `DROP TABLE resources`,
  `ALTER TABLE resources_new RENAME TO resources`,
  `CREATE UNIQUE INDEX resources_url_scope ON resources (customer_id, coalesce(workspace_id, ''), lower(url))`,
  `CREATE INDEX resources_customer ON resources (customer_id)`,
];

const POSTGRES_RESOURCE_RETIRED_STATEMENTS: readonly string[] = [
  `ALTER TABLE resources DROP CONSTRAINT resources_status_check`,
  `ALTER TABLE resources ADD CONSTRAINT resources_status_check
    CHECK (status IN ('candidate', 'active', 'paused', 'rejected', 'retired'))`,
];

const API_TOKEN_READ_ONLY_STATEMENTS: readonly string[] = [
  `ALTER TABLE api_tokens ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0 CHECK (read_only IN (0, 1))`,
];

const SQLITE_RESOURCE_COST_UNKNOWN_STATEMENTS: readonly string[] = [
  `CREATE TABLE resources_new (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    workspace_id TEXT REFERENCES workspaces (id),
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    categories TEXT NOT NULL,
    region TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    cost_model TEXT NOT NULL CHECK (cost_model IN ('unknown', 'free', 'freemium', 'paid')),
    follow_type TEXT NOT NULL CHECK (follow_type IN ('dofollow', 'nofollow', 'mixed', 'unknown')),
    quality_score INTEGER NOT NULL CHECK (quality_score BETWEEN 0 AND 100),
    evidence TEXT NOT NULL DEFAULT '',
    confidence INTEGER NOT NULL CHECK (confidence BETWEEN 0 AND 100),
    status TEXT NOT NULL CHECK (status IN ('candidate', 'active', 'paused', 'rejected', 'retired')),
    last_verified_at TEXT,
    verify_interval_days INTEGER NOT NULL DEFAULT 30,
    sources TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `INSERT INTO resources_new (
    id, customer_id, workspace_id, name, url, categories, region, language, cost_model, follow_type,
    quality_score, evidence, confidence, status, last_verified_at, verify_interval_days, sources, notes,
    created_at, updated_at
  ) SELECT
    id, customer_id, workspace_id, name, url, categories, region, language, cost_model, follow_type,
    quality_score, evidence, confidence, status, last_verified_at, verify_interval_days, sources, notes,
    created_at, updated_at
  FROM resources`,
  `DROP TABLE resources`,
  `ALTER TABLE resources_new RENAME TO resources`,
  `CREATE UNIQUE INDEX resources_url_scope ON resources (customer_id, coalesce(workspace_id, ''), lower(url))`,
  `CREATE INDEX resources_customer ON resources (customer_id)`,
];

const POSTGRES_RESOURCE_COST_UNKNOWN_STATEMENTS: readonly string[] = [
  `ALTER TABLE resources DROP CONSTRAINT resources_cost_model_check`,
  `ALTER TABLE resources ADD CONSTRAINT resources_cost_model_check
    CHECK (cost_model IN ('unknown', 'free', 'freemium', 'paid'))`,
];

const SQLITE_SUBMISSION_EXTRAS_STATEMENTS: readonly string[] = [
  `CREATE TABLE submissions_new (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    campaign_id TEXT NOT NULL REFERENCES campaigns (id),
    product_id TEXT NOT NULL REFERENCES products (id),
    resource_id TEXT NOT NULL REFERENCES resources (id),
    account_id TEXT REFERENCES outreach_accounts (id),
    status TEXT NOT NULL CHECK (status IN ('draft', 'pending_approval', 'submitted', 'live', 'rejected', 'skipped', 'cancelled')),
    live_url TEXT NOT NULL DEFAULT '',
    evidence_url TEXT NOT NULL DEFAULT '',
    submitted_at TEXT,
    content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (campaign_id, resource_id)
  )`,
  `INSERT INTO submissions_new (
    id, workspace_id, campaign_id, product_id, resource_id, account_id, status, live_url, content, created_at, updated_at
  ) SELECT
    id, workspace_id, campaign_id, product_id, resource_id, account_id, status, live_url, content, created_at, updated_at
  FROM submissions`,
  `DROP TABLE submissions`,
  `ALTER TABLE submissions_new RENAME TO submissions`,
  `CREATE INDEX submissions_workspace ON submissions (workspace_id)`,
];

const SQLITE_SUBMISSION_STATUS_PAID_STATEMENTS: readonly string[] = [
  `CREATE TABLE submissions_new (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    campaign_id TEXT NOT NULL REFERENCES campaigns (id),
    product_id TEXT NOT NULL REFERENCES products (id),
    resource_id TEXT NOT NULL REFERENCES resources (id),
    account_id TEXT REFERENCES outreach_accounts (id),
    status TEXT NOT NULL CHECK (status IN ('draft', 'pending_approval', 'pending_check', 'blocked', 'submitted', 'live', 'rejected', 'skipped', 'cancelled')),
    live_url TEXT NOT NULL DEFAULT '',
    evidence_url TEXT NOT NULL DEFAULT '',
    submitted_at TEXT,
    content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    anchor_text TEXT,
    reciprocal TEXT NOT NULL DEFAULT 'unknown' CHECK (reciprocal IN ('unknown', 'yes', 'no')),
    actual_rel TEXT,
    link_method TEXT NOT NULL DEFAULT 'unknown' CHECK (link_method IN ('unknown', 'direct', 'shortlink', 'internal')),
    http_status INTEGER CHECK (http_status BETWEEN 100 AND 599),
    paid INTEGER NOT NULL DEFAULT 0 CHECK (paid IN (0, 1)),
    paid_amount TEXT,
    paid_currency TEXT,
    paid_at TEXT,
    UNIQUE (campaign_id, resource_id)
  )`,
  `INSERT INTO submissions_new (
    id, workspace_id, campaign_id, product_id, resource_id, account_id, status, live_url, evidence_url, submitted_at,
    content, created_at, updated_at, anchor_text, reciprocal, actual_rel, link_method, http_status, paid
  ) SELECT
    id, workspace_id, campaign_id, product_id, resource_id, account_id, status, live_url, evidence_url, submitted_at,
    content, created_at, updated_at, anchor_text, reciprocal, actual_rel, link_method, http_status, paid
  FROM submissions`,
  `DROP TABLE submissions`,
  `ALTER TABLE submissions_new RENAME TO submissions`,
  `CREATE INDEX submissions_workspace ON submissions (workspace_id)`,
];

const POSTGRES_SUBMISSION_EXTRAS_STATEMENTS: readonly string[] = [
  `ALTER TABLE submissions DROP CONSTRAINT submissions_status_check`,
  `ALTER TABLE submissions ADD CONSTRAINT submissions_status_check
    CHECK (status IN ('draft', 'pending_approval', 'submitted', 'live', 'rejected', 'skipped', 'cancelled'))`,
  `ALTER TABLE submissions ADD COLUMN evidence_url TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE submissions ADD COLUMN submitted_at TEXT`,
];

export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users (lower(email))`,

  `CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS customer_members (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    user_id TEXT NOT NULL REFERENCES users (id),
    role TEXT NOT NULL CHECK (role IN ('owner', 'billing_admin', 'member')),
    created_at TEXT NOT NULL,
    UNIQUE (customer_id, user_id)
  )`,

  `CREATE TABLE IF NOT EXISTS customer_policies (
    customer_id TEXT PRIMARY KEY REFERENCES customers (id),
    allow_agent_register INTEGER NOT NULL DEFAULT 0 CHECK (allow_agent_register IN (0, 1)),
    allow_agent_pay INTEGER NOT NULL DEFAULT 0 CHECK (allow_agent_pay IN (0, 1)),
    allow_agent_official_submit INTEGER NOT NULL DEFAULT 0 CHECK (allow_agent_official_submit IN (0, 1))
  )`,

  `CREATE TABLE IF NOT EXISTS billing_customers (
    customer_id TEXT PRIMARY KEY REFERENCES customers (id),
    provider TEXT NOT NULL,
    provider_customer_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS plans (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    currency TEXT NOT NULL,
    price_cents INTEGER NOT NULL,
    max_workspaces INTEGER NOT NULL,
    max_members INTEGER NOT NULL,
    max_resources INTEGER NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL UNIQUE REFERENCES customers (id),
    plan_code TEXT NOT NULL REFERENCES plans (code),
    status TEXT NOT NULL CHECK (status IN ('active', 'past_due', 'canceled')),
    current_period_end TEXT,
    past_due_since TEXT,
    grace_until TEXT,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    subscription_id TEXT REFERENCES subscriptions (id),
    amount_cents INTEGER NOT NULL,
    currency TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'paid', 'void')),
    issued_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS workspaces_name_lower ON workspaces (customer_id, lower(name))`,

  `CREATE TABLE IF NOT EXISTS workspace_members (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    user_id TEXT NOT NULL REFERENCES users (id),
    role TEXT NOT NULL CHECK (role IN ('admin', 'writer', 'reader')),
    created_at TEXT NOT NULL,
    UNIQUE (workspace_id, user_id)
  )`,

  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id),
    token_hash TEXT NOT NULL UNIQUE,
    csrf_token TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS api_tokens (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    created_by_user_id TEXT NOT NULL REFERENCES users (id),
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    library_access INTEGER NOT NULL DEFAULT 0 CHECK (library_access IN (0, 1)),
    revoked_at TEXT,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS api_token_workspaces (
    token_id TEXT NOT NULL REFERENCES api_tokens (id),
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    PRIMARY KEY (token_id, workspace_id)
  )`,

  `CREATE TABLE IF NOT EXISTS resources (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    workspace_id TEXT REFERENCES workspaces (id),
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    categories TEXT NOT NULL,
    region TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    cost_model TEXT NOT NULL CHECK (cost_model IN ('free', 'freemium', 'paid')),
    follow_type TEXT NOT NULL CHECK (follow_type IN ('dofollow', 'nofollow', 'mixed', 'unknown')),
    quality_score INTEGER NOT NULL CHECK (quality_score BETWEEN 0 AND 100),
    evidence TEXT NOT NULL DEFAULT '',
    confidence INTEGER NOT NULL CHECK (confidence BETWEEN 0 AND 100),
    status TEXT NOT NULL CHECK (status IN ('candidate', 'active', 'paused', 'rejected')),
    last_verified_at TEXT,
    verify_interval_days INTEGER NOT NULL DEFAULT 30,
    sources TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS resources_url_scope ON resources (customer_id, coalesce(workspace_id, ''), lower(url))`,
  `CREATE INDEX IF NOT EXISTS resources_customer ON resources (customer_id)`,

  `CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    name TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '',
    background TEXT NOT NULL DEFAULT '',
    categories TEXT NOT NULL DEFAULT '[]',
    region TEXT NOT NULL DEFAULT '',
    audience TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS products_name_lower ON products (workspace_id, lower(name))`,

  `CREATE TABLE IF NOT EXISTS strategies (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    name TEXT NOT NULL,
    budget TEXT NOT NULL CHECK (budget IN ('low', 'medium', 'high')),
    follow_preference TEXT NOT NULL CHECK (follow_preference IN ('dofollow', 'nofollow', 'any')),
    categories TEXT NOT NULL DEFAULT '[]',
    region TEXT NOT NULL DEFAULT '',
    channel TEXT NOT NULL CHECK (channel IN ('seo', 'geo', 'both')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS strategies_name_lower ON strategies (workspace_id, lower(name))`,

  `CREATE TABLE IF NOT EXISTS campaigns (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    product_id TEXT NOT NULL REFERENCES products (id),
    strategy_id TEXT NOT NULL REFERENCES strategies (id),
    name TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'paused', 'completed')),
    starts_on TEXT,
    ends_on TEXT,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS outreach_accounts (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    resource_id TEXT REFERENCES resources (id),
    label TEXT NOT NULL,
    login_identifier TEXT NOT NULL,
    password_manager_ref TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    registered INTEGER NOT NULL DEFAULT 0 CHECK (registered IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS submissions (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    campaign_id TEXT NOT NULL REFERENCES campaigns (id),
    product_id TEXT NOT NULL REFERENCES products (id),
    resource_id TEXT NOT NULL REFERENCES resources (id),
    account_id TEXT REFERENCES outreach_accounts (id),
    status TEXT NOT NULL CHECK (status IN ('draft', 'pending_approval', 'submitted', 'live', 'rejected', 'skipped')),
    live_url TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (campaign_id, resource_id)
  )`,
  `CREATE INDEX IF NOT EXISTS submissions_workspace ON submissions (workspace_id)`,

  `CREATE TABLE IF NOT EXISTS work_logs (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    workspace_id TEXT REFERENCES workspaces (id),
    campaign_id TEXT REFERENCES campaigns (id),
    submission_id TEXT REFERENCES submissions (id),
    resource_id TEXT REFERENCES resources (id),
    body TEXT NOT NULL,
    author_label TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS activity_log (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    workspace_id TEXT,
    actor_label TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS metric_snapshots (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    product_id TEXT NOT NULL REFERENCES products (id),
    metric_name TEXT NOT NULL,
    value DOUBLE PRECISION NOT NULL,
    unit TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS approvals (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    action TEXT NOT NULL CHECK (action IN ('register', 'pay', 'official_submit')),
    subject_type TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'executed')),
    requested_by TEXT NOT NULL,
    decided_by TEXT,
    decision_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    decided_at TEXT,
    executed_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS approvals_workspace_status ON approvals (workspace_id, status)`,

  `CREATE TABLE IF NOT EXISTS recorded_actions (
    id TEXT PRIMARY KEY,
    approval_id TEXT REFERENCES approvals (id),
    customer_id TEXT NOT NULL,
    workspace_id TEXT,
    action TEXT NOT NULL,
    subject_type TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    workspace_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('reverify_resources', 'metric_pull_reminder', 'approval_reminder')),
    status TEXT NOT NULL CHECK (status IN ('pending', 'done', 'failed')),
    run_at TEXT NOT NULL,
    payload TEXT NOT NULL,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    finished_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS jobs_customer_status ON jobs (customer_id, status)`,

  `INSERT INTO plans (code, name, currency, price_cents, max_workspaces, max_members, max_resources) VALUES
    ('free', 'Free', 'USD', 0, 1, 3, 50),
    ('pro', 'Pro', 'USD', 1900, 5, 15, 1000),
    ('team', 'Team', 'USD', 5900, 30, 100, 10000)`,
];

// Approvals were removed. Legacy pending_approval rows become pending_check, the approvals table is dropped,
// and recorded_actions keeps its history without the approval link. SQLite rebuilds each table whose CHECK changes.
const SQLITE_REMOVE_APPROVALS_STATEMENTS: readonly string[] = [
  `UPDATE submissions SET status = 'pending_check' WHERE status = 'pending_approval'`,
  `DELETE FROM jobs WHERE kind = 'approval_reminder'`,
  `CREATE TABLE submissions_new (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces (id),
    campaign_id TEXT NOT NULL REFERENCES campaigns (id),
    product_id TEXT NOT NULL REFERENCES products (id),
    resource_id TEXT NOT NULL REFERENCES resources (id),
    account_id TEXT REFERENCES outreach_accounts (id),
    status TEXT NOT NULL CHECK (status IN ('draft', 'pending_check', 'blocked', 'submitted', 'live', 'rejected', 'skipped', 'cancelled')),
    live_url TEXT NOT NULL DEFAULT '',
    evidence_url TEXT NOT NULL DEFAULT '',
    submitted_at TEXT,
    content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    anchor_text TEXT,
    reciprocal TEXT NOT NULL DEFAULT 'unknown' CHECK (reciprocal IN ('unknown', 'yes', 'no')),
    actual_rel TEXT,
    link_method TEXT NOT NULL DEFAULT 'unknown' CHECK (link_method IN ('unknown', 'direct', 'shortlink', 'internal')),
    http_status INTEGER CHECK (http_status BETWEEN 100 AND 599),
    paid INTEGER NOT NULL DEFAULT 0 CHECK (paid IN (0, 1)),
    paid_amount TEXT,
    paid_currency TEXT,
    paid_at TEXT,
    UNIQUE (campaign_id, resource_id)
  )`,
  `INSERT INTO submissions_new (
    id, workspace_id, campaign_id, product_id, resource_id, account_id, status, live_url, evidence_url, submitted_at,
    content, created_at, updated_at, anchor_text, reciprocal, actual_rel, link_method, http_status, paid,
    paid_amount, paid_currency, paid_at
  ) SELECT
    id, workspace_id, campaign_id, product_id, resource_id, account_id, status, live_url, evidence_url, submitted_at,
    content, created_at, updated_at, anchor_text, reciprocal, actual_rel, link_method, http_status, paid,
    paid_amount, paid_currency, paid_at
  FROM submissions`,
  `DROP TABLE submissions`,
  `ALTER TABLE submissions_new RENAME TO submissions`,
  `CREATE INDEX submissions_workspace ON submissions (workspace_id)`,
  `CREATE TABLE recorded_actions_new (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    workspace_id TEXT,
    action TEXT NOT NULL,
    subject_type TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `INSERT INTO recorded_actions_new (id, customer_id, workspace_id, action, subject_type, subject_id, detail, created_at)
    SELECT id, customer_id, workspace_id, action, subject_type, subject_id, detail, created_at FROM recorded_actions`,
  `DROP TABLE recorded_actions`,
  `ALTER TABLE recorded_actions_new RENAME TO recorded_actions`,
  `CREATE TABLE jobs_new (
    id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers (id),
    workspace_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('reverify_resources', 'metric_pull_reminder')),
    status TEXT NOT NULL CHECK (status IN ('pending', 'done', 'failed')),
    run_at TEXT NOT NULL,
    payload TEXT NOT NULL,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    finished_at TEXT
  )`,
  `INSERT INTO jobs_new (id, customer_id, workspace_id, kind, status, run_at, payload, last_error, created_at, finished_at)
    SELECT id, customer_id, workspace_id, kind, status, run_at, payload, last_error, created_at, finished_at FROM jobs`,
  `DROP TABLE jobs`,
  `ALTER TABLE jobs_new RENAME TO jobs`,
  `CREATE INDEX jobs_customer_status ON jobs (customer_id, status)`,
  `DROP TABLE approvals`,
];

const POSTGRES_REMOVE_APPROVALS_STATEMENTS: readonly string[] = [
  `UPDATE submissions SET status = 'pending_check' WHERE status = 'pending_approval'`,
  `ALTER TABLE submissions DROP CONSTRAINT submissions_status_check`,
  `ALTER TABLE submissions ADD CONSTRAINT submissions_status_check
    CHECK (status IN ('draft', 'pending_check', 'blocked', 'submitted', 'live', 'rejected', 'skipped', 'cancelled'))`,
  `DELETE FROM jobs WHERE kind = 'approval_reminder'`,
  `ALTER TABLE jobs DROP CONSTRAINT jobs_kind_check`,
  `ALTER TABLE jobs ADD CONSTRAINT jobs_kind_check CHECK (kind IN ('reverify_resources', 'metric_pull_reminder'))`,
  `ALTER TABLE recorded_actions DROP COLUMN approval_id`,
  `DROP TABLE approvals`,
];

export const MIGRATIONS: readonly {
  id: string;
  statements: readonly string[];
  sqliteStatements?: readonly string[];
  postgresStatements?: readonly string[];
  disableSqliteForeignKeys?: boolean;
}[] = [
  { id: MIGRATION_ID, statements: SCHEMA_STATEMENTS },
  { id: "002_stripe_billing", statements: STRIPE_STATEMENTS },
  { id: "003_community_installation", statements: COMMUNITY_STATEMENTS },
  {
    id: "004_resource_retired",
    statements: [],
    sqliteStatements: SQLITE_RESOURCE_RETIRED_STATEMENTS,
    postgresStatements: POSTGRES_RESOURCE_RETIRED_STATEMENTS,
    disableSqliteForeignKeys: true,
  },
  { id: "005_api_token_read_only", statements: API_TOKEN_READ_ONLY_STATEMENTS },
  {
    id: "006_resource_cost_unknown",
    statements: [],
    sqliteStatements: SQLITE_RESOURCE_COST_UNKNOWN_STATEMENTS,
    postgresStatements: POSTGRES_RESOURCE_COST_UNKNOWN_STATEMENTS,
    disableSqliteForeignKeys: true,
  },
  {
    id: "007_submission_extras",
    statements: [],
    sqliteStatements: SQLITE_SUBMISSION_EXTRAS_STATEMENTS,
    postgresStatements: POSTGRES_SUBMISSION_EXTRAS_STATEMENTS,
    disableSqliteForeignKeys: true,
  },
  {
    id: "008_link_observations",
    statements: [
      `ALTER TABLE resources ADD COLUMN quality_rated INTEGER NOT NULL DEFAULT 0 CHECK (quality_rated IN (0, 1))`,
      `UPDATE resources SET quality_rated = 1 WHERE quality_score > 0`,
      `ALTER TABLE submissions ADD COLUMN anchor_text TEXT`,
      `ALTER TABLE submissions ADD COLUMN reciprocal TEXT NOT NULL DEFAULT 'unknown' CHECK (reciprocal IN ('unknown', 'yes', 'no'))`,
      `ALTER TABLE submissions ADD COLUMN actual_rel TEXT`,
      `ALTER TABLE submissions ADD COLUMN link_method TEXT NOT NULL DEFAULT 'unknown' CHECK (link_method IN ('unknown', 'direct', 'shortlink', 'internal'))`,
      `ALTER TABLE submissions ADD COLUMN http_status INTEGER CHECK (http_status BETWEEN 100 AND 599)`,
    ],
  },
  {
    id: "009_campaign_type",
    statements: [
      `ALTER TABLE campaigns ADD COLUMN campaign_type TEXT NOT NULL DEFAULT 'directory_submission'
       CHECK (campaign_type IN ('directory_submission', 'link_exchange', 'other'))`,
    ],
  },
  {
    // Lets concurrent requests for the same subject converge on one pending approval.
    id: "010_one_pending_approval",
    statements: [
      `CREATE UNIQUE INDEX IF NOT EXISTS approvals_one_pending
       ON approvals (workspace_id, action, subject_type, subject_id) WHERE status = 'pending'`,
    ],
  },
  {
    // An agent claims one resource for one product in one workspace. A lease that passed its expiry can be taken over.
    id: "011_task_claims",
    statements: [
      `CREATE TABLE IF NOT EXISTS task_claims (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL REFERENCES customers (id),
        workspace_id TEXT NOT NULL REFERENCES workspaces (id),
        product_id TEXT NOT NULL REFERENCES products (id),
        resource_id TEXT NOT NULL REFERENCES resources (id),
        holder TEXT NOT NULL,
        token TEXT NOT NULL,
        claimed_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        released_at TEXT
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_task_claims_active
        ON task_claims (workspace_id, product_id, resource_id) WHERE released_at IS NULL`,
    ],
  },
  {
    // A client Idempotency-Key replays the stored response of a completed write. Keys are scoped per workspace and actor.
    id: "012_idempotency_keys",
    statements: [
      `CREATE TABLE IF NOT EXISTS idempotency_keys (
        scope TEXT NOT NULL,
        key TEXT NOT NULL,
        response TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (scope, key)
      )`,
    ],
  },
  {
    // Lease tokens are stored only as SHA-256 hashes, like session and API tokens. Claims made before this
    // migration have no hash, so they cannot be released and expire on schedule.
    id: "013_task_claim_token_hash",
    statements: [
      `ALTER TABLE task_claims ADD COLUMN token_hash TEXT`,
      `ALTER TABLE task_claims DROP COLUMN token`,
    ],
  },
  {
    // Daily request counts per coarse client class and surface. Stores no IP address, account or user agent string.
    id: "014_agent_visits",
    statements: [
      `CREATE TABLE IF NOT EXISTS agent_visits (
        day TEXT NOT NULL,
        client_class TEXT NOT NULL,
        surface TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, client_class, surface)
      )`,
    ],
  },
  {
    // Whether the listing fee was paid outside the platform. Recorded as a fact, like outreach_accounts.registered.
    id: "015_submission_paid",
    statements: [
      `ALTER TABLE submissions ADD COLUMN paid INTEGER NOT NULL DEFAULT 0 CHECK (paid IN (0, 1))`,
    ],
  },
  {
    // Adds the paid amount, currency and date, and the pending_check and blocked statuses.
    // Legacy approval rows keep pending_approval. SQLite cannot alter a CHECK, so its table is rebuilt.
    id: "016_submission_status_paid_detail",
    statements: [
      `ALTER TABLE submissions ADD COLUMN paid_amount TEXT`,
      `ALTER TABLE submissions ADD COLUMN paid_currency TEXT`,
      `ALTER TABLE submissions ADD COLUMN paid_at TEXT`,
      `ALTER TABLE submissions DROP CONSTRAINT submissions_status_check`,
      `ALTER TABLE submissions ADD CONSTRAINT submissions_status_check
        CHECK (status IN ('draft', 'pending_approval', 'pending_check', 'blocked', 'submitted', 'live', 'rejected', 'skipped', 'cancelled'))`,
    ],
    sqliteStatements: SQLITE_SUBMISSION_STATUS_PAID_STATEMENTS,
    disableSqliteForeignKeys: true,
  },
  {
    id: "017_remove_approvals",
    statements: [],
    sqliteStatements: SQLITE_REMOVE_APPROVALS_STATEMENTS,
    postgresStatements: POSTGRES_REMOVE_APPROVALS_STATEMENTS,
    disableSqliteForeignKeys: true,
  },
  {
    // The site's user ID for an outreach account, kept apart from notes so it can be queried and extended later.
    id: "018_account_external_user_id",
    statements: [
      `ALTER TABLE outreach_accounts ADD COLUMN external_user_id TEXT NOT NULL DEFAULT ''`,
    ],
  },
  {
    // Agent-side results are recorded on submissions, so the approval-era policy flags and action log are no longer read.
    id: "019_drop_unused_policy_and_action_log",
    statements: [`DROP TABLE customer_policies`, `DROP TABLE recorded_actions`],
  },
  {
    // Masked token prefix/suffix hint for the web list, and updated SaaS plan resource & member limits.
    id: "020_token_hint_and_plan_limits",
    statements: [
      `ALTER TABLE api_tokens ADD COLUMN token_hint TEXT NOT NULL DEFAULT ''`,
      `UPDATE plans SET max_resources = 1000, max_members = 3 WHERE code = 'free'`,
      `UPDATE plans SET max_resources = 5000, max_members = 5 WHERE code = 'pro'`,
      `UPDATE plans SET max_resources = 20000, max_members = 20 WHERE code = 'team'`,
    ],
  },
  {
    // Organization and workspace-level playbook addenda with full version history for rollback.
    id: "021_playbook_overrides",
    statements: [
      `CREATE TABLE IF NOT EXISTS playbook_overrides (
        id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL REFERENCES customers (id),
        workspace_id TEXT REFERENCES workspaces (id),
        playbook_name TEXT NOT NULL,
        locale TEXT NOT NULL CHECK (locale IN ('en', 'zh')),
        version INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'superseded', 'rolled_back')),
        addendum TEXT NOT NULL,
        evidence_summary TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_playbook_overrides_lookup
        ON playbook_overrides (customer_id, playbook_name, locale, status)`,
    ],
  },
  {
    // Organizations created before billing rows were provisioned (e.g. older preview DBs) would fail with "Subscription not found".
    id: "022_backfill_missing_subscriptions",
    statements: [
      `INSERT INTO billing_customers (customer_id, provider, provider_customer_id, created_at)
        SELECT c.id, 'fake', 'fake_cus_' || substr(replace(c.id, '-', ''), 1, 16), c.created_at
        FROM customers c
        WHERE NOT EXISTS (SELECT 1 FROM billing_customers b WHERE b.customer_id = c.id)`,
      `INSERT INTO subscriptions (id, customer_id, plan_code, status, current_period_end, updated_at)
        SELECT 'sub_' || c.id, c.id, 'free', 'active', NULL, c.created_at
        FROM customers c
        WHERE NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.customer_id = c.id)`,
    ],
  },
  {
    // Monthly cap on newly created submission records per organization (UTC calendar month).
    id: "023_submission_quota",
    statements: [
      `ALTER TABLE plans ADD COLUMN max_submissions_per_month INTEGER NOT NULL DEFAULT 0`,
      `UPDATE plans SET max_submissions_per_month = 1000 WHERE code = 'free'`,
      `UPDATE plans SET max_submissions_per_month = 5000 WHERE code = 'pro'`,
      `UPDATE plans SET max_submissions_per_month = 20000 WHERE code = 'team'`,
    ],
  },
  {
    // Launch pricing. Databases seeded before this migration still hold the earlier $49/$149 prices.
    id: "024_launch_pricing",
    statements: [
      `UPDATE plans SET price_cents = 1900 WHERE code = 'pro'`,
      `UPDATE plans SET price_cents = 5900 WHERE code = 'team'`,
    ],
  },
];
