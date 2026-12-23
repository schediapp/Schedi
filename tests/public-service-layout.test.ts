import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const bookingHtml = readFileSync(new URL("../site/booking.html", import.meta.url), "utf8");
const shellHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const hqHtml = readFileSync(new URL("../site/hq.html", import.meta.url), "utf8");

function extractFunction(source: string, name: string): string {
  const start = source.indexOf("function " + name);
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

const stackedLayout = new Function(
  `${extractFunction(bookingHtml, "publicServiceDescText")}
   ${extractFunction(bookingHtml, "servicesUseStackedLayout")}
   return servicesUseStackedLayout;`,
)() as (services: unknown) => boolean;

const shortDesc = "Cut, style, and finish.";
const mediumDesc = "A".repeat(90);
const longDesc = "A".repeat(120);
const pawBucketDesc =
  "One thorough scoop of your yard every week, on the same day each week. Waste is double-bagged and placed in your outdoor trash bin (haul-away available for +$5/visit). Tools are sanitized between every yard, and we send a photo of your closed gate when we're done so you know your dog is safe. Launch offer: your first weekly scoop is FREE.";

type CardHost = {
  className: string;
  innerHTML: string;
  layout: string;
  setAttribute: (name: string, value: string) => void;
};

function renderCards(services: Array<Record<string, unknown>>): CardHost {
  const container: CardHost = {
    className: "grid grid-cols-1 md:grid-cols-3 gap-3",
    innerHTML: "",
    layout: "",
    setAttribute(name, value) {
      if (name === "data-svc-layout") this.layout = value;
    },
  };
  const badge = { textContent: "" };
  const document = {
    getElementById(id: string) {
      if (id === "serviceListContainer") return container;
      if (id === "selectedSvcDurationBadge") return badge;
      return null;
    },
  };
  const run = new Function(
    "document",
    "tenantData",
    "svcCart",
    "selectedSvc",
    `${extractFunction(bookingHtml, "escHtml")}
     ${extractFunction(bookingHtml, "publicServiceDescText")}
     ${extractFunction(bookingHtml, "publicServiceBlurb")}
     ${extractFunction(bookingHtml, "servicesUseStackedLayout")}
     ${extractFunction(bookingHtml, "formatServiceDuration")}
     function formatServicePricePublic(svc) {
       if (!svc || svc.price == null || svc.price === "") return "";
       if (Number(svc.price) === 0) return "FREE";
       return "$" + String(svc.price);
     }
     function publicSvcIcon() { return '<span class="svc-icon" aria-hidden="true"></span>'; }
     function multiServiceEnabled() { return true; }
     function depositRequiredNow() { return false; }
     function serviceCoveredByDepositPublic() { return false; }
     function cartDurationMins() { return 45; }
     function formatMinsHuman(mins) { return mins + " mins"; }
     function renderCartSummary() {}
     function updatePayAmounts() {}
     ${extractFunction(bookingHtml, "renderSvc")}
     renderSvc();`,
  );
  run(document, { services }, [{ id: services[0]?.id ?? 1, qty: 1 }], services[0] ?? null);
  return container;
}

describe("public booking service layout", () => {
  it("keeps short or missing descriptions on the multi-column grid", () => {
    expect(stackedLayout(null)).toBe(false);
    expect(stackedLayout([])).toBe(false);
    expect(stackedLayout([{ name: "Cut" }, { name: "Trim", desc: "" }])).toBe(false);
    expect(stackedLayout([{ desc: shortDesc }, { desc: "Beard lineup and hot towel." }])).toBe(false);
    expect(stackedLayout([{ desc: "A".repeat(89) }, { desc: "A".repeat(119) }])).toBe(false);
    expect(stackedLayout([{ desc: mediumDesc }])).toBe(false);
  });

  it("switches to a stacked list when descriptions are long", () => {
    expect(stackedLayout([{ desc: longDesc }])).toBe(true);
    expect(stackedLayout([{ desc: pawBucketDesc }])).toBe(true);
    expect(stackedLayout([{ desc: mediumDesc }, { desc: mediumDesc }])).toBe(true);
    expect(stackedLayout([{ description: longDesc }])).toBe(true);
    expect(stackedLayout([{ desc: "  " + longDesc + "  " }])).toBe(true);
  });

  it("renders short-description cards in the existing desktop grid", () => {
    const container = renderCards([
      { id: 1, name: "Cut & style", duration: "45 mins", price: 65, desc: shortDesc },
      { id: 2, name: "Beard trim", duration: "20 mins", price: 28 },
    ]);
    expect(container.layout).toBe("grid");
    expect(container.className).toBe("grid grid-cols-1 md:grid-cols-3 gap-3");
    expect(container.innerHTML).toContain('class="svc-desc text-[11px]');
    expect(container.innerHTML).toContain("$65 &bull; 45 mins");
    expect(container.innerHTML).not.toContain("svc-card-stacked");
    expect(container.innerHTML).not.toContain("svc-desc-stacked");
  });

  it("renders long-description cards as full-width stacked rows", () => {
    const container = renderCards([
      { id: 1, name: "Weekly Scoop: 1 Dog", duration: "45 mins", price: 20, desc: pawBucketDesc, icon: "fa-paw" },
      { id: 2, name: "One-Time / Initial Yard Reset", price: 49, desc: "A one-time deep scoop for yards with weeks of buildup after winter, before guests, parties, move-outs, or before starting weekly service." },
    ]);
    expect(container.layout).toBe("stacked");
    expect(container.className).toBe("grid grid-cols-1 gap-3 svc-list-stacked");
    expect(container.className).not.toContain("md:grid-cols-3");
    expect(container.innerHTML).toContain("svc-card-stacked");
    expect(container.innerHTML).toContain("svc-card-head");
    expect(container.innerHTML).toContain('class="svc-name font-bold text-white"');
    expect(container.innerHTML).toContain('class="svc-duration">45 mins</div>');
    expect(container.innerHTML).toContain('class="svc-price">$20</div>');
    expect(container.innerHTML).toContain('class="svc-desc svc-desc-stacked"');
    expect(container.innerHTML).toContain(pawBucketDesc.replace(/'/g, "&#39;"));
    expect(container.innerHTML).toContain("+ Add");
    expect(container.innerHTML).not.toContain("$20 &bull; 45 mins");
    const firstCard = container.innerHTML.split("svc-card-stacked")[1] ?? "";
    expect(firstCard.indexOf("svc-name")).toBeGreaterThan(-1);
    expect(firstCard.indexOf("svc-price")).toBeGreaterThan(firstCard.indexOf("svc-name"));
    expect(firstCard.indexOf("svc-desc-stacked")).toBeGreaterThan(firstCard.indexOf("svc-price"));
  });

  it("keeps the layout helpers in the public shell and HQ preview", () => {
    for (const source of [bookingHtml, shellHtml, hqHtml]) {
      expect(extractFunction(source, "servicesUseStackedLayout")).toBe(extractFunction(bookingHtml, "servicesUseStackedLayout"));
      expect(extractFunction(source, "publicServiceDescText")).toBe(extractFunction(bookingHtml, "publicServiceDescText"));
      expect(source).toContain("svc-list-stacked");
      expect(source).toContain("data-svc-layout");
      expect(extractFunction(source, "renderSvc")).toContain("servicesUseStackedLayout(tenantData.services)");
    }
  });
});
