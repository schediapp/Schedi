/**
 * Public booking-page slugs are separate from the tenant document id.
 * A slug must be unique against every tenant id, current slug, and previous slug.
 */

export const PREVIOUS_SLUG_CAP = 12;

export const RESERVED_PUBLIC_SLUGS = new Set([
  "index.html",
  "agency",
  "admin",
  "hq",
  "hq-9h7p52",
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
  "login",
  "features",
  "compare",
  "for",
  "pricing",
  "portal",
  "portal-preview",
  "faq",
  "demo",
  "mobile",
  "assets",
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
  "manifest.json",
  "manifest.webmanifest",
  "firebase-messaging-sw.js",
  "sw.js",
  "marketing-boot.js",
  "marketing-theme.js",
  "signup-attribution.js",
  "schedi-motion.js",
  "report-charts.js",
  "demo-booking.js",
  "logos",
]);

const PUBLIC_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;

export function normalizePublicSlug(value) {
  return String(value || "").trim().toLowerCase();
}

export function isValidPublicSlug(value) {
  return PUBLIC_SLUG_RE.test(normalizePublicSlug(value));
}

export function isReservedPublicSlug(value) {
  const slug = normalizePublicSlug(value);
  return !slug || RESERVED_PUBLIC_SLUGS.has(slug);
}

export function publicSlugOf(tenant) {
  if (!tenant) return "";
  return normalizePublicSlug(tenant.slug || tenant.id);
}

export function previousSlugList(tenant) {
  const raw = tenant && tenant.previousSlugs;
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const slug = normalizePublicSlug(item);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

export function capPreviousSlugs(list, currentSlug) {
  const current = normalizePublicSlug(currentSlug);
  const out = [];
  const seen = new Set();
  for (const item of list || []) {
    const slug = normalizePublicSlug(item);
    if (!slug || slug === current || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  if (out.length > PREVIOUS_SLUG_CAP) return out.slice(out.length - PREVIOUS_SLUG_CAP);
  return out;
}

export function nextPreviousSlugs(tenant, nextSlug) {
  const current = publicSlugOf(tenant);
  const next = normalizePublicSlug(nextSlug);
  const previous = previousSlugList(tenant);
  if (current && current !== next) previous.push(current);
  return capPreviousSlugs(previous, next);
}

export function tenantClaimsSlug(tenant, slug) {
  const want = normalizePublicSlug(slug);
  if (!want || !tenant) return false;
  if (normalizePublicSlug(tenant.id) === want) return true;
  if (normalizePublicSlug(tenant.slug) === want) return true;
  return previousSlugList(tenant).includes(want);
}

export function findSlugOwner(tenants, slug, exceptId) {
  const except = normalizePublicSlug(exceptId);
  for (const tenant of tenants || []) {
    if (!tenant) continue;
    if (except && normalizePublicSlug(tenant.id) === except) continue;
    if (tenantClaimsSlug(tenant, slug)) return tenant;
  }
  return null;
}

export function resolvePublicSegment(tenants, segment) {
  const want = normalizePublicSlug(segment);
  if (!want) return { tenant: null, redirect: false, currentSlug: "" };
  for (const tenant of tenants || []) {
    if (tenant && normalizePublicSlug(tenant.id) === want) {
      return { tenant, redirect: false, currentSlug: publicSlugOf(tenant) };
    }
  }
  for (const tenant of tenants || []) {
    if (tenant && normalizePublicSlug(tenant.slug) === want) {
      return { tenant, redirect: false, currentSlug: publicSlugOf(tenant) };
    }
  }
  for (const tenant of tenants || []) {
    if (tenant && previousSlugList(tenant).includes(want)) {
      return { tenant, redirect: true, currentSlug: publicSlugOf(tenant) };
    }
  }
  return { tenant: null, redirect: false, currentSlug: "" };
}

export function slugSaveError(slug) {
  const next = normalizePublicSlug(slug);
  if (!isValidPublicSlug(next)) return "invalid_slug";
  if (isReservedPublicSlug(next)) return "reserved_slug";
  return "";
}
