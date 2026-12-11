import type { Hub } from "./domain/service.js";
import { userActor } from "./domain/service.js";

/** Fictional local data. Nothing here refers to a real product or directory. */
export const FIXTURE = {
  email: "ada@northwind.example",
  password: "example-password",
  displayName: "Ada North",
  customerName: "Northwind Studio",
  harbor: "Harbor Notes",
  lumen: "Lumen Labs",
  product: "Paper Crane",
  productUrl: "https://papercrane.example",
  strategy: "Quiet dofollow",
  atlas: "Example Atlas",
  atlasUrl: "https://atlas.example",
} as const;

export interface SeedSummary {
  seeded: boolean;
  email: string;
  password: string;
  customerId: string;
  workspaceIds: { harbor: string; lumen: string };
  productId: string;
  strategyId: string;
  resourceId: string;
  campaignId: string;
  submissionId: string;
}

export async function seed(hub: Hub): Promise<SeedSummary> {
  const existing = await lookup(hub);
  if (existing) return { seeded: false, ...existing };

  const auth = await hub.signUp({
    email: FIXTURE.email,
    password: FIXTURE.password,
    displayName: FIXTURE.displayName,
    customerName: FIXTURE.customerName,
  });
  const actor = userActor(auth.user.id);
  await hub.changePlan(actor, auth.customer.id, "pro");
  const harbor = await hub.createWorkspace(actor, { customerId: auth.customer.id, name: FIXTURE.harbor });
  const lumen = await hub.createWorkspace(actor, { customerId: auth.customer.id, name: FIXTURE.lumen });
  const verified = new Date().toISOString();
  const stale = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
  const atlas = await hub.createResource(actor, {
    customerId: auth.customer.id,
    name: FIXTURE.atlas,
    url: FIXTURE.atlasUrl,
    categories: "notes, writing",
    region: "us",
    costModel: "free",
    followType: "dofollow",
    qualityScore: 82,
    evidence: "Fictional listing page reviewed on atlas.example. Editorial profile links are dofollow.",
    confidence: 90,
    status: "active",
    lastVerifiedAt: verified,
    sources: "manual, https://atlas.example/about",
    notes: "Shared across Northwind workspaces.",
  });
  await hub.createResource(actor, {
    customerId: auth.customer.id,
    name: "Example Billboard",
    url: "https://billboard.example",
    categories: "notes",
    region: "us",
    costModel: "paid",
    followType: "dofollow",
    qualityScore: 88,
    evidence: "Fictional media kit lists a paid placement. Useful only if the budget grows.",
    confidence: 60,
    status: "active",
    lastVerifiedAt: verified,
    sources: "manual",
  });
  await hub.createResource(actor, {
    customerId: auth.customer.id,
    name: "Example Kitchen",
    url: "https://kitchen.example",
    categories: "food",
    region: "eu",
    costModel: "free",
    followType: "nofollow",
    qualityScore: 70,
    evidence: "Fictional directory for recipes. Poor fit for a notes product.",
    confidence: 40,
    status: "active",
    sources: "manual",
  });
  await hub.createResource(actor, {
    customerId: auth.customer.id,
    workspaceId: harbor.id,
    name: "Example Nook",
    url: "https://nook.example",
    categories: "notes",
    region: "us",
    costModel: "free",
    followType: "dofollow",
    qualityScore: 40,
    evidence: "Private note for Harbor Notes only. Not part of the shared library.",
    confidence: 55,
    status: "candidate",
    sources: "manual",
  });
  await hub.createResource(actor, {
    customerId: auth.customer.id,
    name: "Example Lantern",
    url: "https://lantern.example",
    categories: "writing",
    region: "us",
    costModel: "freemium",
    followType: "mixed",
    qualityScore: 50,
    evidence: "Last checked months ago. The re-verification job should surface it.",
    confidence: 45,
    status: "active",
    lastVerifiedAt: stale,
    verifyIntervalDays: 30,
    sources: "manual",
  });
  const product = await hub.createProduct(actor, harbor.id, {
    name: FIXTURE.product,
    url: FIXTURE.productUrl,
    background: "Paper Crane is a fictional notes app for field researchers who write offline.",
    categories: "notes, writing",
    region: "us",
    audience: "Field researchers",
  });
  const strategy = await hub.createStrategy(actor, harbor.id, {
    name: FIXTURE.strategy,
    budget: "low",
    followPreference: "dofollow",
    categories: "notes",
    region: "us",
    channel: "seo",
    notes: "Prefer free directories until the fictional launch month ends.",
  });
  const campaign = await hub.createCampaign(actor, harbor.id, {
    name: "Spring desks",
    productId: product.id,
    strategyId: strategy.id,
    notes: "A short fictional outreach window.",
    status: "active",
  });
  const account = await hub.createOutreachAccount(actor, harbor.id, {
    label: "Atlas desk",
    loginIdentifier: "ada@northwind.example",
    passwordManagerRef: "pm://northwind/atlas-example",
    resourceId: atlas.id,
  });
  const submission = await hub.draftSubmission(actor, harbor.id, {
    campaignId: campaign.id,
    resourceId: atlas.id,
    accountId: account.id,
    content: "Paper Crane helps field researchers keep notes when they are offline.",
  });
  await hub.addWorkLog(actor, {
    workspaceId: harbor.id,
    campaignId: campaign.id,
    submissionId: submission.id,
    resourceId: atlas.id,
    body: "Drafted the Atlas profile and submitted it to the directory. Did not register. Paid the listing fee on the directory and recorded it.",
  });
  await hub.updateSubmission(actor, harbor.id, submission.id, {
    status: "submitted",
    evidenceUrl: "https://directory.example/submissions/atlas-example",
    paid: true,
  });
  await hub.addMetric(actor, harbor.id, {
    productId: product.id,
    metricName: "traffic",
    value: 1280,
    unit: "visits",
    source: "manual",
    observedAt: verified,
  });
  return {
    seeded: true,
    email: FIXTURE.email,
    password: FIXTURE.password,
    customerId: auth.customer.id,
    workspaceIds: { harbor: harbor.id, lumen: lumen.id },
    productId: product.id,
    strategyId: strategy.id,
    resourceId: atlas.id,
    campaignId: campaign.id,
    submissionId: submission.id,
  };
}

async function lookup(hub: Hub): Promise<Omit<SeedSummary, "seeded"> | null> {
  try {
    const actor = await hub.localActorByEmail(FIXTURE.email);
    const customers = await hub.listCustomers(actor);
    const customer = customers.find((item) => item.name === FIXTURE.customerName);
    if (!customer) return null;
    const workspaces = await hub.listWorkspaces(actor, customer.id);
    const harbor = workspaces.find((item) => item.name === FIXTURE.harbor);
    const lumen = workspaces.find((item) => item.name === FIXTURE.lumen);
    if (!harbor || !lumen) return null;
    const products = await hub.listProducts(actor, harbor.id);
    const product = products.find((item) => item.name === FIXTURE.product);
    const strategies = await hub.listStrategies(actor, harbor.id);
    const strategy = strategies.find((item) => item.name === FIXTURE.strategy);
    const resources = await hub.searchResources(actor, { customerId: customer.id, workspaceId: harbor.id, q: FIXTURE.atlas });
    const resource = resources.find((item) => item.name === FIXTURE.atlas);
    const campaigns = await hub.listCampaigns(actor, harbor.id);
    const campaign = campaigns.find((item) => item.name === "Spring desks");
    const submissions = await hub.listSubmissions(actor, harbor.id);
    const submission = submissions.find((item) => item.resourceId === resource?.id);
    if (!product || !strategy || !resource || !campaign || !submission) return null;
    return {
      email: FIXTURE.email,
      password: FIXTURE.password,
      customerId: customer.id,
      workspaceIds: { harbor: harbor.id, lumen: lumen.id },
      productId: product.id,
      strategyId: strategy.id,
      resourceId: resource.id,
      campaignId: campaign.id,
      submissionId: submission.id,
    };
  } catch {
    return null;
  }
}
