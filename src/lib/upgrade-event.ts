// Owner-dashboard upgrade prompt events.
// schedi-web writes one Analytics Engine point per impression, click, or dismissal.
// The dataset is schedi_upgrade_events. A missing binding accepts the event and stores nothing.
// No email, name, or card data is stored. The tenant id is the public business slug.

export const UPGRADE_EVENTS_DATASET = "schedi_upgrade_events";

export const UPGRADE_EVENT_KINDS = ["impression", "click", "dismiss"] as const;
export const UPGRADE_VARIANTS = ["a", "b"] as const;

/** Same gates as src/lib/upgrade-prompt.js. Prices are the live Stripe plans. */
export const UPGRADE_META = {
  service: { targetPlan: "starter", price: 29, plans: ["free"] },
  free_overview: { targetPlan: "starter", price: 29, plans: ["free"] },
  week_near: { targetPlan: "starter", price: 29, plans: ["free"] },
  week_cap: { targetPlan: "starter", price: 29, plans: ["free"] },
  week_block: { targetPlan: "starter", price: 29, plans: ["free"] },
  payment_cashapp: { targetPlan: "starter", price: 29, plans: ["free"] },
  payment_venmo: { targetPlan: "starter", price: 29, plans: ["free"] },
  payment_zelle: { targetPlan: "starter", price: 29, plans: ["free"] },
  payment_paypal: { targetPlan: "starter", price: 29, plans: ["free"] },
  payment_card: { targetPlan: "pro", price: 49, plans: ["free", "starter"] },
  deposit: { targetPlan: "pro", price: 49, plans: ["free", "starter"] },
  recurring: { targetPlan: "pro", price: 49, plans: ["free", "starter"] },
  invoice: { targetPlan: "pro", price: 49, plans: ["free", "starter"] },
  waitlist: { targetPlan: "pro", price: 49, plans: ["free", "starter"] },
  route: { targetPlan: "pro", price: 49, plans: ["free", "starter"] },
  owner_reminders: { targetPlan: "starter", price: 29, plans: ["free"] },
} as const;

export type UpgradeLocation = keyof typeof UPGRADE_META;

export interface UpgradeEventPoint {
  writeDataPoint(point: { indexes?: string[]; blobs?: string[]; doubles?: number[] }): void;
}

export interface UpgradeEventRecord {
  event: (typeof UPGRADE_EVENT_KINDS)[number];
  location: UpgradeLocation;
  variant: (typeof UPGRADE_VARIANTS)[number];
  plan: "free" | "starter";
  targetPlan: "starter" | "pro";
  price: number;
  tenantId: string;
}

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseUpgradeEvent(value: unknown): UpgradeEventRecord | null {
  if (!isRecord(value)) return null;
  const event = String(value.event || "");
  if (event !== "impression" && event !== "click" && event !== "dismiss") return null;
  const location = String(value.location || "") as UpgradeLocation;
  const meta = UPGRADE_META[location];
  if (!meta) return null;
  const variant = String(value.variant || "");
  if (variant !== "a" && variant !== "b") return null;
  const plan = String(value.plan || "");
  if (plan !== "free" && plan !== "starter") return null;
  if ((meta.plans as readonly string[]).indexOf(plan) === -1) return null;
  const targetPlan = String(value.targetPlan || "");
  if (targetPlan !== meta.targetPlan) return null;
  const tenantId = String(value.tenantId || "").trim().toLowerCase();
  if (tenantId && !TENANT_RE.test(tenantId)) return null;
  return {
    event,
    location,
    variant,
    plan,
    targetPlan: meta.targetPlan,
    price: meta.price,
    tenantId,
  };
}

export function noteUpgradeEvent(dataset: UpgradeEventPoint | undefined, event: UpgradeEventRecord): boolean {
  if (!dataset || typeof dataset.writeDataPoint !== "function") return false;
  dataset.writeDataPoint({
    indexes: [event.location],
    blobs: [event.event, event.location, event.variant, event.plan, event.targetPlan, event.tenantId],
    doubles: [event.price],
  });
  return true;
}

export async function readUpgradeEventRequest(request: Request): Promise<UpgradeEventRecord | null> {
  if (request.method !== "POST") return null;
  const length = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(length) && length > 2048) return null;
  let text = "";
  try {
    text = await request.text();
  } catch {
    return null;
  }
  if (!text || text.length > 2048) return null;
  try {
    return parseUpgradeEvent(JSON.parse(text));
  } catch {
    return null;
  }
}
