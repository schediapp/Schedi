import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sanitizeProfile } from "../workers/schedi-email-worker/src/profile-store.js";
import {
  applyDepositToNewBooking,
  chooseCheckoutPurpose,
  depositCoverage,
  quoteDepositAmount,
  readDepositScope,
  sanitizeDepositRecord,
} from "../workers/schedi-email-worker/src/deposit-scope.js";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const bookingHtml = readFileSync(new URL("../site/booking.html", import.meta.url), "utf8");
const workerIndex = readFileSync(new URL("../workers/schedi-email-worker/src/index.js", import.meta.url), "utf8");
const workerBookings = readFileSync(new URL("../workers/schedi-email-worker/src/private-bookings.js", import.meta.url), "utf8");

function extractFunction(source: string, name: string): string {
  const start = source.indexOf("function " + name);
  if (start < 0) throw new Error("missing " + name);
  const brace = source.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error("could not extract " + name);
}

const services = [
  { id: 1, name: "Wedding photography", price: 500 },
  { id: 2, name: "Portrait", price: 150 },
  { id: 3, name: "Real estate photoshoot", price: 200 },
];

function proTenant(deposit: Record<string, unknown> = {}) {
  return {
    plan: "pro",
    paymentGateways: { card: true, cashapp: true, later: true },
    services,
    deposit: { enabled: true, type: "percent", percent: 20, ...deposit },
  };
}

describe("deposit scope on the server", () => {
  it("keeps every service when scope is missing", () => {
    const tenant = proTenant();
    expect(readDepositScope(tenant)).toEqual({ scope: "all", serviceIds: [] });
    const quote = quoteDepositAmount(tenant, 150, { serviceName: "Portrait" });
    expect(quote.required).toBe(true);
    expect(quote.deposit).toBe(30);
    expect(quote.balance).toBe(120);
    expect(quote.outOfScope).toBeUndefined();
  });

  it("requires a deposit only for the checked service ids", () => {
    const tenant = proTenant({ scope: "selected", serviceIds: [1, "3"] });
    const wedding = quoteDepositAmount(tenant, 500, { serviceName: "Wedding photography", serviceId: 1 });
    const portrait = quoteDepositAmount(tenant, 150, { serviceName: "Portrait", serviceId: 2 });
    expect(wedding.required).toBe(true);
    expect(wedding.deposit).toBe(100);
    expect(portrait.required).toBe(false);
    expect(portrait.deposit).toBe(0);
    expect(portrait.outOfScope).toBe(true);
    expect(depositCoverage(tenant, { serviceId: 3, serviceName: "Real estate photoshoot" }).covered).toBe(true);
  });

  it("uses a service name when the catalog entry has no id", () => {
    const tenant = proTenant({
      scope: "selected",
      serviceIds: ["Wedding photography"],
      services: undefined,
    });
    tenant.services = [{ name: "Wedding photography", price: 500 }, { name: "Portrait", price: 150 }];
    expect(quoteDepositAmount(tenant, 500, { serviceName: "Wedding photography" }).required).toBe(true);
    expect(quoteDepositAmount(tenant, 150, { serviceName: "Portrait" }).outOfScope).toBe(true);
  });

  it("still matches a service after it is renamed", () => {
    const tenant = proTenant({ scope: "selected", serviceIds: ["1"] });
    tenant.services = [{ id: 1, name: "Wedding day coverage", price: 800 }, ...services.slice(1)];
    const quote = quoteDepositAmount(tenant, 800, { serviceId: 1, serviceName: "Wedding day coverage" });
    expect(quote.required).toBe(true);
    expect(quote.deposit).toBe(160);
  });

  it("does not crash when a selected service was removed or none are checked", () => {
    const removed = proTenant({ scope: "selected", serviceIds: ["99"] });
    expect(quoteDepositAmount(removed, 150, { serviceName: "Portrait", serviceId: 2 }).required).toBe(false);
    const booking = { serviceName: "Portrait", serviceId: 2, paymentMethod: "card", amount: 150, depositAmount: 40, paymentStatus: "AWAITING DEPOSIT" };
    expect(applyDepositToNewBooking(removed, booking)).toBe("");
    expect(booking.depositAmount).toBeUndefined();
    expect(booking.paymentStatus).toBe("AWAITING CARD CHECKOUT");

    const empty = proTenant({ scope: "selected", serviceIds: [] });
    expect(quoteDepositAmount(empty, 500, { serviceName: "Wedding photography", serviceId: 1 }).outOfScope).toBe(true);
    expect(() => quoteDepositAmount(empty, null, { serviceName: "Missing" })).not.toThrow();
  });

  it("bases a mixed cart deposit on the covered services only", () => {
    const tenant = proTenant({ scope: "selected", serviceIds: ["1"] });
    const quote = quoteDepositAmount(tenant, 650, {
      items: [
        { serviceId: 1, name: "Wedding photography", qty: 1, price: 500 },
        { serviceId: 2, name: "Portrait", qty: 1, price: 150 },
      ],
    });
    expect(quote.required).toBe(true);
    expect(quote.deposit).toBe(100);
    expect(quote.balance).toBe(550);
  });

  it("stays off for Free and Starter even when a scope is saved", () => {
    for (const plan of ["free", "starter"]) {
      const tenant = proTenant({ scope: "selected", serviceIds: ["1"] });
      tenant.plan = plan;
      const quote = quoteDepositAmount(tenant, 500, { serviceId: 1, serviceName: "Wedding photography" });
      expect(quote.required).toBe(false);
      expect(quote.deposit).toBe(0);
    }
    const complimentary = proTenant();
    complimentary.plan = "free";
    (complimentary as { complimentaryPro?: boolean }).complimentaryPro = true;
    expect(quoteDepositAmount(complimentary, 100, { serviceName: "Portrait" }).required).toBe(true);
  });

  it("writes the server deposit onto a covered card booking and strips the others", () => {
    const tenant = proTenant({ scope: "selected", serviceIds: ["1"], type: "fixed", amount: 75, percent: 0 });
    const covered = {
      serviceName: "Wedding photography",
      serviceId: 1,
      paymentMethod: "card",
      amount: 500,
      paymentStatus: "AWAITING CARD CHECKOUT",
      depositPaid: true,
    };
    expect(applyDepositToNewBooking(tenant, covered)).toBe("");
    expect(covered.depositAmount).toBe(75);
    expect(covered.depositPaid).toBe(false);
    expect(covered.balanceDue).toBe(425);
    expect(covered.paymentStatus).toBe("AWAITING DEPOSIT");

    const open = {
      serviceName: "Portrait",
      serviceId: 2,
      paymentMethod: "card",
      amount: 150,
      depositAmount: 75,
      depositPaid: false,
      paymentStatus: "AWAITING DEPOSIT",
      paymentOptionLabel: "Card deposit",
    };
    expect(applyDepositToNewBooking(tenant, open)).toBe("");
    expect(open.depositAmount).toBeUndefined();
    expect(open.paymentStatus).toBe("AWAITING CARD CHECKOUT");
    expect(open.paymentOptionLabel).toBe("Card");

    const later = { serviceName: "Wedding photography", serviceId: 1, paymentMethod: "later", amount: 500, depositAmount: 75 };
    expect(applyDepositToNewBooking(tenant, later)).toBe("");
    expect(later.depositAmount).toBeUndefined();
  });

  it("refuses a card deposit that is under fifty cents", () => {
    const tenant = proTenant({ percent: 1 });
    const booking = { serviceName: "Portrait", serviceId: 2, paymentMethod: "card", amount: 40, paymentStatus: "AWAITING CARD CHECKOUT" };
    expect(applyDepositToNewBooking(tenant, booking)).toBe("deposit_too_small");
  });

  it("charges a deposit checkout only for covered services", () => {
    const tenant = proTenant({ scope: "selected", serviceIds: ["1"] });
    const priceFor = (booking: { amount?: number }) => booking.amount ?? null;
    const wedding = { id: "BK-WEDDING1", serviceId: 1, serviceName: "Wedding photography", amount: 500, paymentMethod: "card", paymentStatus: "AWAITING DEPOSIT" };
    const portrait = { id: "BK-PORTRAIT", serviceId: 2, serviceName: "Portrait", amount: 150, paymentMethod: "card", paymentStatus: "AWAITING CARD CHECKOUT" };
    expect(chooseCheckoutPurpose(tenant, [wedding], priceFor).purpose).toBe("deposit");
    expect(chooseCheckoutPurpose(tenant, [portrait], priceFor).purpose).toBe("card");
    expect(chooseCheckoutPurpose(tenant, [wedding, portrait], priceFor).error).toBe("mixed_deposit_scope");
    expect(chooseCheckoutPurpose(proTenant(), [portrait], priceFor).purpose).toBe("deposit");
    const tiny = proTenant({ percent: 1 });
    expect(chooseCheckoutPurpose(tiny, [{ ...portrait, amount: 20 }], priceFor).error).toBe("deposit_too_small");
  });

  it("stores scope and service ids on the business profile", () => {
    const clean = sanitizeDepositRecord({
      enabled: true,
      type: "percent",
      percent: 20,
      scope: "nope",
      depositServiceIds: [" 1 ", 1, "2", ""],
    });
    expect(clean.scope).toBe("all");
    expect(clean.serviceIds).toEqual(["1", "2"]);
    expect(clean.depositServiceIds).toBeUndefined();
    const saved = sanitizeProfile({
      name: "Harbor",
      deposit: { enabled: true, scope: "selected", serviceIds: ["1", "1", "3"] },
    }, "harbor");
    expect(saved.deposit).toMatchObject({ enabled: true, scope: "selected", serviceIds: ["1", "3"] });
  });

  it("enforces the same check when a booking is created and when Stripe checkout runs", () => {
    const create = workerBookings.slice(workerBookings.indexOf("if (action === 'create')"), workerBookings.indexOf("if (action === 'send_card_link')"));
    expect(create).toContain("applyDepositToNewBooking(tenant, booking)");
    expect(create.indexOf("applyDepositToNewBooking")).toBeLessThan(create.indexOf("if (staff.ok)"));
    const checkout = workerIndex.slice(workerIndex.indexOf("async function handleBookingCheckout"), workerIndex.indexOf("const CONNECT_PUBLIC_CHECKOUT"));
    expect(checkout).toContain("if (quotedFull) purpose = 'card'");
    expect(checkout).toContain("chooseCheckoutPurpose(tenant, selected");
    expect(checkout).toContain("quoteDepositForPrice(tenant, price, booking)");
  });
});

describe("deposit scope in the owner portal and booking page", () => {
  it("offers All services and Selected services on the payment form", () => {
    const pay = indexHtml.slice(indexHtml.indexOf('id="tenantDepositBox"'), indexHtml.indexOf('id="tenantCancelFeeBox"'));
    expect(pay).toContain('id="tenantDepositScopeAll"');
    expect(pay).toContain("All services");
    expect(pay).toContain('id="tenantDepositScopeSelected"');
    expect(pay).toContain("Selected services");
    expect(pay).toContain('id="tenantDepositServiceList"');
    expect(indexHtml).toContain("No services are checked, so clients can book without a deposit. Check at least one service to require a deposit.");
    expect(indexHtml).toContain("depSettings.scope = scopePick.scope");
    expect(indexHtml).toContain("depSettings.serviceIds = scopePick.serviceIds");
    expect(extractFunction(indexHtml, "renderDepositServiceList")).toContain("data-deposit-service-id");
    expect(pay).not.toContain("onclick=");
  });

  it("quotes a deposit for every service until the owner picks a subset", () => {
    const fn = new Function(`
      ${extractFunction(indexHtml, "roundMoney")}
      ${extractFunction(indexHtml, "hasPricedAmount")}
      ${extractFunction(indexHtml, "servicePriceValue")}
      ${extractFunction(indexHtml, "isComplimentaryPro")}
      ${extractFunction(indexHtml, "normalizePlan")}
      ${extractFunction(indexHtml, "depositMethodMapFor")}
      ${extractFunction(indexHtml, "readDepositServiceIds")}
      ${extractFunction(indexHtml, "readDepositSettings")}
      ${extractFunction(indexHtml, "ensureDepositSettings")}
      ${extractFunction(indexHtml, "depositRequiredForTenant")}
      ${extractFunction(indexHtml, "depositServiceKey")}
      ${extractFunction(indexHtml, "serviceMatchesDepositSelection")}
      ${extractFunction(indexHtml, "bookingDepositCoverage")}
      ${extractFunction(indexHtml, "quoteDepositForPrice")}
      return quoteDepositForPrice;
    `)() as (tenant: unknown, price: number | null, booking?: unknown) => { required: boolean; deposit: number; outOfScope?: boolean };
    const all = proTenant();
    expect(fn(all, 150, { serviceName: "Portrait", serviceId: 2 }).required).toBe(true);
    const selected = proTenant({ scope: "selected", serviceIds: ["1"] });
    expect(fn(selected, 500, { serviceName: "Wedding photography", serviceId: 1 })).toMatchObject({ required: true, deposit: 100 });
    expect(fn(selected, 150, { serviceName: "Portrait", serviceId: 2 })).toMatchObject({ required: false, deposit: 0, outOfScope: true });
    const starter = proTenant({ scope: "all" });
    starter.plan = "starter";
    expect(fn(starter, 500, { serviceId: 1 }).required).toBe(false);
  });

  it("hides the deposit on the public page unless the chosen service is covered", () => {
    for (const html of [indexHtml, bookingHtml]) {
      expect(html).toContain("function serviceCoveredByDepositPublic(svc)");
      expect(html).toContain("Deposit required");
      expect(html).toContain("!depositQuote.outOfScope");
    }
    const run = new Function(`
      var tenantData, svcCart, selectedSvc;
      ${extractFunction(bookingHtml, "roundMoneyPublic")}
      ${extractFunction(bookingHtml, "hasPricedAmountPublic")}
      ${extractFunction(bookingHtml, "servicePriceValuePublic")}
      ${extractFunction(bookingHtml, "bookingPlan")}
      ${extractFunction(bookingHtml, "depositServiceIdsPublic")}
      ${extractFunction(bookingHtml, "depositConfig")}
      ${extractFunction(bookingHtml, "serviceCoveredByDepositPublic")}
      ${extractFunction(bookingHtml, "findSvcById")}
      ${extractFunction(bookingHtml, "cartLines")}
      ${extractFunction(bookingHtml, "cartPrice")}
      ${extractFunction(bookingHtml, "cartDepositCoverage")}
      ${extractFunction(bookingHtml, "depositRequiredNow")}
      ${extractFunction(bookingHtml, "quoteDeposit")}
      return function (tenant, cart) {
        tenantData = tenant;
        svcCart = cart;
        selectedSvc = cartLines()[0] ? cartLines()[0].svc : null;
        return { quote: quoteDeposit(cartPrice()), wedding: serviceCoveredByDepositPublic(tenant.services[0]), portrait: serviceCoveredByDepositPublic(tenant.services[1]) };
      };
    `)() as (tenant: unknown, cart: { id: number; qty: number }[]) => {
      quote: { required: boolean; deposit: number; outOfScope?: boolean };
      wedding: boolean;
      portrait: boolean;
    };
    const selected = proTenant({ scope: "selected", serviceIds: ["1"] });
    const wedding = run(selected, [{ id: 1, qty: 1 }]);
    expect(wedding.wedding).toBe(true);
    expect(wedding.portrait).toBe(false);
    expect(wedding.quote.required).toBe(true);
    expect(wedding.quote.deposit).toBe(100);
    const portrait = run(selected, [{ id: 2, qty: 1 }]);
    expect(portrait.quote.required).toBe(false);
    expect(portrait.quote.outOfScope).toBe(true);
    expect(portrait.quote.deposit).toBe(0);
    const legacy = run(proTenant(), [{ id: 2, qty: 1 }]);
    expect(legacy.quote.required).toBe(true);
    expect(legacy.quote.deposit).toBe(30);
    const empty = run(proTenant({ scope: "selected", serviceIds: [] }), [{ id: 1, qty: 1 }]);
    expect(empty.quote.outOfScope).toBe(true);
  });
});
