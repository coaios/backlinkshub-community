import type { Budget, Channel, CostModel, FollowPreference, FollowType, ResourceStatus } from "./types.js";

export interface RankResource {
  id: string;
  name: string;
  categories: string[];
  region: string;
  costModel: CostModel;
  followType: FollowType;
  qualityScore: number;
  qualityRated: boolean;
  confidence: number;
  status: ResourceStatus;
  lastVerifiedAt: string | null;
}

export interface RankInput {
  resource: RankResource;
  product: { categories: string[]; region: string; background?: string };
  strategy: {
    budget: Budget;
    followPreference: FollowPreference;
    categories: string[];
    region: string;
    channel: Channel;
  };
  alreadyUsed: boolean;
  now?: number;
}

export interface RankScore {
  score: number;
  reasons: string[];
}

const DAY = 24 * 60 * 60 * 1000;

/** Canonical resource-library category aliases so legacy product tags still match. */
export const CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  "general-tool": "general-tool-directory",
  "document-tools": "general-tool-directory",
  productivity: "general-tool-directory",
  "consumer-tool": "general-tool-directory",
};

export function normalizeCategory(category: string): string {
  const clean = category.trim().toLowerCase();
  return CATEGORY_ALIASES[clean] ?? clean;
}

/**
 * Rule-based fit score. Higher is better. This is not a model; the weights are
 * explicit so an operator can explain a recommendation.
 */
export function scoreResource(input: RankInput): RankScore {
  const { resource, product, strategy } = input;
  const now = input.now ?? Date.now();
  let score = 0;
  const reasons: string[] = [];

  const wanted = new Set([...product.categories, ...strategy.categories].map(normalizeCategory));
  const overlap = [...new Set(resource.categories.map(normalizeCategory).filter((category) => wanted.has(category)))];
  if (overlap.length) {
    const points = Math.min(75, overlap.length * 25);
    score += points;
    reasons.push(`category overlap (${overlap.join(", ")}) +${points}`);
  }

  if (product.background) {
    const words = product.background
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 4);
    const haystack = `${resource.name} ${resource.categories.join(" ")}`.toLowerCase();
    if (words.some((word) => haystack.includes(word))) {
      score += 4;
      reasons.push("matches the product background +4");
    }
  }

  const resourceRegion = resource.region.trim().toLowerCase();
  const strategyRegion = strategy.region.trim().toLowerCase();
  const productRegion = product.region.trim().toLowerCase();
  const targetRegion = strategyRegion || productRegion;
  if (!resourceRegion || !targetRegion) {
    score += 8;
    reasons.push("region unspecified +8");
  } else if (resourceRegion === targetRegion) {
    score += 20;
    reasons.push(`region ${resourceRegion} +20`);
  }

  if (strategy.followPreference === "any") {
    score += 5;
    reasons.push("follow preference is open +5");
  } else if (resource.followType === strategy.followPreference) {
    score += 20;
    reasons.push(`follow ${resource.followType} +20`);
  } else if (strategy.followPreference === "dofollow" && resource.followType === "nofollow") {
    score -= 15;
    reasons.push("nofollow against a dofollow preference -15");
  }

  score += costPoints(strategy.budget, resource.costModel, reasons);

  if ((strategy.channel === "geo" || strategy.channel === "both") && resource.categories.includes("geo")) {
    score += 12;
    reasons.push("geo channel +12");
  }
  if (strategy.channel === "seo" && resource.followType === "dofollow") {
    score += 6;
    reasons.push("dofollow for an SEO strategy +6");
  }

  const quality = Math.round(resource.qualityScore * 0.4 * 10) / 10;
  const confidence = Math.round(resource.confidence * 0.15 * 10) / 10;
  score += quality + confidence;
  reasons.push(resource.qualityRated ? `quality +${quality}` : "quality not rated");
  reasons.push(`confidence +${confidence}`);

  if (resource.status === "active") {
    score += 10;
    reasons.push("active +10");
  }

  if (!resource.lastVerifiedAt) {
    score -= 5;
    reasons.push("never verified -5");
  } else if (now - Date.parse(resource.lastVerifiedAt) <= 90 * DAY) {
    score += 8;
    reasons.push("verified in the last 90 days +8");
  }

  if (input.alreadyUsed) {
    score -= 100;
    reasons.push("already used for this product -100");
  }

  return { score: Math.round(score * 100) / 100, reasons };
}

function costPoints(budget: Budget, cost: CostModel, reasons: string[]): number {
  const table: Record<Budget, Record<CostModel, number>> = {
    low: { unknown: 0, free: 15, freemium: 5, paid: -25 },
    medium: { unknown: 0, free: 8, freemium: 10, paid: 0 },
    high: { unknown: 0, free: 5, freemium: 5, paid: 8 },
  };
  const points = table[budget][cost];
  reasons.push(`${cost} on a ${budget} budget ${points >= 0 ? "+" : ""}${points}`);
  return points;
}
