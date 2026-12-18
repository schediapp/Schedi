/**
 * Signup attribution for public Schedi pages.
 *
 * First-touch values stay in localStorage while someone moves from / to
 * /pricing to /signup. A later visit that brings new utm_* parameters replaces
 * the UTM fields (last campaign wins) and keeps a referrer only when the new
 * visit has an external one.
 *
 * Canonical redirects drop utm_* before HTML loads. The redirect sets a
 * short-lived schedi_attr cookie; /signup-attribution.js copies it into
 * localStorage and clears the cookie. Same-origin schedi.app referrers are
 * ignored.
 *
 * Firestore private tenant field `signupAttribution` (map, omitted when empty):
 *   utm_source, utm_medium, utm_campaign, utm_content, utm_term  max 128
 *   landing_path, referrer                                       max 256
 * Strings are trimmed, control characters are removed, and unknown keys are
 * dropped. The map is not written to the public booking document.
 */

export var SIGNUP_ATTRIBUTION_SCRIPT_PATH = "/signup-attribution.js";
export var SIGNUP_ATTRIBUTION_STORAGE_KEY = "schedi.signupAttribution";
export var SIGNUP_ATTRIBUTION_COOKIE = "schedi_attr";

function utmKeys() {
  return ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
}

function cleanField(value, max) {
  if (typeof value !== "string") return "";
  var out = "";
  for (var i = 0; i < value.length; i++) {
    var code = value.charCodeAt(i);
    if (code <= 31 || code === 127) continue;
    out += value.charAt(i);
  }
  out = out.replace(/^\s+|\s+$/g, "");
  if (!out) return "";
  if (out.length > max) out = out.slice(0, max);
  return out;
}

function cleanLandingPath(value) {
  var path = cleanField(typeof value === "string" ? value : "", 512);
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname || "/";
    } catch (err) {
      return "";
    }
  }
  path = path.split("?")[0].split("#")[0].replace(/\\/g, "/").replace(/\/+/g, "/");
  if (path.charAt(0) !== "/") return "";
  if (path.indexOf("..") !== -1) return "";
  if (!/^\/[A-Za-z0-9._~!$&'()*+,;=:@/-]*$/.test(path)) return "";
  if (path.length > 1 && path.charAt(path.length - 1) === "/") path = path.slice(0, -1);
  if (!path) path = "/";
  if (path.length > 256) path = path.slice(0, 256);
  return path;
}

function externalReferrer(value, pageOrigin) {
  var raw = cleanField(typeof value === "string" ? value : "", 2048);
  if (!raw) return "";
  var url;
  try {
    url = new URL(raw);
  } catch (err) {
    return "";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "";
  var host = String(url.hostname || "").toLowerCase().replace(/\.+$/, "");
  if (!host || host === "schedi.app" || host === "www.schedi.app") return "";
  if (pageOrigin) {
    try {
      var pageHost = new URL(pageOrigin).hostname.toLowerCase().replace(/\.+$/, "");
      if (pageHost && pageHost === host) return "";
    } catch (errOrigin) {}
  }
  url.username = "";
  url.password = "";
  url.hash = "";
  var href = url.toString();
  if (href.length <= 256) return href;
  var short = url.origin + url.pathname;
  if (short.length > 256) short = short.slice(0, 256);
  return short;
}

function hasUtm(attr) {
  if (!attr) return false;
  var keys = utmKeys();
  for (var i = 0; i < keys.length; i++) {
    if (attr[keys[i]]) return true;
  }
  return false;
}

function hasAttribution(attr) {
  if (!attr) return false;
  if (hasUtm(attr)) return true;
  return !!(attr.landing_path || attr.referrer);
}

function copyAttr(attr) {
  if (!hasAttribution(attr)) return null;
  var out = {};
  var keys = utmKeys();
  for (var i = 0; i < keys.length; i++) {
    if (attr[keys[i]]) out[keys[i]] = attr[keys[i]];
  }
  if (attr.landing_path) out.landing_path = attr.landing_path;
  if (attr.referrer) out.referrer = attr.referrer;
  return out;
}

export function sanitizeSignupAttribution(input, pageOrigin) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  var out = {};
  var keys = utmKeys();
  for (var i = 0; i < keys.length; i++) {
    var cleaned = cleanField(input[keys[i]], 128);
    if (cleaned) out[keys[i]] = cleaned;
  }
  var path = cleanLandingPath(input.landing_path);
  if (path) out.landing_path = path;
  var ref = externalReferrer(input.referrer, pageOrigin || "");
  if (ref) out.referrer = ref;
  return copyAttr(out);
}

export function attributionFromPage(search, pathname, referrer, origin) {
  var raw = { landing_path: pathname || "/" };
  try {
    var query = search || "";
    if (query.charAt(0) === "?") query = query.slice(1);
    var params = new URLSearchParams(query);
    params.forEach(function (value, key) {
      var lower = String(key || "").toLowerCase();
      var keys = utmKeys();
      for (var i = 0; i < keys.length; i++) {
        if (lower === keys[i] && !raw[keys[i]]) raw[keys[i]] = value;
      }
    });
  } catch (err) {}
  raw.referrer = referrer || "";
  return sanitizeSignupAttribution(raw, origin || "");
}

function attributionFromCookie(cookie) {
  var parts = String(cookie || "").split(";");
  var raw = "";
  var name = "schedi_attr=";
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i].replace(/^\s+|\s+$/g, "");
    if (part.indexOf(name) === 0) raw = part.slice(name.length);
  }
  if (!raw) return null;
  var obj = {};
  try {
    var params = new URLSearchParams(raw);
    params.forEach(function (value, key) {
      obj[key] = value;
    });
  } catch (err) {
    return null;
  }
  return sanitizeSignupAttribution(obj, "");
}

export function mergeSignupAttribution(stored, incoming) {
  var base = copyAttr(stored);
  var next = copyAttr(incoming);
  if (!next) return base;
  if (!base) return next;
  if (!hasUtm(next)) return base;
  var out = {};
  var keys = utmKeys();
  for (var i = 0; i < keys.length; i++) {
    if (next[keys[i]]) out[keys[i]] = next[keys[i]];
  }
  if (next.landing_path) out.landing_path = next.landing_path;
  else if (base.landing_path) out.landing_path = base.landing_path;
  if (next.referrer) out.referrer = next.referrer;
  else if (base.referrer) out.referrer = base.referrer;
  return copyAttr(out);
}

function readStoredAttribution(root) {
  var storage = null;
  try {
    storage = root.localStorage;
  } catch (err) {
    return null;
  }
  if (!storage || typeof storage.getItem !== "function") return null;
  try {
    var raw = storage.getItem("schedi.signupAttribution");
    if (!raw) return null;
    return sanitizeSignupAttribution(JSON.parse(raw), "");
  } catch (errRead) {
    return null;
  }
}

function writeStoredAttribution(root, value) {
  if (!value) return;
  var storage = null;
  try {
    storage = root.localStorage;
  } catch (err) {
    return;
  }
  if (!storage || typeof storage.setItem !== "function") return;
  try {
    storage.setItem("schedi.signupAttribution", JSON.stringify(value));
  } catch (errWrite) {}
}

function clearAttributionCookie(root) {
  try {
    if (!root.document) return;
    root.document.cookie = "schedi_attr=; Path=/; Max-Age=0; SameSite=Lax";
  } catch (err) {}
}

export function installSignupAttribution(root) {
  var target = root || {};
  var loc = target.location || {};
  var doc = target.document || {};
  var fromUrl = attributionFromPage(loc.search || "", loc.pathname || "/", doc.referrer || "", loc.origin || "");
  var fromCookie = attributionFromCookie(doc.cookie || "");
  clearAttributionCookie(target);
  var stored = readStoredAttribution(target);
  var incoming = mergeSignupAttribution(fromCookie, fromUrl);
  var next = mergeSignupAttribution(stored, incoming);
  if (next) writeStoredAttribution(target, next);
  try {
    target.schediReadSignupAttribution = function () {
      return readStoredAttribution(target);
    };
  } catch (errReader) {}
  return next;
}

export function attributionSetCookieHeader(pageUrl, referrer) {
  if (!pageUrl) return "";
  var attr = attributionFromPage(pageUrl.search || "", pageUrl.pathname || "/", referrer || "", pageUrl.origin || "");
  if (!attr || (!hasUtm(attr) && !attr.referrer)) return "";
  var params = new URLSearchParams();
  var keys = utmKeys();
  for (var i = 0; i < keys.length; i++) {
    if (attr[keys[i]]) params.set(keys[i], attr[keys[i]]);
  }
  if (attr.landing_path) params.set("landing_path", attr.landing_path);
  if (attr.referrer) params.set("referrer", attr.referrer);
  var value = params.toString();
  if (!value) return "";
  var secure = pageUrl.protocol === "https:" ? "; Secure" : "";
  return "schedi_attr=" + value + "; Path=/; Max-Age=1800; SameSite=Lax" + secure;
}

/** Copy a sanitized map onto a new tenant. Missing or invalid input leaves the tenant unchanged. */
export function applySignupAttribution(tenant, raw) {
  if (!tenant || typeof tenant !== "object") return tenant;
  var clean = sanitizeSignupAttribution(raw, "");
  if (clean) tenant.signupAttribution = clean;
  return tenant;
}

export function signupAttributionScript() {
  return [
    utmKeys.toString(),
    cleanField.toString(),
    cleanLandingPath.toString(),
    externalReferrer.toString(),
    hasUtm.toString(),
    hasAttribution.toString(),
    copyAttr.toString(),
    sanitizeSignupAttribution.toString(),
    attributionFromPage.toString(),
    attributionFromCookie.toString(),
    mergeSignupAttribution.toString(),
    readStoredAttribution.toString(),
    writeStoredAttribution.toString(),
    clearAttributionCookie.toString(),
    installSignupAttribution.toString(),
    "try{installSignupAttribution(window);}catch(e){}",
    "",
  ].join("\n");
}
