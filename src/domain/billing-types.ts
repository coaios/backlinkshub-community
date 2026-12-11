/** Days writes stay open after a payment failure. Reads continue either way. */
export const GRACE_DAYS = 7;

export function writesBlocked(status: string, graceUntil: string | null, now = Date.now()): boolean {
  if (status === "canceled") return true;
  if (status !== "past_due") return false;
  if (!graceUntil) return true;
  return Date.parse(graceUntil) <= now;
}

export type BillingLabel =
  | "local (fake)"
  | "Stripe test"
  | "Waffo test"
  | "Waffo live"
  | "Stripe test + Waffo test"
  | "Stripe test + Waffo live";

export type WaffoEnvironment = "test" | "prod";

export interface WaffoRuntime {
  environment: WaffoEnvironment;
  merchantId: string;
  storeId: string;
  privateKey: string;
  productPro: string;
  productTeam: string;
}

export interface BillingRuntime {
  mode: "fake" | "stripe_test";
  label: BillingLabel;
  liveKeysIgnored: boolean;
  publishableKey: string | null;
  secretKey: string | null;
  webhookSecret: string | null;
  pricePro: string | null;
  priceTeam: string | null;
  waffo: WaffoRuntime | null;
}

export interface WaffoCheckoutInput {
  productId: string;
  buyerIdentity: string;
  successUrl: string;
  metadata: Record<string, string>;
}

export interface WaffoClient {
  createCheckout(input: WaffoCheckoutInput): Promise<{ url: string }>;
  createPortalLink(input: { storeId: string; buyerIdentity: string }): Promise<{ url: string }>;
}

export interface StripeCustomerInput {
  name: string;
  email?: string;
  metadata: Record<string, string>;
}

export interface StripeCheckoutInput {
  customer: string;
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  clientReferenceId: string;
  metadata: Record<string, string>;
}

export interface StripeClient {
  createCustomer(input: StripeCustomerInput): Promise<{ id: string }>;
  createCheckoutSession(input: StripeCheckoutInput): Promise<{ id: string; url: string }>;
  createPortalSession(input: { customer: string; returnUrl: string }): Promise<{ url: string }>;
}

export type ProviderSubscriptionStatus = "active" | "past_due" | "canceled" | "ignored";

export type ProviderEvent =
  | {
      id: string;
      type: "subscription.upsert" | "subscription.deleted";
      providerCustomerId: string;
      providerSubscriptionId: string;
      status: ProviderSubscriptionStatus;
      priceId: string | null;
      planCode?: "pro" | "team" | null;
      currentPeriodEnd: string | null;
      customerId: string | null;
    }
  | {
      id: string;
      type: "invoice.paid" | "invoice.payment_failed";
      providerCustomerId: string;
      providerInvoiceId: string;
      amountCents: number;
      currency: string;
      customerId: string | null;
    }
  | { id: string; type: "ignored"; originalType: string };

export function localBillingRuntime(liveKeysIgnored = false): BillingRuntime {
  return {
    mode: "fake",
    label: "local (fake)",
    liveKeysIgnored,
    publishableKey: null,
    secretKey: null,
    webhookSecret: null,
    pricePro: null,
    priceTeam: null,
    waffo: null,
  };
}
