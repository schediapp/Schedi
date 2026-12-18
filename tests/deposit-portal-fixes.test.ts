import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyDepositToNewBooking, quoteDepositAmount } from "../workers/schedi-email-worker/src/deposit-scope.js";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const bookingHtml = readFileSync(new URL("../site/booking.html", import.meta.url), "utf8");
const hqHtml = readFileSync(new URL("../site/hq.html", import.meta.url), "utf8");
const ownerShells = [
  ["index.html", indexHtml],
  ["site/hq.html", hqHtml],
] as const;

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

describe("fixed dollar deposits over $100", () => {
  const wedding = {
    plan: "pro",
    paymentGateways: { card: false, zelle: true, later: true },
    services: [{ id: 1, name: "Wedding photography", price: 500 }],
    deposit: { enabled: true, type: "fixed", amount: 150, methods: { card: false, zelle: true } },
  };

  it("keeps a $150 fixed deposit on the server and still caps percent at 100", () => {
    const quote = quoteDepositAmount(wedding, 500, { serviceId: 1, serviceName: "Wedding photography" });
    expect(quote.required).toBe(true);
    expect(quote.deposit).toBe(150);
    expect(quote.balance).toBe(350);
    const booking = {
      paymentMethod: "zelle",
      amount: 500,
      serviceId: 1,
      serviceName: "Wedding photography",
    };
    expect(applyDepositToNewBooking(wedding, booking)).toBe("");
    expect(booking).toMatchObject({ depositAmount: 150, balanceDue: 350, depositPaid: false });

    const percent = {
      ...wedding,
      deposit: { enabled: true, type: "percent", percent: 150, amount: 150 },
    };
    expect(quoteDepositAmount(percent, 500, { serviceId: 1, serviceName: "Wedding photography" }).deposit).toBe(500);
  });

  it("updates the owner amount field for fixed dollars and restores the percent cap", () => {
    for (const [name, source] of ownerShells) {
      const api = new Function(`
        ${extractFunction(source, "depositValueFieldState")}
        ${extractFunction(source, "depositValueRejection")}
        return { depositValueFieldState, depositValueRejection };
      `)() as {
        depositValueFieldState: (type: string, enabled?: boolean) => {
          label: string;
          min: string;
          max: string;
          step: string;
          placeholder: string;
        };
        depositValueRejection: (type: string, raw: number, enabled: boolean) => string;
      };
      const fixed = api.depositValueFieldState("fixed", true);
      expect(fixed.label, name).toBe("Amount ($)");
      expect(fixed.min, name).toBe("0.01");
      expect(fixed.step, name).toBe("0.01");
      expect(fixed.placeholder, name).toBe("150.00");
      expect(Number(fixed.max), name).toBeGreaterThanOrEqual(150);
      expect(fixed.max, name).not.toBe("100");
      expect(api.depositValueRejection("fixed", 150, true), name).toBe("");
      expect(api.depositValueRejection("fixed", 0.25, true), name).toContain("$0.50");
      expect(api.depositValueRejection("fixed", 100001, true), name).toContain("$100,000");

      const percent = api.depositValueFieldState("percent", true);
      expect(percent.label, name).toBe("Percent (%)");
      expect(percent.max, name).toBe("100");
      expect(percent.step, name).toBe("1");
      expect(api.depositValueRejection("percent", 150, true), name).toContain("1 to 100");
      expect(api.depositValueRejection("percent", 20, true), name).toBe("");
      expect(api.depositValueFieldState("fixed", false).min, name).toBe("0");

      const pay = source.slice(source.indexOf('id="tenantDepositBox"'), source.indexOf('id="tenantCancelFeeBox"'));
      expect(pay, name).toContain('id="tenantDepositValueLabel"');
      expect(pay, name).toContain("Percent (%)");
      expect(pay, name).toContain('onchange="syncDepositValueField()"');
      expect(source, name).toContain("if (typeof syncDepositValueField === 'function') syncDepositValueField();");
      expect(source, name).toContain('id="tenantPaymentsForm" novalidate');
      expect(source, name).toContain("payForm.reportValidity");
      expect(source, name).toContain("A fixed dollar amount can be more than $100.");
    }
  });
});

describe("public booking deposit notice", () => {
  function noticeFrom(source: string) {
    const methods = source.match(/var PUBLIC_DEPOSIT_METHODS = \[[^\]]+\];/);
    if (!methods) throw new Error("missing PUBLIC_DEPOSIT_METHODS");
    return new Function(`
      var tenantData = {};
      ${methods[0]}
      ${extractFunction(source, "publicDepositMethodMap")}
      ${extractFunction(source, "depositNoticeMethodNames")}
      ${extractFunction(source, "joinDepositMethods")}
      ${extractFunction(source, "depositNoticeFallback")}
      return function (tenant) {
        tenantData = tenant;
        return depositNoticeFallback();
      };
    `)() as (tenant: unknown) => { head: string; body: string };
  }

  it("mentions card only when card is a deposit method", () => {
    for (const source of [indexHtml, bookingHtml, hqHtml]) {
      const notice = noticeFrom(source);
      const zelleOnly = notice({
        paymentGateways: { card: false, zelle: true, cashapp: false, venmo: false, paypal: false },
        deposit: { methods: { card: false, zelle: true } },
      });
      expect(zelleOnly.head).toBe("Deposit required");
      expect(zelleOnly.body).toContain("Zelle");
      expect(zelleOnly.head.toLowerCase()).not.toContain("card");
      expect(zelleOnly.body.toLowerCase()).not.toContain("card");

      const cardOnly = notice({
        paymentGateways: { card: true, zelle: false },
        deposit: { methods: { card: true, zelle: false } },
      });
      expect(cardOnly.head).toBe("Card deposit, if you choose card");
      expect(cardOnly.body).toContain("Card is optional");

      const both = notice({
        paymentGateways: { card: true, zelle: true },
        deposit: { methods: { card: true, zelle: true } },
      });
      expect(both.head).toBe("Deposit required");
      expect(both.body).toContain("card");
      expect(both.body).toContain("Zelle");
      expect(both.body).toContain("Card is optional");

      const none = notice({
        paymentGateways: { card: false, zelle: false },
        deposit: { methods: { card: false, zelle: false } },
      });
      expect(none.head).toBe("Deposit required");
      expect(none.body.toLowerCase()).not.toContain("card");
      expect(none.body.toLowerCase()).not.toContain("zelle");
    }
    expect(bookingHtml).not.toContain(">Card deposit, if you choose card</div>");
    expect(bookingHtml).toContain(">Deposit required</div>");
    expect(hqHtml).not.toContain(">Card deposit, if you choose card</div>");
    expect(hqHtml).toContain(">Deposit required</div>");
  });
});

describe("service reorder menu anchoring", () => {
  function menuApi(source: string) {
    return new Function(`
      ${extractFunction(source, "anchorMoreMenu")}
      ${extractFunction(source, "offsetFixedMenu")}
      return { anchorMoreMenu, offsetFixedMenu };
    `)() as {
      anchorMoreMenu: (
        rect: { left: number; right: number; top: number; bottom: number },
        menu: { width?: number; height?: number; scrollHeight?: number },
        viewport: { width: number; height: number },
      ) => { left: number; top: number; width: number; maxHeight: number; openUp: boolean };
      offsetFixedMenu: (
        placed: { left: number; top: number; width: number; maxHeight: number; openUp: boolean },
        origin: { x: number; y: number },
      ) => { left: number; top: number };
    };
  }

  it("anchors the menu to the 3-dots button on desktop and mobile", () => {
    const api = menuApi(hqHtml);
    const menu = { width: 180, scrollHeight: 88 };
    const desktop = api.anchorMoreMenu(
      { left: 1000, right: 1040, top: 220, bottom: 260 },
      menu,
      { width: 1280, height: 800 },
    );
    expect(desktop.left + desktop.width).toBe(1040);
    expect(desktop.top).toBe(266);
    expect(desktop.openUp).toBe(false);
    expect(desktop.left).not.toBe(Math.round((1280 - 180) / 2));

    const mobile = api.anchorMoreMenu(
      { left: 16, right: 56, top: 180, bottom: 220 },
      menu,
      { width: 390, height: 800 },
    );
    expect(mobile.left).toBe(16);
    expect(mobile.left + mobile.width).toBeLessThanOrEqual(390 - 8);

    const nearBottom = api.anchorMoreMenu(
      { left: 200, right: 240, top: 700, bottom: 740 },
      menu,
      { width: 390, height: 800 },
    );
    expect(nearBottom.openUp).toBe(true);
    expect(nearBottom.top).toBeLessThan(700);
    expect(nearBottom.top).toBeGreaterThanOrEqual(72);
  });

  it("subtracts a transformed card origin so viewport coordinates stay on the button", () => {
    for (const [name, source] of ownerShells) {
      const api = menuApi(source);
      const placed = api.anchorMoreMenu(
      { left: 860, right: 900, top: 240, bottom: 280 },
      { width: 180, scrollHeight: 88 },
      { width: 1280, height: 800 },
    );
      const shifted = api.offsetFixedMenu(placed, { x: 420, y: 160 });
      expect(shifted.left, name).toBe(placed.left - 420);
      expect(shifted.top, name).toBe(placed.top - 160);
      expect(420 + shifted.left + placed.width, name).toBe(900);
      expect(extractFunction(source, "fixedMenuOrigin"), name).toContain("backdropFilter");
      expect(source, name).toContain("offsetFixedMenu(placed, fixedMenuOrigin(menu))");
    }
  });

  it("does not let the services card blur trap the fixed menu", () => {
    const blurFix = indexHtml.slice(
      indexHtml.indexOf("lands in the middle of the screen"),
      indexHtml.indexOf("#tenantPortalSection.schedi-newdash #tenantSectionWaitlist .wl-row"),
    );
    expect(blurFix).toContain("#tenantPortalSection.schedi-newdash #tenantSectionServices");
    expect(blurFix).toContain("backdrop-filter: none");
    expect(indexHtml).toContain("#tenantPortalSection:not(.schedi-newdash) #tenantSectionServices {\n    backdrop-filter: none;");
    expect(extractFunction(indexHtml, "fixedMenuOrigin")).toContain("backdropFilter");
    expect(indexHtml).toContain("offsetFixedMenu(placed, fixedMenuOrigin(menu))");
    expect(hqHtml).toContain("#tenantPortalSection:not(.schedi-newdash) #tenantSectionServices {\n    backdrop-filter: none;");
    const hqServices = extractFunction(hqHtml, "renderTenantServices");
    expect(hqServices).toContain('class="sd-more sd-svc-more"');
    expect(hqServices).toContain(">Move up</button>");
    expect(hqServices).toContain(">Move down</button>");
    expect(hqHtml).toContain("#tenantPortalSection #tenantServicesGrid .sd-svc-more { display: none !important; }");
    expect(hqHtml).toContain('id="bookingModeCard"');
    expect(hqHtml).toContain("tenant.bookingMode = modePick && modePick.value === 'owner' ? 'owner' : 'client'");
    expect(hqHtml).toContain("function ownerSetsTime(");
    expect(hqHtml).toContain('id="scheduleRequestModal"');
    expect(hqHtml).toContain("methods: depositMethodMapFor(tenant)");
  });
});
