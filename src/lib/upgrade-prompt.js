/* Schedi upgrade prompts.
   Change COPY.active from "a" to "b" to swap every prompt's wording.
   Prices match the existing Stripe plans: Starter $29/mo, Pro $49/mo.
   Do not add prices here. Checkout uses the prices already on the worker. */
(function (root) {
  "use strict";
  var FREE_WEEK_CAP = 5;
  var META = {
    service: { targetPlan: "starter", price: 29, plans: ["free"], presentation: "modal" },
    free_overview: { targetPlan: "starter", price: 29, plans: ["free"], presentation: "banner" },
    week_near: { targetPlan: "starter", price: 29, plans: ["free"], presentation: "banner" },
    week_cap: { targetPlan: "starter", price: 29, plans: ["free"], presentation: "banner" },
    week_block: { targetPlan: "starter", price: 29, plans: ["free"], presentation: "modal" },
    payment_cashapp: { targetPlan: "starter", price: 29, plans: ["free"], presentation: "modal" },
    payment_venmo: { targetPlan: "starter", price: 29, plans: ["free"], presentation: "modal" },
    payment_zelle: { targetPlan: "starter", price: 29, plans: ["free"], presentation: "modal" },
    payment_paypal: { targetPlan: "starter", price: 29, plans: ["free"], presentation: "modal" },
    payment_card: { targetPlan: "pro", price: 49, plans: ["free", "starter"], presentation: "modal" },
    deposit: { targetPlan: "pro", price: 49, plans: ["free", "starter"], presentation: "modal" },
    recurring: { targetPlan: "pro", price: 49, plans: ["free", "starter"], presentation: "modal" },
    invoice: { targetPlan: "pro", price: 49, plans: ["free", "starter"], presentation: "modal" },
    waitlist: { targetPlan: "pro", price: 49, plans: ["free", "starter"], presentation: "modal" },
    route: { targetPlan: "pro", price: 49, plans: ["free", "starter"], presentation: "modal" },
    owner_reminders: { targetPlan: "starter", price: 29, plans: ["free"], presentation: "modal" }
  };
  var COPY = {
    active: "b",
    variants: {
      a: {
        service: {
          title: "Free includes one service",
          body: "A second service is not saved on Free. Starter is $29 a month and lets you add more services. Nothing is charged until checkout finishes."
        },
        free_overview: {
          title: "Starter removes Free limits",
          body: "Free includes one service, 5 bookings a week, and pay at the appointment. Starter is $29 a month. Nothing is charged until checkout finishes."
        },
        week_near: {
          title: "4 of 5 bookings this week",
          body: "Free includes 5 bookings a week. One more will fill this week. Starter is $29 a month and removes that cap."
        },
        week_cap: {
          title: "This week is full on Free",
          body: "Free includes 5 bookings a week, and this week already has 5. Starter is $29 a month and removes that cap."
        },
        week_block: {
          title: "That booking was not saved",
          body: "Free includes 5 bookings a week. This one would go past the cap, so it was not saved. Starter is $29 a month and removes the cap."
        },
        payment_cashapp: {
          title: "Cash App is on Starter",
          body: "Free only takes pay at the appointment. Starter is $29 a month and adds Cash App, Venmo, Zelle, and PayPal."
        },
        payment_venmo: {
          title: "Venmo is on Starter",
          body: "Free only takes pay at the appointment. Starter is $29 a month and adds Cash App, Venmo, Zelle, and PayPal."
        },
        payment_zelle: {
          title: "Zelle is on Starter",
          body: "Free only takes pay at the appointment. Starter is $29 a month and adds Cash App, Venmo, Zelle, and PayPal."
        },
        payment_paypal: {
          title: "PayPal is on Starter",
          body: "Free only takes pay at the appointment. Starter is $29 a month and adds Cash App, Venmo, Zelle, and PayPal."
        },
        payment_card: {
          title: "Card checkout is on Pro",
          body: "Card checkout is part of Pro at $49 a month. Clients can still pay the other ways you turn on. Nothing is charged until checkout finishes."
        },
        deposit: {
          title: "The card deposit is on Pro",
          body: "Pro is $49 a month. The deposit stays off until you turn it on, and it does not replace other payment methods."
        },
        recurring: {
          title: "Repeating appointments are on Pro",
          body: "Pro is $49 a month and lets clients book a weekly, biweekly, or monthly series."
        },
        invoice: {
          title: "Send invoice is on Pro",
          body: "Pro is $49 a month. You can email the client an invoice with a payment link. Nothing was sent."
        },
        waitlist: {
          title: "The cancellation list is on Pro",
          body: "Pro is $49 a month and adds the waitlist, so a client can ask for a time after a cancellation."
        },
        route: {
          title: "Drive-time suggestions are on Pro",
          body: "Pro is $49 a month. Route suggestions stay off until you turn them on. You can still open the day's route in Google Maps or Apple Maps."
        },
        owner_reminders: {
          title: "Upcoming appointment reminders are on Starter",
          body: "Starter is $29 a month and can email or notify you before each booked appointment. Nothing is charged until checkout finishes."
        }
      },
      b: {
        service: {
          title: "Let clients book every service",
          body: "Unlimited services so clients can book every service you offer. Starter is $29/mo with $0 per-booking commission. Cancel anytime. Nothing is charged until checkout finishes."
        },
        free_overview: {
          title: "Grow on a flat monthly plan",
          body: "Starter is $29/mo and Pro is $49/mo, with $0 booking fees. Let clients pay with Cash App, Venmo, Zelle, or PayPal. Pro adds deposits and route planning. Cancel anytime. Nothing is charged until checkout finishes."
        },
        week_near: {
          title: "Keep bookings coming in",
          body: "Keep bookings coming in with no weekly cap. Starter is $29/mo with $0 commission. Cancel anytime."
        },
        week_cap: {
          title: "Keep taking bookings this week",
          body: "Keep bookings coming in with no weekly cap. Starter is $29/mo with $0 commission. Cancel anytime."
        },
        week_block: {
          title: "That booking needs no weekly cap",
          body: "Keep bookings coming in with no weekly cap. This booking was not saved. Starter is $29/mo with $0 commission. Cancel anytime."
        },
        payment_cashapp: {
          title: "Let clients pay you with Cash App",
          body: "Let clients pay you directly via Cash App, Venmo, Zelle, or PayPal with $0 commission from Schedi. Starter is $29/mo. Nothing is charged until checkout finishes."
        },
        payment_venmo: {
          title: "Let clients pay you with Venmo",
          body: "Let clients pay you directly via Cash App, Venmo, Zelle, or PayPal with $0 commission from Schedi. Starter is $29/mo. Nothing is charged until checkout finishes."
        },
        payment_zelle: {
          title: "Let clients pay you with Zelle",
          body: "Let clients pay you directly via Cash App, Venmo, Zelle, or PayPal with $0 commission from Schedi. Starter is $29/mo. Nothing is charged until checkout finishes."
        },
        payment_paypal: {
          title: "Let clients pay you with PayPal",
          body: "Let clients pay you directly via Cash App, Venmo, Zelle, or PayPal with $0 commission from Schedi. Starter is $29/mo. Nothing is charged until checkout finishes."
        },
        payment_card: {
          title: "Take card payments at checkout",
          body: "Take card payments right at checkout with $0 Schedi commission. Pro is $49/mo. Cancel anytime. Nothing is charged until checkout finishes."
        },
        deposit: {
          title: "Cut no-shows with card deposits",
          body: "Cut no-shows with optional card deposits at booking. Pro is $49/mo. The deposit stays off until you turn it on."
        },
        recurring: {
          title: "Lock in repeat clients",
          body: "Lock in repeat clients with weekly, biweekly, or monthly series. Pro is $49/mo."
        },
        invoice: {
          title: "Get paid faster with invoices",
          body: "Get paid faster by emailing a payment-link invoice in one click. Pro is $49/mo. Nothing was sent."
        },
        waitlist: {
          title: "Fill last-minute cancellations",
          body: "Fill last-minute cancellations automatically with the waitlist. Pro is $49/mo."
        },
        route: {
          title: "Spend less time driving",
          body: "Spend less time driving — Pro ($49/mo) suggests lower-drive-time slots and reshuffles stops when a client reschedules. Stays off until you turn it on. Google/Apple Maps links stay free on all plans."
        },
        owner_reminders: {
          title: "Walk into every appointment ready",
          body: "Get email and phone reminders before each booked appointment. Starter is $29/mo with $0 commission. Cancel anytime. Nothing is charged until checkout finishes."
        }
      }
    }
  };

  function audience(facts) {
    if (!facts || facts.complimentaryPro === true || facts.billingExempt === true) return "";
    var plan = String(facts.plan || "").toLowerCase();
    if (plan === "pro") return "";
    if (plan === "starter") return "starter";
    return "free";
  }

  function activeVariant(configActive, query) {
    var asked = String(query || "").toLowerCase();
    if (asked === "a" || asked === "b") return asked;
    var set = String(configActive == null ? COPY.active : configActive).toLowerCase();
    if (set === "a" || set === "b") return set;
    return "a";
  }

  function planName(target) {
    return target === "pro" ? "Pro" : "Starter";
  }

  function prompt(input) {
    input = input || {};
    var location = String(input.location || "");
    var meta = META[location];
    if (!meta) return null;
    var who = audience(input.facts);
    if (!who || meta.plans.indexOf(who) === -1) return null;
    var variant = activeVariant(input.variant, "");
    var words = COPY.variants[variant] && COPY.variants[variant][location];
    if (!words || !words.title || !words.body) return null;
    var verb = variant === "b" ? "Continue to" : "Upgrade to";
    return {
      location: location,
      variant: variant,
      plan: who,
      targetPlan: meta.targetPlan,
      price: meta.price,
      presentation: meta.presentation,
      kicker: planName(meta.targetPlan) + " · $" + meta.price + "/mo",
      title: words.title,
      body: words.body,
      button: verb + " " + planName(meta.targetPlan) + " · $" + meta.price + "/mo",
      dismiss: "Not now"
    };
  }

  function weekBanner(facts, count) {
    if (audience(facts) !== "free") return "";
    var n = Number(count);
    if (!isFinite(n)) return "";
    if (n >= FREE_WEEK_CAP) return "week_cap";
    if (n === FREE_WEEK_CAP - 1) return "week_near";
    if (facts && (facts.demo === true || facts.hqManaged === true)) return "";
    if (n < 0) return "";
    return "free_overview";
  }

  function eventRecord(kind, model, tenantId) {
    if (!model || (kind !== "impression" && kind !== "click" && kind !== "dismiss")) return null;
    if (!META[model.location] || (model.variant !== "a" && model.variant !== "b")) return null;
    if (model.targetPlan !== META[model.location].targetPlan) return null;
    var id = String(tenantId || "").trim().toLowerCase();
    if (id && !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(id)) return null;
    return {
      event: kind,
      location: model.location,
      variant: model.variant,
      plan: model.plan,
      targetPlan: model.targetPlan,
      price: META[model.location].price,
      tenantId: id
    };
  }

  var api = {
    FREE_WEEK_CAP: FREE_WEEK_CAP,
    META: META,
    COPY: COPY,
    audience: audience,
    activeVariant: activeVariant,
    prompt: prompt,
    weekBanner: weekBanner,
    eventRecord: eventRecord
  };
  if (typeof module === "object" && module && module.exports) module.exports = api;
  if (root) root.SchediUpgrade = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
