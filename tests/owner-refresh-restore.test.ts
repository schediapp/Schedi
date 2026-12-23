import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const siteHtml = readFileSync(new URL("../site/index.html", import.meta.url), "utf8");
const root = new URL("..", import.meta.url).pathname;
const chrome = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((path) => existsSync(path));

function extractFunction(source: string, name: string): string {
  const start = source.indexOf("function " + name);
  if (start < 0) throw new Error("could not extract " + name);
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

function restoreHintScript(source: string): string {
  const marker = "schedi-owner-restoring";
  const styleEnd = source.indexOf("</style>", source.indexOf("schediOwnerRestoreCritical"));
  const start = source.indexOf("<script>", styleEnd);
  const end = source.indexOf("</script>", start);
  const script = source.slice(start + "<script>".length, end);
  if (!script.includes(marker)) throw new Error("restore hint script missing");
  return script;
}

function startServer() {
  const types: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".css": "text/css; charset=utf-8",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".woff2": "font/woff2",
  };
  const server = createServer((req, res) => {
    const path = new URL(req.url || "/", "http://127.0.0.1").pathname;
    const file = path === "/" || path === "/portal-preview" || path === "/login" ? "/index.html" : path;
    let full = join(root, file);
    if ((!existsSync(full) || !full.startsWith(root)) && file.startsWith("/assets/")) full = join(root, "site", file);
    if ((!existsSync(full) || !full.startsWith(root)) && file === "/signup-attribution.js") {
      full = join(root, "worker", "signup-attribution.js");
    }
    if (!full.startsWith(root) || !existsSync(full) || file.includes("..")) {
      res.writeHead(404);
      res.end("missing");
      return;
    }
    res.writeHead(200, { "content-type": types[extname(full)] || "application/octet-stream" });
    res.end(readFileSync(full));
  });
  return new Promise<{ port: number; close: () => Promise<void> }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        port,
        close: () => new Promise((done, reject) => server.close((error) => (error ? reject(error) : done()))),
      });
    });
  });
}

describe("owner refresh restore", () => {
  it("hides the login screen before first paint when an owner session hint exists", () => {
    expect(siteHtml).toBe(html);
    expect(html).toContain('id="schediOwnerRestore"');
    expect(html).toContain("html.schedi-owner-restoring #tenantLoginBox");
    expect(html.indexOf("schediOwnerRestoreCritical")).toBeLessThan(html.indexOf('src="/signup-attribution.js"'));
    expect(html).toContain("function schediOwnerSessionHint");
    expect(html).toContain("schediOwnerRestoreBegin()");
    expect(html).toContain("schediOwnerRestoreEnd()");
    expect(extractFunction(html, "schediClearAuthSession")).toContain("ownerDashClearTabState()");
    const logoutAt = html.indexOf("window.handleTenantLogout = function(opts)");
    expect(logoutAt).toBeGreaterThan(-1);
    expect(html.slice(logoutAt, html.indexOf("window.openTenantForgotModal = function", logoutAt))).toContain("schediOwnerRestoreEnd()");

    function runHint(pathname: string, search: string, stored: Record<string, string>) {
      const classes = new Set<string>();
      const bag = new Map(Object.entries(stored));
      const sandbox = {
        location: { pathname, search, hostname: "schedi.app" },
        URLSearchParams,
        localStorage: {
          getItem(key: string) { return bag.has(key) ? bag.get(key)! : null; },
        },
        sessionStorage: {
          getItem() { return null; },
        },
        document: {
          documentElement: {
            classList: {
              add(name: string) { classes.add(name); },
            },
          },
        },
      };
      runInNewContext(restoreHintScript(html), sandbox);
      return classes.has("schedi-owner-restoring");
    }

    expect(runHint("/login", "", {
      "schedi.authSession": "owner-session",
      "schedi.authMeta": JSON.stringify({ role: "owner", tenantId: "aura-exec", email: "alex@example.com" }),
    })).toBe(true);
    expect(runHint("/login", "", {})).toBe(false);
    expect(runHint("/login", "", {
      "schedi.authMeta": JSON.stringify({ role: "owner", tenantId: "aura-exec" }),
    })).toBe(false);
    expect(runHint("/signup", "", {
      "schedi.authSession": "owner-session",
      "schedi.authMeta": JSON.stringify({ role: "owner", tenantId: "aura-exec" }),
    })).toBe(false);
  });

  it("restores a saved dashboard tab and falls back from unknown names", () => {
    function restore(input: { hash?: string; search?: string; stored?: string }) {
      const session = new Map<string, string>();
      if (input.stored) session.set("schedi.ownerDashTab", input.stored);
      const sandbox = {
        window: {
          location: { hash: input.hash || "", search: input.search || "", href: "https://schedi.app/login" + (input.search || "") + (input.hash || "") },
          sessionStorage: {
            getItem(key: string) { return session.has(key) ? session.get(key)! : null; },
            setItem(key: string, value: string) { session.set(key, String(value)); },
            removeItem(key: string) { session.delete(key); },
          },
          history: {
            pushState() {},
            replaceState(_state: unknown, _title: string, url: string) {
              sandbox.window.location.href = "https://schedi.app" + url;
              const hashAt = url.indexOf("#");
              sandbox.window.location.hash = hashAt >= 0 ? url.slice(hashAt) : "";
              sandbox.window.location.search = url.includes("?") ? url.slice(url.indexOf("?"), hashAt >= 0 ? hashAt : url.length) : "";
            },
          },
        },
        URL,
        URLSearchParams,
      };
      const script = [
        "var SCHEDI_OWNER_DASH_TAB_KEY = 'schedi.ownerDashTab';",
        "var SCHEDI_DASH_PAGES = { today: 1, appointments: 1, services: 1, hours: 1, profile: 1, payments: 1, emails: 1, reports: 1, clients: 1, waitlist: 1, account: 1, billing: 1 };",
        extractFunction(html, "ownerDashAllowedPage"),
        extractFunction(html, "ownerDashQueryPage"),
        extractFunction(html, "ownerDashHashRaw"),
        extractFunction(html, "ownerDashHashPage"),
        extractFunction(html, "ownerDashStoredPage"),
        extractFunction(html, "ownerDashRestorePage"),
        extractFunction(html, "ownerDashCanPersist"),
        "var platformState = { isTenantOwnerLoggedIn: true };",
        extractFunction(html, "ownerDashPersistPage"),
        extractFunction(html, "ownerDashClearTabState"),
        "({ restore: ownerDashRestorePage, persist: ownerDashPersistPage, clear: ownerDashClearTabState, session: window.sessionStorage, location: window.location });",
      ].join("\n");
      return runInNewContext(script, sandbox) as {
        restore: () => string;
        persist: (page: string, mode: string) => void;
        clear: () => void;
        session: { getItem: (key: string) => string | null };
        location: { hash: string };
      };
    }

    expect(restore({ hash: "#profile" }).restore()).toBe("profile");
    expect(restore({ search: "?dash=hours" }).restore()).toBe("hours");
    expect(restore({ stored: "payments" }).restore()).toBe("payments");
    expect(restore({ hash: "#not-a-tab", stored: "billing" }).restore()).toBe("today");
    expect(restore({ search: "?dash=nope" }).restore()).toBe("today");
    expect(restore({}).restore()).toBe("today");

    const saved = restore({});
    saved.persist("clients", "replace");
    expect(saved.session.getItem("schedi.ownerDashTab")).toBe("clients");
    expect(saved.location.hash).toBe("#clients");
    saved.clear();
    expect(saved.session.getItem("schedi.ownerDashTab")).toBeNull();
    expect(saved.location.hash).toBe("");
  });
});

describe.skipIf(!chrome)("owner refresh restore in Chrome", () => {
  async function withPortal(
    viewport: { width: number; height: number; isMobile?: boolean },
    run: (page: import("puppeteer-core").Page, origin: string) => Promise<void>,
  ) {
    const server = await startServer();
    const puppeteer = await import("puppeteer-core");
    const browser = await puppeteer.default.launch({
      executablePath: chrome,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
    try {
      const page = await browser.newPage();
      await page.setViewport({
        width: viewport.width,
        height: viewport.height,
        isMobile: !!viewport.isMobile,
        hasTouch: !!viewport.isMobile,
        deviceScaleFactor: viewport.isMobile ? 2 : 1,
      });
      await page.setRequestInterception(true);
      page.on("request", (request) => {
        const url = request.url();
        const cors = {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "*",
          "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        };
        if (url.includes("schedi.app") && request.method() === "OPTIONS") {
          request.respond({ status: 204, headers: cors, body: "" }).catch(() => {});
          return;
        }
        if (url.includes("/api/profile")) {
          const delay = (page as unknown as { __profileDelay?: number }).__profileDelay || 0;
          const status = (page as unknown as { __profileStatus?: number }).__profileStatus || 200;
          setTimeout(() => {
            if (status === 401) {
              request.respond({
                status: 401,
                headers: { ...cors, "content-type": "application/json" },
                body: JSON.stringify({ error: "session_required" }),
              }).catch(() => {});
              return;
            }
            request.respond({
              status: 200,
              headers: { ...cors, "content-type": "application/json" },
              body: JSON.stringify({
                ok: true,
                tenants: [{ id: "aura-exec", name: "Aura Executive Consulting", slug: "aura-exec" }],
              }),
            }).catch(() => {});
          }, delay);
          return;
        }
        if (url.includes("schedi.app")) {
          request.respond({
            status: 200,
            headers: { ...cors, "content-type": "application/json" },
            body: JSON.stringify({ ok: true, tenants: [] }),
          }).catch(() => {});
          return;
        }
        request.continue().catch(() => {});
      });
      await run(page, `http://127.0.0.1:${server.port}`);
    } finally {
      await browser.close();
      await server.close();
    }
  }

  async function seedOwner(page: import("puppeteer-core").Page) {
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("schedi.authSession", "owner-session");
      localStorage.setItem("schedi.authMeta", JSON.stringify({ role: "owner", tenantId: "aura-exec", email: "alex@example.com" }));
      (window as unknown as { __schediFlash: { login: boolean; restore: boolean } }).__schediFlash = { login: false, restore: false };
      const tick = () => {
        const flash = (window as unknown as { __schediFlash: { login: boolean; restore: boolean } }).__schediFlash;
        if (document.documentElement.classList.contains("schedi-owner-restoring")) flash.restore = true;
        const login = document.getElementById("tenantLoginBox");
        if (!login) return;
        const style = window.getComputedStyle(login);
        const shown = style.display !== "none" && style.visibility !== "hidden" && login.getClientRects().length > 0;
        if (shown) flash.login = true;
      };
      const start = () => {
        new MutationObserver(tick).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
        tick();
      };
      if (document.documentElement) start();
      else document.addEventListener("DOMContentLoaded", start);
      window.setInterval(tick, 16);
    });
  }

  it("does not flash login on desktop or mobile refresh, and keeps the active tab", async () => {
    for (const viewport of [
      { width: 1280, height: 800, isMobile: false },
      { width: 390, height: 844, isMobile: true },
    ]) {
      await withPortal(viewport, async (page, origin) => {
        (page as unknown as { __profileDelay: number }).__profileDelay = 700;
        await seedOwner(page);
        await page.goto(origin + "/login", { waitUntil: "domcontentloaded", timeout: 45000 });
        await page.waitForFunction(() => {
          const dash = document.getElementById("tenantDashboard");
          const restoring = document.documentElement.classList.contains("schedi-owner-restoring");
          return !!dash && !dash.classList.contains("hidden") && !restoring;
        }, { timeout: 20000 });
        const first = await page.evaluate(() => (window as unknown as { __schediFlash: { login: boolean; restore: boolean } }).__schediFlash);
        expect(first.login, `login flashed at ${viewport.width}px`).toBe(false);
        expect(first.restore, `restore state missing at ${viewport.width}px`).toBe(true);

        if (viewport.isMobile) {
          await page.click("#schediDashMoreBtn");
          await page.waitForFunction(() => {
            const sheet = document.getElementById("schediDashMoreSheet");
            const btn = sheet?.querySelector('[data-dash-go="profile"]') as HTMLElement | null;
            return !!sheet && sheet.hidden === false && !!btn && btn.getClientRects().length > 0;
          }, { timeout: 10000 });
          await page.$eval('#schediDashMoreSheet [data-dash-go="profile"]', (btn) => (btn as HTMLElement).click());
        } else {
          await page.click('#schediDashSidebar [data-dash-go="profile"]');
        }
        await page.waitForFunction(() => document.getElementById("tenantPortalSection")?.getAttribute("data-dash") === "profile", { timeout: 10000 });
        expect(await page.evaluate(() => location.hash)).toBe("#profile");

        await page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
        await page.waitForFunction(() => {
          const dash = document.getElementById("tenantDashboard");
          const restoring = document.documentElement.classList.contains("schedi-owner-restoring");
          return !!dash && !dash.classList.contains("hidden") && !restoring
            && document.getElementById("tenantPortalSection")?.getAttribute("data-dash") === "profile";
        }, { timeout: 20000 });
        const after = await page.evaluate(() => ({
          flash: (window as unknown as { __schediFlash: { login: boolean; restore: boolean } }).__schediFlash,
          hash: location.hash,
          dash: document.getElementById("tenantPortalSection")?.getAttribute("data-dash") || "",
          loginHidden: document.getElementById("tenantLoginBox")?.classList.contains("hidden") === true,
        }));
        expect(after.flash.login, `login flashed after refresh at ${viewport.width}px`).toBe(false);
        expect(after.hash).toBe("#profile");
        expect(after.dash).toBe("profile");
        expect(after.loginHidden).toBe(true);
      });
    }
  }, 120000);

  it("shows login immediately when signed out, and falls back after a rejected session", async () => {
    await withPortal({ width: 1280, height: 800 }, async (page, origin) => {
      await page.goto(origin + "/login", { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForFunction(() => {
        const login = document.getElementById("tenantLoginBox");
        return !!login && !login.classList.contains("hidden") && login.getClientRects().length > 0;
      }, { timeout: 20000 });
      const signedOut = await page.evaluate(() => ({
        restoring: document.documentElement.classList.contains("schedi-owner-restoring"),
        overlay: window.getComputedStyle(document.getElementById("schediOwnerRestore") as HTMLElement).display,
      }));
      expect(signedOut.restoring).toBe(false);
      expect(signedOut.overlay).toBe("none");

      (page as unknown as { __profileStatus: number }).__profileStatus = 401;
      await seedOwner(page);
      await page.goto(origin + "/login?restore=1#profile", { waitUntil: "domcontentloaded", timeout: 45000 });
      await page.waitForFunction(() => {
        const login = document.getElementById("tenantLoginBox");
        return !!login && !login.classList.contains("hidden") && !document.documentElement.classList.contains("schedi-owner-restoring");
      }, { timeout: 20000 });
      const rejected = await page.evaluate(() => ({
        session: localStorage.getItem("schedi.authSession"),
        meta: localStorage.getItem("schedi.authMeta"),
        tab: sessionStorage.getItem("schedi.ownerDashTab"),
        hash: location.hash,
        dashHidden: document.getElementById("tenantDashboard")?.classList.contains("hidden") === true,
      }));
      expect(rejected.session).toBeNull();
      expect(rejected.meta).toBeNull();
      expect(rejected.tab).toBeNull();
      expect(rejected.hash).toBe("");
      expect(rejected.dashHidden).toBe(true);
    });
  }, 90000);
});
