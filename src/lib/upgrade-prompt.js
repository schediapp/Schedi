/* Schedi upgrade prompts.
   Change COPY.active from "a" to "b" to swap every prompt's wording.
   Prices match the existing Stripe plans: Starter $29/mo, Pro $49/mo.
   Do not add prices here. Checkout uses the prices already on the worker. */
(function (root) {
  "use strict";
  var FREE_WEEK_CAP = 5;
  var META = {
    service: { targetPlan: "starter", price: 29, plans: ["free"], presentation: "modal" },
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
    route: { targetPlan: "pro", price: 49, plans: ["free", "starter"], presentation: "modal" }
  };
  var COPY = {
    active: "a",
    variants: {
      a: {
        service: {
          title: "Free includes one service",
          body: "A second service is not saved on Free. Starter is $29 a month and lets you add more services. Nothing is charged until checkout finishes."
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
        }
      },
      b: {
        service: {
          title: "One service on the Free plan",
          body: "Starter ($29 a month) is the plan that adds another service. Checkout is on Stripe, and you are not charged until it finishes."
        },
        week_near: {
          title: "One booking left this week",
          body: "You have used 4 of the 5 bookings Free includes each week. Starter ($29 a month) has no weekly cap."
        },
        week_cap: {
          title: "Weekly booking cap reached",
          body: "Free stops at 5 bookings a week, and this week is at 5. Starter ($29 a month) lifts the cap."
        },
        week_block: {
          title: "Weekly cap stopped this booking",
          body: "Free allows 5 bookings a week. This booking was not saved. Starter ($29 a month) does not have that cap."
        },
        payment_cashapp: {
          title: "Cash App needs Starter",
          body: "On Free, clients pay at the appointment. Starter is $29 a month and includes Cash App, Venmo, Zelle, and PayPal."
        },
        payment_venmo: {
          title: "Venmo needs Starter",
          body: "On Free, clients pay at the appointment. Starter is $29 a month and includes Cash App, Venmo, Zelle, and PayPal."
        },
        payment_zelle: {
          title: "Zelle needs Starter",
          body: "On Free, clients pay at the appointment. Starter is $29 a month and includes Cash App, Venmo, Zelle, and PayPal."
        },
        payment_paypal: {
          title: "PayPal needs Starter",
          body: "On Free, clients pay at the appointment. Starter is $29 a month and includes Cash App, Venmo, Zelle, and PayPal."
        },
        payment_card: {
          title: "Cards unlock on Pro",
          body: "Pro ($49 a month) adds card checkout. Other ways to pay stay available."
        },
        deposit: {
          title: "Deposits unlock on Pro",
          body: "The card deposit is a Pro feature ($49 a month). It stays off until you turn it on."
        },
        recurring: {
          title: "Series bookings unlock on Pro",
          body: "Weekly, biweekly, and monthly appointments are on Pro ($49 a month)."
        },
        invoice: {
          title: "Invoices unlock on Pro",
          body: "Sending an invoice with a payment link is on Pro ($49 a month). Nothing was sent."
        },
        waitlist: {
          title: "The waitlist unlocks on Pro",
          body: "The cancellation list is on Pro ($49 a month). Free and Starter booking pages do not show it."
        },
        route: {
          title: "Route suggestions unlock on Pro",
          body: "Pro ($49 a month) suggests appointment times that add less driving. The suggestions stay off until you turn them on."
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
    return "";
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
