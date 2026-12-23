// schedi-web request handler.
// Marketing routes are rendered here so crawlers see distinct HTML.
// App and tenant routes keep the SPA shell. Unknown marketing paths are real 404s.
// A slug Firestore confirms is missing is a real 404 too. A lookup error is not:
// that response stays 200 so a Firestore blip does not 404 live booking pages.

import { publicDuplicateRedirect } from "./canonical";
import {
  attributionSetCookieHeader,
  SIGNUP_ATTRIBUTION_SCRIPT_PATH,
  signupAttributionScript,
} from "./signup-attribution.js";
import { marketingPage, publicPaths } from "./content";
import { indexNowKey } from "./indexnow";
import {
  bookingMissingHtml,
  bookingPaused,
  bookingPausedHtml,
  bookingPayFromSearch,
  fillBookingDocument,
  isBookingDocument,
} from "./booking-document";
import { BOOKING_MASK_FIELDS } from "./booking-page-keep.js";
import {
  publicSlugOf,
  resolvePublicSegment,
} from "../workers/schedi-email-worker/src/public-slug.js";
import { decodeFirestoreFields, localBusinessJsonLd, localBusinessScript, tenantFromFirestore, type TenantSeo } from "./local-business";
import { noteBookingVisit, type PageVisitDataset, shouldCountBookingVisit, visitDay } from "./page-visits";
import { noteUpgradeEvent, readUpgradeEventRequest, type UpgradeEventPoint } from "../src/lib/upgrade-event";
import {
  agencySessionToken,
  HQ_PATHS,
  hqLoginDocument,
  requireAgency,
  stripPublicShell,
  type AgencyKv,
} from "./public-shell";
import {
  HERO_PATH,
  HERO_SVG,
  MOTION_SCRIPT_PATH,
  renderMarketingBoot,
  renderMarketingTheme,
  renderTipsSubscribeScript,
  REPORT_CHARTS_PATH,
  THEME_SCRIPT_PATH,
  TIPS_SUBSCRIBE_SCRIPT_PATH,
  renderDisallowAllRobots,
  renderLlms,
  renderMarketingPage,
  renderNotFound,
  renderRobots,
  renderSecurityTxt,
  renderSitemap,
} from "./render";
import { routeBusinessLogo, type LogoBucket } from "./logo-route";
import { injectWebAnalytics, WEB_ANALYTICS_CONNECT_ORIGIN, WEB_ANALYTICS_SCRIPT_ORIGIN } from "./web-analytics";
import {
  DEMO_MOBILE_CANONICAL,
  DEMO_MOBILE_DESCRIPTION,
  DEMO_MOBILE_LEDE,
  DEMO_MOBILE_TITLE,
  DEMO_SCRIPT_PATH,
  demoBookingBody,
  demoModeFromUrl,
  renderDemoBookingScript,
} from "./demo-booking";
import { motionSource } from "./generated/schedi-motion";
import { reportChartsSource } from "./generated/report-charts";

export interface AssetFetcher {
  fetch(input: Request): Promise<Response>;
}

export interface SchediEnv {
  ASSETS?: AssetFetcher;
  FIREBASE_PROJECT_ID?: string;
  /** Same AUTH_KV namespace as schedi-email-worker. Required to serve /hq. Visit counts do not use it. */
  AUTH_KV?: AgencyKv;
  /** Workers Analytics Engine dataset schedi_page_visits. One point per counted booking-page view. */
  PAGE_VISITS?: PageVisitDataset;
  /** Workers Analytics Engine dataset schedi_upgrade_events. One point per upgrade prompt impression, click, or dismissal. */
  UPGRADE_EVENTS?: UpgradeEventPoint;
  /** IndexNow key file. Never hardcoded. 32–128 hex characters. */
  INDEXNOW_KEY?: string;
  INDEXNOW_ENABLED?: string;
  INDEXNOW_HOST?: string;
  /** Optional Bing Webmaster meta token. Omitted from HTML when unset or invalid. */
  BING_SITE_VERIFICATION?: string;
  /** R2 bucket for business logos. Missing binding: uploads return logo_storage_unconfigured. */
  LOGO_BUCKET?: LogoBucket;
}

export interface SchediContext {
  waitUntil(promise: Promise<unknown>): void;
}

const SHELL_TITLE = "<title>Schedi</title>";

const RESERVED = new Set([
  "index.html",
  "agency",
  "admin",
  "hq",
  "signup",
  "terms",
  "privacy",
  "help",
  "auth",
  "reset",
  "billing",
  "api",
  "www",
  "schedi",
  "index",
  "assets",
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
  "manifest.json",
  "manifest.webmanifest",
  "firebase-messaging-sw.js",
  "sw.js",
  "hq-9h7p52",
  "portal",
  "for",
  "pricing",
  "login",
  "features",
  "compare",
  "faq",
  "portal-preview",
  "marketing-boot.js",
  "marketing-theme.js",
  "signup-attribution.js",
  "schedi-motion.js",
  "report-charts.js",
  "demo",
  "demo-booking.js",
  "mobile",
]);

const STATIC_TYPES: Record<string, string> = {
  "/favicon.ico": "image/x-icon",
  "/manifest.json": "application/json; charset=utf-8",
  "/manifest.webmanifest": "application/manifest+json; charset=utf-8",
  "/firebase-messaging-sw.js": "text/javascript; charset=utf-8",
  "/sw.js": "text/javascript; charset=utf-8",
};

const SPA_EXACT = new Set(["login", "signup", "reset", "auth", "agency", "hq", "hq-9h7p52", "portal-preview"]);

export function contentSecurityPolicy(html: boolean): string {
  if (!html) return "";
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self' https://schedi.app https://checkout.stripe.com",
    `script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.gstatic.com ${WEB_ANALYTICS_SCRIPT_ORIGIN}`,
    "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
    "font-src 'self' data: https://cdnjs.cloudflare.com",
    "img-src 'self' data: blob: https:",
    `connect-src 'self' https://schedi.app https://connect.schedi.app https://*.googleapis.com https://*.firebasestorage.app https://*.firebaseio.com wss://*.firebaseio.com ${WEB_ANALYTICS_CONNECT_ORIGIN}`,
    "frame-src 'self' https://js.stripe.com https://hooks.stripe.com https://checkout.stripe.com https://www.youtube-nocookie.com",
    "manifest-src 'self'",
  ].join("; ");
}

export function marketingContentSecurityPolicy(): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src 'self' ${WEB_ANALYTICS_SCRIPT_ORIGIN}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    `connect-src 'self' ${WEB_ANALYTICS_CONNECT_ORIGIN}`,
    "frame-src https://www.youtube-nocookie.com",
    "manifest-src 'self'",
  ].join("; ");
}

export const STRICT_TRANSPORT_SECURITY = "max-age=31536000; includeSubDomains";
export const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=(), payment=()";
export const CROSS_ORIGIN_OPENER_POLICY = "same-origin-allow-popups";
export const CROSS_ORIGIN_RESOURCE_POLICY = "same-origin";
/** Email clients and other sites embed these. HTML stays same-origin. */
export const EMBEDDABLE_RESOURCE_POLICY = "cross-origin";

/** /assets/* (images, fonts, CSS), the favicon, and touch icons. */
export function embeddableResourcePath(pathname: string): boolean {
  const path = collapse(pathname || "/").toLowerCase();
  if (path.startsWith("/assets/")) return true;
  if (path === "/favicon" || path === "/favicon.ico") return true;
  if (path.endsWith("/homescreen-icon.png")) return true;
  if (path.endsWith("/apple-touch-icon.png") || path.endsWith("/apple-touch-icon-precomposed.png")) return true;
  return false;
}

export function applySecurityHeaders(headers: Headers, html: boolean, pathname = ""): void {
  headers.set("Strict-Transport-Security", STRICT_TRANSPORT_SECURITY);
  headers.set("Permissions-Policy", PERMISSIONS_POLICY);
  headers.set("Cross-Origin-Opener-Policy", CROSS_ORIGIN_OPENER_POLICY);
  const corp = html || !embeddableResourcePath(pathname)
    ? CROSS_ORIGIN_RESOURCE_POLICY
    : EMBEDDABLE_RESOURCE_POLICY;
  headers.set("Cross-Origin-Resource-Policy", corp);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if ((headers.get("Access-Control-Allow-Origin") || "").trim() === "*") {
    headers.delete("Access-Control-Allow-Origin");
  }
  if (html) {
    headers.set("Content-Security-Policy", contentSecurityPolicy(true));
    headers.set("X-Frame-Options", "DENY");
  }
}

function collapse(pathname: string): string {
  const collapsed = (pathname || "/").replace(/\/+/g, "/");
  return collapsed || "/";
}

function stripTrailing(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.slice(0, -1);
  return pathname || "/";
}

function decodePart(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function isPreviewHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return true;
  return host.endsWith(".workers.dev");
}

function isProductionHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  return host === "schedi.app" || host === "www.schedi.app";
}

function wantsPortal(url: URL): boolean {
  if (stripTrailing(collapse(url.pathname)) !== "/") return false;
  const portal = url.searchParams.get("portal");
  if (portal === "login") return true;
  if (url.searchParams.get("forgot") === "1") return true;
  if (url.searchParams.has("billing")) return true;
  // Sample dashboard flags stay on preview hosts. Production home stays the marketing page.
  if (!isPreviewHost(url.hostname)) return false;
  if (url.searchParams.get("demo") === "1") return true;
  if (url.searchParams.get("newdash") === "1") return true;
  return false;
}

function isApiOrBilling(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/") || pathname === "/billing" || pathname.startsWith("/billing/");
}

function hasFileExtension(pathname: string): boolean {
  const last = pathname.split("/").pop() || "";
  return /\.[a-z0-9]{1,12}$/i.test(last);
}

function isStaticFile(pathname: string): boolean {
  if (pathname === HERO_PATH || pathname === "/marketing-boot.js" || pathname === THEME_SCRIPT_PATH || pathname === SIGNUP_ATTRIBUTION_SCRIPT_PATH || pathname === DEMO_SCRIPT_PATH || pathname === MOTION_SCRIPT_PATH || pathname === REPORT_CHARTS_PATH || pathname === TIPS_SUBSCRIBE_SCRIPT_PATH) return false;
  if (pathname === "/robots.txt" || pathname === "/sitemap.xml" || pathname.toLowerCase() === "/llms.txt") return false;
  if (pathname.toLowerCase() === "/.well-known/security.txt") return false;
  if (STATIC_TYPES[pathname]) return true;
  if (pathname.startsWith("/assets/")) return true;
  if (hasFileExtension(pathname)) return true;
  return false;
}

type SpaKind =
  | { kind: "spa"; slug: string | null; indexable: boolean }
  | { kind: "no" };

function classifySpa(stripped: string): SpaKind {
  const rawParts = stripped.split("/").filter(Boolean);
  const parts: string[] = [];
  for (const part of rawParts) {
    const decoded = decodePart(part);
    if (decoded === null) return { kind: "no" };
    parts.push(decoded);
  }
  if (!parts.length) return { kind: "no" };
  const first = parts[0].toLowerCase();
  if (SPA_EXACT.has(first) && parts.length === 1) {
    return { kind: "spa", slug: null, indexable: false };
  }
  if ((first === "portal" || first === "admin") && parts.length >= 1) {
    return { kind: "spa", slug: null, indexable: false };
  }
  if (first === "help" && parts.length === 2 && parts[1].toLowerCase() === "booking") {
    return { kind: "spa", slug: null, indexable: false };
  }
  if (RESERVED.has(first)) return { kind: "no" };
  if (!/^[a-z0-9](?:[a-z0-9-]{0,40})$/i.test(first)) return { kind: "no" };
  const slug = first.toLowerCase();
  if (parts.length === 1) return { kind: "spa", slug, indexable: false };
  // Manage stays on the owner shell. Reschedule and cancel are enterPublicManageMode
  // in index.html, not in the booking document. booking.html only builds the
  // manage link for confirmation mail, so serving it here would replace the
  // manage flow with the public booking form.
  if (parts[1].toLowerCase() === "manage") return { kind: "spa", slug: null, indexable: false };
  return { kind: "no" };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function bookingDescription(name: string, industry: string): string {
  const who = name.replace(/\s+/g, " ").trim() || "this business";
  const trade = industry.replace(/\s+/g, " ").trim();
  if (!trade || /^services?$/i.test(trade)) {
    return `Book an appointment with ${who}. Live online scheduling.`;
  }
  return `Book an appointment with ${who}. ${trade} appointments with live online scheduling.`;
}

function bookingTitle(name: string): string {
  const who = name.replace(/\s+/g, " ").trim() || "Schedi";
  return `Book an Appointment | ${who}`;
}

export function injectBookingMeta(
  html: string,
  meta: { name: string; title: string; description: string; canonical: string },
): string {
  const at = html.indexOf(SHELL_TITLE);
  if (at < 0) return html;
  const scriptAt = html.indexOf("<script");
  if (scriptAt !== -1 && at > scriptAt) return html;
  const head = [
    `<title>${escapeHtml(meta.title)}</title>`,
    `<meta name="description" content="${escapeHtml(meta.description)}">`,
    `<link rel="canonical" href="${escapeHtml(meta.canonical)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${escapeHtml(meta.name)}">`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}">`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}">`,
    `<meta property="og:url" content="${escapeHtml(meta.canonical)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escapeHtml(meta.title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(meta.description)}">`,
  ].join("\n    ");
  return html.slice(0, at) + head + html.slice(at + SHELL_TITLE.length);
}

function injectNoindex(html: string): string {
  const tag = `<meta name="robots" content="noindex, follow">`;
  const headOpen = html.search(/<head\b[^>]*>/i);
  const headClose = html.search(/<\/head>/i);
  const headHtml = headOpen >= 0 && headClose > headOpen ? html.slice(headOpen, headClose) : "";
  if (headHtml.includes('name="robots"') || headHtml.includes("name='robots'")) return html;
  if (headOpen >= 0) {
    const insertAt = html.indexOf(">", headOpen) + 1;
    return html.slice(0, insertAt) + tag + html.slice(insertAt);
  }
  return tag + html;
}

export { tenantFromFirestore };

export const BOOKING_FIELD_MASK = BOOKING_MASK_FIELDS.map((field) => `mask.fieldPaths=${encodeURIComponent(field)}`).join("&");

type TenantLookup = {
  tenant: TenantSeo | null;
  missing: boolean;
  paused: boolean;
  fields: Record<string, unknown> | null;
  redirectTo?: string;
};

function interpretTenant(document: unknown): TenantLookup {
  const tenant = tenantFromFirestore(document);
  const fields = decodeFirestoreFields(document);
  if (!tenant || !fields) return { tenant: null, missing: false, paused: false, fields: null };
  return { tenant, missing: false, paused: bookingPaused(fields), fields };
}

function tenantsCollectionUrl(projectId: string): string {
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/artifacts/${projectId}/public/data/tenants`;
}

async function fetchTenantDocument(
  tenantId: string,
  env: SchediEnv,
  ctx: SchediContext,
): Promise<TenantLookup> {
  const empty: TenantLookup = { tenant: null, missing: false, paused: false, fields: null };
  const projectId = env.FIREBASE_PROJECT_ID || "";
  if (!projectId || !/^[a-z0-9-]+$/i.test(projectId)) return empty;
  const endpoint = `${tenantsCollectionUrl(projectId)}/${tenantId}?${BOOKING_FIELD_MASK}`;
  const cacheKey = new Request(`https://schedi-meta.invalid/tenant3/${projectId}/${tenantId}`);
  try {
    const cached = await cacheMatch(cacheKey);
    if (cached) {
      if (cached.status === 404) return { tenant: null, missing: true, paused: false, fields: null };
      return interpretTenant(await cached.json());
    }
    const res = await fetch(endpoint);
    if (res.status === 404) {
      await cachePut(
        ctx,
        cacheKey,
        new Response("", { status: 404, headers: { "Cache-Control": "public, max-age=60" } }),
      );
      return { tenant: null, missing: true, paused: false, fields: null };
    }
    if (!res.ok) {
      console.error(JSON.stringify({ message: "tenant lookup failed", slug: tenantId, status: res.status }));
      return empty;
    }
    const document = await res.json();
    const lookup = interpretTenant(document);
    if (!lookup.tenant) return empty;
    await cachePut(
      ctx,
      cacheKey,
      new Response(JSON.stringify(document), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=120" },
      }),
    );
    return lookup;
  } catch (err) {
    console.error(
      JSON.stringify({
        message: "tenant lookup failed",
        slug: tenantId,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return empty;
  }
}

async function listPublicSlugClaims(projectId: string): Promise<Array<{ id: string; slug?: string; previousSlugs?: string[] }> | null> {
  const tenants: Array<{ id: string; slug?: string; previousSlugs?: string[] }> = [];
  let pageToken = "";
  for (let page = 0; page < 50; page += 1) {
    const url =
      `${tenantsCollectionUrl(projectId)}?pageSize=100` +
      `&mask.fieldPaths=id&mask.fieldPaths=slug&mask.fieldPaths=previousSlugs` +
      (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "");
    const res = await fetch(url);
    if (!res.ok) {
      console.error(JSON.stringify({ message: "tenant slug list failed", status: res.status }));
      return null;
    }
    const data = (await res.json()) as { documents?: unknown[]; nextPageToken?: string };
    for (const doc of data.documents || []) {
      const fields = decodeFirestoreFields(doc) || {};
      const name = doc && typeof doc === "object" ? String((doc as { name?: string }).name || "") : "";
      const docId = name.split("/").pop() || "";
      const id = String(fields.id || docId || "").trim();
      if (!id) continue;
      tenants.push({
        id,
        slug: typeof fields.slug === "string" ? fields.slug : undefined,
        previousSlugs: Array.isArray(fields.previousSlugs) ? fields.previousSlugs.map((item) => String(item || "")) : undefined,
      });
    }
    pageToken = data.nextPageToken || "";
    if (!pageToken) break;
  }
  return tenants;
}

async function lookupTenant(slug: string, env: SchediEnv, ctx: SchediContext): Promise<TenantLookup> {
  const empty: TenantLookup = { tenant: null, missing: false, paused: false, fields: null };
  const projectId = env.FIREBASE_PROJECT_ID || "";
  if (!projectId || !/^[a-z0-9-]+$/i.test(projectId)) return empty;
  const direct = await fetchTenantDocument(slug, env, ctx);
  if (direct.tenant || (!direct.missing && !direct.tenant)) return direct;
  try {
    const claims = await listPublicSlugClaims(projectId);
    if (!claims) return empty;
    const resolved = resolvePublicSegment(claims, slug);
    if (!resolved.tenant) return { tenant: null, missing: true, paused: false, fields: null };
    if (resolved.redirect && resolved.currentSlug && resolved.currentSlug !== slug) {
      return { tenant: null, missing: false, paused: false, fields: null, redirectTo: resolved.currentSlug };
    }
    const tenantId = String(resolved.tenant.id || "");
    if (!tenantId || tenantId === slug) return { tenant: null, missing: true, paused: false, fields: null };
    return fetchTenantDocument(tenantId, env, ctx);
  } catch (err) {
    console.error(
      JSON.stringify({
        message: "tenant slug lookup failed",
        slug,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return empty;
  }
}

function publicPathSegment(pathname: string): string | null {
  const parts = pathname.split("/").filter(Boolean);
  if (!parts.length) return null;
  let first = parts[0];
  try {
    first = decodeURIComponent(first);
  } catch {
    return null;
  }
  const slug = first.toLowerCase();
  if (RESERVED.has(slug)) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,40})$/i.test(slug)) return null;
  return slug;
}

function redirectPublicSlug(url: URL, currentSlug: string): string {
  const dest = new URL(url.toString());
  const parts = dest.pathname.split("/");
  const idx = parts.findIndex((part) => part.length > 0);
  if (idx >= 0) parts[idx] = currentSlug;
  dest.pathname = parts.join("/") || "/";
  return dest.toString();
}

function bookingCanonicalSlug(lookup: TenantLookup, fallback: string): string {
  const fields = lookup.fields || {};
  const slug = publicSlugOf({
    id: typeof fields.id === "string" ? fields.id : fallback,
    slug: typeof fields.slug === "string" ? fields.slug : lookup.tenant?.slug,
  });
  return slug || fallback;
}

async function cacheMatch(request: Request): Promise<Response | null> {
  try {
    const store = (globalThis as { caches?: { default?: { match(request: Request): Promise<Response | undefined> } } }).caches;
    if (!store?.default) return null;
    return (await store.default.match(request)) ?? null;
  } catch {
    return null;
  }
}

async function cachePut(ctx: SchediContext, request: Request, response: Response): Promise<void> {
  try {
    const store = (globalThis as { caches?: { default?: { put(request: Request, response: Response): Promise<void> } } }).caches;
    if (!store?.default) return;
    const put = store.default.put(request, response);
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(put);
    else await put;
  } catch {
    // Cache is an optimization. A failed write still returns the lookup result.
  }
}

function textResponse(
  body: string | null,
  status: number,
  contentType: string,
  extra: Record<string, string>,
  method: string,
): Response {
  const headers = new Headers(extra);
  headers.set("Content-Type", contentType);
  const html = contentType.includes("text/html");
  applySecurityHeaders(headers, html);
  if (html && contentType.includes("text/html") && !headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", contentSecurityPolicy(true));
  }
  if (method === "HEAD") return new Response(null, { status, headers });
  return new Response(body, { status, headers });
}

function marketingResponse(html: string, method: string, pageUrl: URL, status = 200): Response {
  const headers = new Headers();
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Content-Security-Policy", marketingContentSecurityPolicy());
  headers.set("X-Frame-Options", "DENY");
  headers.set("Cache-Control", "public, max-age=600");
  applySecurityHeaders(headers, false);
  headers.set("Content-Security-Policy", marketingContentSecurityPolicy());
  const body = injectWebAnalytics(html, pageUrl);
  if (method === "HEAD") return new Response(null, { status, headers });
  return new Response(body, { status, headers });
}

function redirect(location: string, status: number, extra?: Headers): Response {
  const headers = new Headers();
  applySecurityHeaders(headers, false);
  headers.set("Location", location);
  headers.set("Cache-Control", "no-store");
  if (extra) extra.forEach((value, key) => headers.append(key, value));
  return new Response(null, { status, headers });
}

async function discard(response: Response): Promise<void> {
  try {
    if (response.body) await response.body.cancel();
  } catch {
    // Already consumed.
  }
}

async function fetchAsset(request: Request, env: SchediEnv): Promise<Response | null> {
  if (!env.ASSETS) return null;
  return env.ASSETS.fetch(request);
}

async function fetchShell(request: Request, env: SchediEnv): Promise<Response | null> {
  if (!env.ASSETS) return null;
  const indexUrl = new URL(request.url);
  indexUrl.pathname = "/index.html";
  indexUrl.search = "";
  return env.ASSETS.fetch(new Request(indexUrl.toString(), { method: "GET" }));
}

async function fetchBookingShell(request: Request, env: SchediEnv): Promise<Response | null> {
  if (!env.ASSETS) return null;
  const bookingUrl = new URL(request.url);
  bookingUrl.pathname = "/booking.html";
  bookingUrl.search = "";
  return env.ASSETS.fetch(new Request(bookingUrl.toString(), { method: "GET" }));
}

async function fetchHqShell(request: Request, env: SchediEnv): Promise<Response | null> {
  if (!env.ASSETS) return null;
  const hqUrl = new URL(request.url);
  hqUrl.pathname = "/hq.html";
  hqUrl.search = "";
  return env.ASSETS.fetch(new Request(hqUrl.toString(), { method: "GET" }));
}

function isHqSpaPath(pathname: string): boolean {
  const parts = stripTrailing(collapse(pathname)).split("/").filter(Boolean);
  if (parts.length !== 1) return false;
  let first = parts[0] || "";
  try {
    first = decodeURIComponent(first);
  } catch {
    return false;
  }
  return HQ_PATHS.has(first.toLowerCase());
}

function exactAppPath(pathname: string): string | null {
  let stripped = stripTrailing(collapse(pathname));
  try {
    stripped = decodeURIComponent(stripped);
  } catch {
    return null;
  }
  return stripped.toLowerCase();
}

function isPortalPreviewPath(pathname: string): boolean {
  return exactAppPath(pathname) === "/portal-preview";
}

function hasNamedBusiness(url: URL): boolean {
  for (const key of ["biz", "tenant"]) {
    for (const value of url.searchParams.getAll(key)) {
      if (value.trim()) return true;
    }
  }
  return false;
}

// Owner sign-in. dropPreviewParams removes demo/biz/tenant from the sample
// dashboard link and keeps classic, newdash, dash, and anything else.
function ownerLoginLocation(url: URL, dropPreviewParams: boolean): string {
  const dest = new URL(url.toString());
  dest.protocol = "https:";
  dest.hostname = "schedi.app";
  dest.port = "";
  dest.pathname = "/login";
  if (dropPreviewParams) {
    dest.searchParams.delete("demo");
    dest.searchParams.delete("biz");
    dest.searchParams.delete("tenant");
  }
  return dest.toString();
}

export async function handleRequest(request: Request, env: SchediEnv, ctx: SchediContext): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  if (stripTrailing(collapse(url.pathname)) === "/upgrade-event") {
    return upgradeEventResponse(request, env);
  }
  const logoResponse = await routeBusinessLogo(request, env);
  if (logoResponse) return logoResponse;
  // Production /portal with no business is not a booking page. The SPA would
  // treat "portal" as a slug and show "Booking page not found". Send that
  // request to /login and keep classic, newdash, dash, and other params.
  // A returning owner already reaches the dashboard from /login: the page
  // reads schedi.authSession, applySchediAuthMetaOptimistic marks them signed
  // in, and switchPlatformMode('tenant') hides the login box and paints the
  // portal. verifySchediAuthSessionRestore then calls openTenantOwnerPortal.
  // /portal-preview is the sample dashboard. Preview hosts still serve it.
  // Production goes straight to /login, keeping classic/newdash and dropping
  // demo, biz, and tenant so the sample link cannot land on the error card.
  // This runs before the marketing canonical redirect, which would otherwise
  // drop biz, tenant, dash, demo, and newdash on the way to /login.
  if ((method === "GET" || method === "HEAD") && !isPreviewHost(url.hostname)) {
    if (isPortalPreviewPath(url.pathname)) return redirect(ownerLoginLocation(url, true), 302);
    if (exactAppPath(url.pathname) === "/portal" && !hasNamedBusiness(url)) {
      return redirect(ownerLoginLocation(url, false), 302);
    }
  }
  const canonicalLocation = publicDuplicateRedirect(url);
  if (canonicalLocation) {
    const extra = new Headers();
    const attributionCookie = attributionSetCookieHeader(url, request.headers.get("referer"));
    if (attributionCookie) extra.append("Set-Cookie", attributionCookie);
    return redirect(canonicalLocation, 301, extra);
  }
  if (method !== "GET" && method !== "HEAD") {
    if (isApiOrBilling(url.pathname)) return apiNotFound(method);
    return textResponse("Method not allowed\n", 405, "text/plain; charset=utf-8", { Allow: "GET, HEAD" }, method);
  }

  const collapsed = collapse(url.pathname);
  if (collapsed === "/robots.txt") {
    const robots = isProductionHost(url.hostname) ? renderRobots() : renderDisallowAllRobots();
    return textResponse(robots, 200, "text/plain; charset=utf-8", { "Cache-Control": "public, max-age=3600" }, method);
  }
  if (collapsed === "/sitemap.xml") {
    return textResponse(
      renderSitemap(),
      200,
      "application/xml; charset=utf-8",
      { "Cache-Control": "public, max-age=3600" },
      method,
    );
  }
  if (collapsed.toLowerCase() === "/llms.txt") {
    return textResponse(renderLlms(), 200, "text/plain; charset=utf-8", { "Cache-Control": "public, max-age=3600" }, method);
  }
  if (collapsed.toLowerCase() === "/.well-known/security.txt") {
    return textResponse(renderSecurityTxt(), 200, "text/plain; charset=utf-8", { "Cache-Control": "public, max-age=3600" }, method);
  }
  const indexNow = indexNowKey(env);
  if (indexNow && collapsed.toLowerCase() === `/${indexNow}.txt`) {
    return textResponse(indexNow, 200, "text/plain; charset=utf-8", { "Cache-Control": "public, max-age=3600" }, method);
  }
  if (collapsed === THEME_SCRIPT_PATH) {
    return textResponse(
      renderMarketingTheme(),
      200,
      "text/javascript; charset=utf-8",
      { "Cache-Control": "public, max-age=3600" },
      method,
    );
  }
  if (collapsed === SIGNUP_ATTRIBUTION_SCRIPT_PATH) {
    return textResponse(
      signupAttributionScript(),
      200,
      "text/javascript; charset=utf-8",
      { "Cache-Control": "public, max-age=3600" },
      method,
    );
  }
  if (collapsed === DEMO_SCRIPT_PATH) {
    return textResponse(
      renderDemoBookingScript(),
      200,
      "text/javascript; charset=utf-8",
      { "Cache-Control": "public, max-age=600" },
      method,
    );
  }
  if (collapsed === "/marketing-boot.js") {
    return textResponse(
      renderMarketingBoot(),
      200,
      "text/javascript; charset=utf-8",
      { "Cache-Control": "public, max-age=3600" },
      method,
    );
  }
  if (collapsed === MOTION_SCRIPT_PATH) {
    return textResponse(
      motionSource,
      200,
      "text/javascript; charset=utf-8",
      { "Cache-Control": "public, max-age=600" },
      method,
    );
  }
  if (collapsed === TIPS_SUBSCRIBE_SCRIPT_PATH) {
    return textResponse(
      renderTipsSubscribeScript(),
      200,
      "text/javascript; charset=utf-8",
      { "Cache-Control": "public, max-age=3600" },
      method,
    );
  }
  if (collapsed === REPORT_CHARTS_PATH) {
    return textResponse(
      reportChartsSource,
      200,
      "text/javascript; charset=utf-8",
      { "Cache-Control": "public, max-age=600" },
      method,
    );
  }
  if (collapsed === HERO_PATH) {
    return textResponse(HERO_SVG, 200, "image/svg+xml; charset=utf-8", { "Cache-Control": "public, max-age=86400" }, method);
  }

  if (isApiOrBilling(collapsed)) return apiNotFound(method);

  if (isStaticFile(collapsed)) {
    const asset = await fetchAsset(request, env);
    return guardStatic(asset, collapsed, method);
  }

  const stripped = stripTrailing(collapsed);
  let lower = stripped.toLowerCase();
  try {
    lower = decodeURIComponent(stripped).toLowerCase();
  } catch {
    return notFound(method, url);
  }

  if (lower === "/" && url.searchParams.get("portal") === "login") {
    // Clean owner login URL. Old links and installed shortcuts keep working.
    const dest = new URL(url.toString());
    dest.protocol = "https:";
    dest.port = "";
    dest.pathname = "/login";
    dest.searchParams.delete("portal");
    return redirect(dest.toString(), 302);
  }
  if (lower === "/" && wantsPortal(url)) {
    return serveSpa(request, env, ctx, method, null, false);
  }

  // /portal?biz= or ?tenant=, and /portal/help, stay on the app. A marketing
  // canonical redirect must not run first: it would drop biz, tenant, dash,
  // demo, and portal. Preview hosts also serve a bare /portal for the sample.
  if (lower === "/portal" || lower.startsWith("/portal/")) {
    return serveSpa(request, env, ctx, method, null, false);
  }

  const page = marketingPage(lower === "" ? "/" : lower);
  if (page) {
    const productionHost = isProductionHost(url.hostname);
    const view =
      page.path === "/demo" && demoModeFromUrl(url) === "mobile"
        ? {
            ...page,
            title: DEMO_MOBILE_TITLE,
            description: DEMO_MOBILE_DESCRIPTION,
            lede: DEMO_MOBILE_LEDE,
            bodyHtml: demoBookingBody("mobile"),
            canonicalUrl: DEMO_MOBILE_CANONICAL,
          }
        : page;
    const response = marketingResponse(
      renderMarketingPage(
        view,
        env.BING_SITE_VERIFICATION,
        productionHost ? undefined : { robots: "noindex, nofollow" },
      ),
      method,
      url,
      200,
    );
    if (!productionHost) response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }

  const spa = classifySpa(stripped);
  if (spa.kind === "spa") {
    if (isHqSpaPath(stripped)) return serveHq(request, env, method);
    const segment = publicPathSegment(stripped);
    let prefetched: TenantLookup | null = null;
    if (segment) {
      prefetched = await lookupTenant(segment, env, ctx);
      if (prefetched.redirectTo) {
        return redirect(redirectPublicSlug(url, prefetched.redirectTo), 301);
      }
    }
    return serveSpa(request, env, ctx, method, spa.slug, spa.indexable, spa.slug ? prefetched : null);
  }

  return notFound(method, url);
}

function notFound(method: string, pageUrl: URL): Response {
  const response = marketingResponse(renderNotFound(), method, pageUrl, 404);
  response.headers.set("X-Robots-Tag", "noindex, follow");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

async function upgradeEventResponse(request: Request, env: SchediEnv): Promise<Response> {
  const headers = new Headers();
  applySecurityHeaders(headers, false);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") {
    headers.set("Allow", "POST, OPTIONS");
    return new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), { status: 405, headers });
  }
  const event = await readUpgradeEventRequest(request);
  if (!event) return new Response(JSON.stringify({ ok: false, error: "invalid_event" }), { status: 400, headers });
  let stored = false;
  try {
    stored = noteUpgradeEvent(env.UPGRADE_EVENTS, event);
  } catch {
    stored = false;
  }
  return new Response(JSON.stringify({ ok: true, stored }), { status: 200, headers });
}

function apiNotFound(method: string): Response {
  const headers = new Headers();
  applySecurityHeaders(headers, false);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Robots-Tag", "noindex, follow");
  const body = method === "HEAD" ? null : JSON.stringify({ ok: false, error: "not_found" });
  return new Response(body, { status: 404, headers });
}

async function guardStatic(asset: Response | null, pathname: string, method: string): Promise<Response> {
  const fallbackType = STATIC_TYPES[pathname] || "text/plain; charset=utf-8";
  if (!asset) {
    return textResponse("Not found\n", 404, fallbackType, { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }, method);
  }
  const type = asset.headers.get("content-type") || "";
  // asset.ok is false for 304 and other 3xx. Those are cache and redirect
  // outcomes and must be returned as-is. 304 is not allowed to carry a body.
  const passthrough = asset.status >= 300 && asset.status < 400;
  if (!passthrough && (!asset.ok || type.includes("text/html"))) {
    await discard(asset);
    return textResponse("Not found\n", 404, fallbackType, { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }, method);
  }
  const headers = new Headers(asset.headers);
  applySecurityHeaders(headers, false, pathname);
  if (method === "HEAD" || asset.status === 304) {
    await discard(asset);
    return new Response(null, { status: asset.status, statusText: asset.statusText, headers });
  }
  return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
}

function forceNoindex(html: string): string {
  if (/<meta name="robots" content="[^"]*">/i.test(html)) {
    return html.replace(/<meta name="robots" content="[^"]*">/i, '<meta name="robots" content="noindex, follow">');
  }
  return injectNoindex(html);
}

async function serveSpa(
  request: Request,
  env: SchediEnv,
  ctx: SchediContext,
  method: string,
  slug: string | null,
  indexable: boolean,
  prefetched: TenantLookup | null = null,
): Promise<Response> {
  const booking = !!slug;
  const shell = booking ? await fetchBookingShell(request, env) : await fetchShell(request, env);
  if (!shell || !shell.ok || !(shell.headers.get("content-type") || "").includes("text/html")) {
    if (shell) await discard(shell);
    return textResponse("App shell unavailable\n", 503, "text/plain; charset=utf-8", { "Cache-Control": "no-store" }, method);
  }
  let indexableTenant = indexable;
  let lookup: TenantLookup | null = null;
  if (slug) {
    lookup = prefetched || await lookupTenant(slug, env, ctx);
    indexableTenant = !!(lookup.tenant && lookup.tenant.seoPublic);
  }
  const raw = method === "HEAD" ? "" : stripPublicShell(await shell.text());
  const bookingTemplate = booking && isBookingDocument(raw);
  let body: string | null = method === "HEAD" ? null : raw;
  if (body != null && bookingTemplate && lookup) {
    if (lookup.missing) {
      body = bookingMissingHtml();
      indexableTenant = false;
    } else if (lookup.paused) {
      body = bookingPausedHtml(lookup.tenant?.name || String(lookup.fields?.name || ""));
      indexableTenant = false;
    } else {
      const pageUrl = new URL(request.url);
      const payHandoff = bookingPayFromSearch(pageUrl.searchParams);
      if (payHandoff.flag === "checkout" && payHandoff.booking && slug) {
        const target = new URL("https://schedi.app/billing/card-pay");
        target.searchParams.set("t", slug);
        target.searchParams.set("b", payHandoff.booking);
        if (payHandoff.kind === "deposit" || payHandoff.kind === "card") target.searchParams.set("kind", payHandoff.kind);
        if (payHandoff.bookings) target.searchParams.set("ids", payHandoff.bookings);
        const payToken = String(pageUrl.searchParams.get("k") || "");
        if (/^[A-Za-z0-9_-]{16,128}$/.test(payToken)) target.searchParams.set("k", payToken);
        const headers = new Headers();
        headers.set("Location", target.toString());
        headers.set("Cache-Control", "no-store");
        headers.set("Referrer-Policy", "no-referrer");
        return new Response(null, { status: 302, headers });
      }
      const canonicalSlug = bookingCanonicalSlug(lookup, slug || "");
      const canonical = `https://schedi.app/${canonicalSlug}`;
      body = fillBookingDocument(body, {
        slug: canonicalSlug,
        fields: lookup.fields,
        projectId: env.FIREBASE_PROJECT_ID,
        demo: pageUrl.searchParams.get("demo") === "1",
        jsonLd: lookup.tenant ? localBusinessJsonLd(lookup.tenant, canonical) : null,
        pay: pageUrl.searchParams,
      });
    }
  } else if (body != null && lookup?.tenant && slug) {
    const canonicalSlug = bookingCanonicalSlug(lookup, slug || "");
    const canonical = `https://schedi.app/${canonicalSlug}`;
    body = injectBookingMeta(body, {
      name: lookup.tenant.name,
      title: bookingTitle(lookup.tenant.name),
      description: bookingDescription(lookup.tenant.name, lookup.tenant.industry),
      canonical,
    });
    const script = localBusinessScript(lookup.tenant, canonical);
    if (body.includes("</head>")) body = body.replace("</head>", `${script}</head>`);
    else body = script + body;
  }
  if (body != null && !indexableTenant) body = bookingTemplate ? forceNoindex(body) : injectNoindex(body);
  if (body != null) body = injectWebAnalytics(body, new URL(request.url));
  const headers = new Headers(shell.headers);
  applySecurityHeaders(headers, true);
  headers.set("Cache-Control", "no-store");
  headers.delete("Content-Length");
  if (!indexableTenant) headers.set("X-Robots-Tag", "noindex, follow");
  if (method === "GET" && slug && lookup?.tenant && !lookup.missing && !lookup.paused) {
    countPublishedVisit(request, env, slug, lookup.tenant.timezone);
  }
  // 200 with this thin page is a soft 404. Only a confirmed miss (Firestore 404,
  // including the short cache of that 404) gets status 404. missing stays false
  // when the lookup itself fails, so those requests keep status 200.
  const status = lookup?.missing ? 404 : 200;
  if (method === "HEAD") return new Response(null, { status, headers });
  return new Response(body, { status, headers });
}

function countPublishedVisit(request: Request, env: SchediEnv, slug: string, timezone: string | undefined): void {
  const url = new URL(request.url);
  const count = shouldCountBookingVisit({
    method: request.method,
    hostname: url.hostname,
    pathname: url.pathname,
    searchParams: url.searchParams,
    userAgent: request.headers.get("user-agent") || "",
    referer: request.headers.get("referer") || "",
    secFetchDest: request.headers.get("sec-fetch-dest") || "",
    secFetchMode: request.headers.get("sec-fetch-mode") || "",
    secPurpose: request.headers.get("sec-purpose") || request.headers.get("purpose") || "",
  });
  if (!count) return;
  noteBookingVisit(env.PAGE_VISITS, slug, visitDay(new Date(), timezone));
}

function hqDemoRequest(request: Request): boolean {
  try {
    const url = new URL(request.url);
    if (url.searchParams.get("demo") !== "1") return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    // Production keeps the agency session gate. The assets-only preview has no KV.
    return host !== "schedi.app" && host !== "www.schedi.app";
  } catch {
    return false;
  }
}

async function serveHq(request: Request, env: SchediEnv, method: string): Promise<Response> {
  const token = agencySessionToken(request);
  const allowed = await requireAgency(env.AUTH_KV, token);
  // Preview only. demo=1 paints sample businesses and the page blocks live calls.
  // It does not create an agency session and does not authorize API routes.
  if (!allowed && !hqDemoRequest(request)) {
    return textResponse(
      injectWebAnalytics(hqLoginDocument(), new URL(request.url)),
      200,
      "text/html; charset=utf-8",
      { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" },
      method,
    );
  }
  const shell = await fetchHqShell(request, env);
  if (!shell || !shell.ok || !(shell.headers.get("content-type") || "").includes("text/html")) {
    if (shell) await discard(shell);
    return textResponse("App shell unavailable\n", 503, "text/plain; charset=utf-8", { "Cache-Control": "no-store" }, method);
  }
  const headers = new Headers(shell.headers);
  applySecurityHeaders(headers, true);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.delete("Content-Length");
  if (method === "HEAD") {
    await discard(shell);
    return new Response(null, { status: 200, headers });
  }
  const body = injectWebAnalytics(await shell.text(), new URL(request.url));
  return new Response(body, { status: 200, headers });
}

export const marketingPaths = publicPaths;
