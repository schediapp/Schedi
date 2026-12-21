import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MARKETING_PAGES, MOBILE_DEMO_HREF, MOBILE_PATH } from "../worker/content";
import { handleRequest, type SchediEnv } from "../worker/handler";
import { renderMarketingPage } from "../worker/render";

const ownerHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");

const FLAT_PRICE_COPY =
  "No commission or per-booking fees — just a flat monthly price. $0 per-booking commission. Start free, upgrade anytime ($29 Starter / $49 Pro).";

function ctx() {
  return { waitUntil() {} };
}

function envWithShell(): SchediEnv {
  return {
    FIREBASE_PROJECT_ID: "siteforge-97699",
    ASSETS: {
      async fetch(request: Request) {
        const path = new URL(request.url).pathname;
        if (path === "/index.html") {
          return new Response(ownerHtml, { headers: { "content-type": "text/html; charset=utf-8" } });
        }
        if (path === "/booking.html") {
          return new Response("<!DOCTYPE html><html><body>booking</body></html>", {
            headers: { "content-type": "text/html; charset=utf-8" },
          });
        }
        return new Response("missing", { status: 404, headers: { "content-type": "text/plain" } });
      },
    },
  };
}

describe("homepage and signup conversion copy", () => {
  it("puts the flat-price line next to the homepage hero CTA and at the top of signup", async () => {
    const homeResponse = await handleRequest(new Request("https://schedi.app/"), envWithShell(), ctx());
    expect(homeResponse.status).toBe(200);
    const home = await homeResponse.text();
    const hero = home.slice(home.indexOf('<section class="hero-sec">'), home.indexOf('<section class="sec mobile-strip"'));
    expect(hero).toContain('href="/signup">Create your booking page</a>');
    expect(hero).toContain('href="/pricing">See pricing</a>');
    expect(hero).toContain('class="hero-fee"');
    expect(hero).toContain(FLAT_PRICE_COPY);
    expect(hero.indexOf('class="hero-fee"')).toBeGreaterThan(hero.indexOf("See pricing"));
    expect(home).not.toContain("$99");
    expect(home).not.toMatch(/multi-staff/i);

    const signupResponse = await handleRequest(new Request("https://schedi.app/signup"), envWithShell(), ctx());
    expect(signupResponse.status).toBe(200);
    const signupHtml = await signupResponse.text();
    const signup = signupHtml.indexOf('id="signupSection"');
    const fee = signupHtml.indexOf(FLAT_PRICE_COPY, signup);
    const form = signupHtml.indexOf('id="publicSignupForm"', signup);
    const submit = signupHtml.indexOf('id="signupSubmitBtn"', signup);
    expect(signup).toBeGreaterThan(-1);
    expect(fee).toBeGreaterThan(signup);
    expect(fee).toBeLessThan(form);
    expect(fee).toBeLessThan(submit);
    expect(signupHtml).toContain('id="signupFeeNote"');
    expect(signupHtml.slice(signup, submit)).toContain("Free — $0");
    expect(signupHtml.slice(signup, submit)).toContain("Starter — $29/mo");
    expect(signupHtml.slice(signup, submit)).toContain("Pro — $49/mo");
    expect(signupHtml.slice(signup, submit)).not.toContain("$99");
    expect(signupHtml.slice(signup, submit)).not.toMatch(/multi-staff/i);
  });

  it("surfaces /mobile and the mobile demo from the homepage without changing the hero sample", () => {
    const home = renderMarketingPage(MARKETING_PAGES.find((page) => page.path === "/")!);
    const nav = home.slice(home.indexOf('id="site-nav"'), home.indexOf("</nav>"));
    expect(nav).toContain(`href="${MOBILE_PATH}">Mobile</a>`);
    expect(home).toContain('id="mobile-callout-title"');
    expect(home).toContain("Mobile &amp; on-the-road pros");
    expect(home).toContain("Mobile detailers, house cleaners, mobile pet groomers, handymen, and notaries");
    expect(home).toContain(`href="${MOBILE_PATH}">See mobile scheduling</a>`);
    expect(home).toContain(`href="${MOBILE_DEMO_HREF}">Try the mobile demo</a>`);
    const hero = home.slice(home.indexOf('<section class="hero-sec">'), home.indexOf('<section class="sec mobile-strip"'));
    expect(hero).toContain("Fresh Cuts Studio");
    expect(hero).toContain("Online booking for service businesses");
    expect(hero).not.toContain(MOBILE_DEMO_HREF);
    expect(home.indexOf('<section class="hero-sec">')).toBeLessThan(home.indexOf('<section class="sec mobile-strip"'));
    expect(home.indexOf('<section class="sec mobile-strip"')).toBeLessThan(home.indexOf("Why Schedi"));
  });
});
