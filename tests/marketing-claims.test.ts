import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { POWERED_BY_HREF } from "../src/components/powered-by";
import { MARKETING_PAGES, PLAN_COMPARE_ROWS } from "../worker/content";
import { fillBookingDocument } from "../worker/booking-document";
import { planCardsHtml, renderMarketingPage } from "../worker/render";

const STARTER_CARD_BLURB =
  "No more 5-bookings-a-week cap. Unlimited services and bookings, approve each request, and get paid by Cash App, Venmo, Zelle, or PayPal.";
const FREE_CARD_BLURB = "Try Schedi with one service and get your link today.";
const PRO_CARD_BLURB = "Repeating visits, card checkout, invoices, and appointment deposits for one owner.";

const bookingHtml = readFileSync(new URL("../site/booking.html", import.meta.url), "utf8");
const ownerHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const hqHtml = readFileSync(new URL("../site/hq.html", import.meta.url), "utf8");
const portalPage = readFileSync(new URL("../src/app/portal/page.tsx", import.meta.url), "utf8");

const POWERED_HREF = "https://schedi.app/?utm_source=booking_page&amp;utm_medium=referral&amp;utm_campaign=powered_by";

describe("pricing has no per-booking fee", () => {
  it("puts the no-commission line under the plan cards and leaves prices and Pro-only copy", () => {
    const pricing = renderMarketingPage(MARKETING_PAGES.find((page) => page.path === "/pricing")!);
    const home = renderMarketingPage(MARKETING_PAGES.find((page) => page.path === "/")!);
    expect(pricing).toContain("No commission or per-booking fees. Just a flat monthly price. Stripe's standard card processing applies when you take card payments.");
    expect(pricing).toContain('class="amt">$0<');
    expect(pricing).toContain('class="amt">$29<');
    expect(pricing).toContain('class="amt">$49<');
    expect(pricing).toContain("Sending invoices with payment links is Pro only.");
    expect(pricing).toContain("the deposit stays off until you turn it on");
    expect(home).toContain(
      "No commission or per-booking fees. Flat monthly price. Stripe's standard processing applies to card payments.",
    );
    expect(home).toContain(
      "No commission or per-booking fees — just a flat monthly price. $0 per-booking commission. Start free, upgrade anytime ($29 Starter / $49 Pro). Stripe's standard card processing applies when you take card payments.",
    );
    const homeFee = home.indexOf('class="hero-fee"');
    const homePlans = home.indexOf('id="plans"');
    expect(homeFee).toBeGreaterThan(-1);
    expect(homeFee).toBeLessThan(homePlans);
    const signup = ownerHtml.indexOf('id="signupSection"');
    const signupFee = ownerHtml.indexOf(
      "No commission or per-booking fees — just a flat monthly price. $0 per-booking commission. Start free, upgrade anytime ($29 Starter / $49 Pro). Stripe's standard card processing applies when you take card payments.",
      signup,
    );
    const signupSubmit = ownerHtml.indexOf('id="signupSubmitBtn"', signup);
    expect(signupFee).toBeGreaterThan(signup);
    expect(signupFee).toBeLessThan(signupSubmit);
    const signupCard = ownerHtml.slice(signup, signupSubmit);
    expect(signupCard).toContain("Free — $0");
    expect(signupCard).toContain("Starter — $29/mo");
    expect(signupCard).toContain("Pro — $49/mo");
    expect(signupCard).not.toMatch(/Agency Management|multi-staff/i);
    expect(planCardsHtml()).not.toContain("fee-note");
    expect(planCardsHtml({ feeNote: true })).toContain("fee-note");
  });
});

describe("Starter plan card description", () => {
  it("uses the conversion-test copy on /pricing and keeps Free and Pro blurbs", () => {
    const pricing = renderMarketingPage(MARKETING_PAGES.find((page) => page.path === "/pricing")!);
    const cards = planCardsHtml({ feeNote: true });
    expect(cards).toContain(`<p class="blurb">${STARTER_CARD_BLURB}</p>`);
    expect(pricing).toContain(`<p class="blurb">${STARTER_CARD_BLURB}</p>`);
    expect(pricing).toContain(`<p class="blurb">${FREE_CARD_BLURB}</p>`);
    expect(pricing).toContain(`<p class="blurb">${PRO_CARD_BLURB}</p>`);
    expect(pricing).not.toContain("For growing businesses that take Cash App, Venmo, Zelle, or PayPal.");
    expect(pricing).toContain('class="amt">$29<');
    expect(pricing).toContain("Choose Starter");
    expect(pricing).toContain(".plan .btn-block{margin-top:auto}");
  });

  it("matches every Starter claim to the published plan-comparison rows", () => {
    const row = (label: string) => {
      const found = PLAN_COMPARE_ROWS.find((item) => item.label === label);
      expect(found, label).toBeDefined();
      return found!;
    };
    expect(row("Bookings per week").free).toBe("5");
    expect(row("Bookings per week").starter).toBe("Unlimited");
    expect(row("Services").starter).toBe("Unlimited");
    expect(row("Booking approval").starter).toBe("Accept / Deny");
    expect(row("Manual pay (Cash App, Venmo, Zelle, PayPal)").starter).toBe("Yes");
    expect(STARTER_CARD_BLURB).toContain("5-bookings-a-week cap");
    expect(STARTER_CARD_BLURB).toContain("Unlimited services and bookings");
    expect(STARTER_CARD_BLURB).toContain("approve each request");
    expect(STARTER_CARD_BLURB).toContain("Cash App, Venmo, Zelle, or PayPal");
  });
});

describe("powered by Schedi on public booking pages", () => {
  it("shows a followed link on every plan and keeps it out of the owner dashboard chrome", () => {
    expect(bookingHtml).toContain(`<a href="${POWERED_HREF}">Powered by Schedi</a>`);
    const footer = bookingHtml.slice(bookingHtml.indexOf('<footer class="pub-powered">'), bookingHtml.indexOf("</footer>") + "</footer>".length);
    expect(footer).not.toMatch(/nofollow|sponsored|ugc/i);
    expect(footer).not.toContain("target=");

    for (const plan of ["free", "starter", "pro"]) {
      const filled = fillBookingDocument(bookingHtml, {
        slug: "fresh-cuts",
        fields: { name: "Fresh Cuts Studio", plan, industry: "Barbershop" },
      });
      expect(filled, plan).toContain(POWERED_HREF);
      expect(filled, plan).toContain("Powered by Schedi");
    }
    const free = fillBookingDocument(bookingHtml, { slug: "fresh-cuts", fields: { name: "Fresh Cuts", plan: "free" } });
    const pro = fillBookingDocument(bookingHtml, { slug: "fresh-cuts", fields: { name: "Fresh Cuts", plan: "pro" } });
    expect(free).toContain(">Schedi</span>");
    expect(pro).not.toContain(">Schedi</span>");

    const ownerFn = ownerHtml.indexOf("function generateStandaloneHtmlForTenant");
    const hqFn = hqHtml.indexOf("function generateStandaloneHtmlForTenant");
    expect(ownerHtml.slice(0, ownerFn)).not.toContain('class="pub-powered"');
    expect(hqHtml.slice(0, hqFn)).not.toContain('class="pub-powered"');
    expect(ownerHtml.slice(ownerFn)).toContain('class="pub-powered"');
    expect(portalPage).not.toContain("Powered by Schedi");
    expect(portalPage).not.toContain("powered_by");
    expect(POWERED_BY_HREF).toBe("https://schedi.app/?utm_source=booking_page&utm_medium=referral&utm_campaign=powered_by");
  });
});
