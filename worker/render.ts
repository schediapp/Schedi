import { OWNER_SUBSCRIPTION_POLICY_TERMS } from "../src/lib/subscription-policy";
import {
  APEX_ORIGIN,
  MOBILE_DEMO_HREF,
  MOBILE_PATH,
  PLAN_COMPARE_ROWS,
  VERTICALS,
  escapeHtml,
  marketingPlanValue,
  planCompareTableHtml,
  publicPaths,
  type MarketingPage,
} from "./content";
import { SIGNUP_ATTRIBUTION_SCRIPT_PATH } from "./signup-attribution.js";

export const HERO_PATH = "/assets/marketing/hero.svg";

export const HERO_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360" role="img" aria-labelledby="heroTitle">
  <title id="heroTitle">Booking page on a phone</title>
  <rect width="640" height="360" rx="24" fill="#0b1220"/>
  <rect x="210" y="36" width="220" height="288" rx="28" fill="#111827" stroke="#1f2937"/>
  <rect x="228" y="78" width="184" height="28" rx="8" fill="#064e3b"/>
  <rect x="228" y="122" width="184" height="44" rx="10" fill="#052e16" stroke="#10b981"/>
  <rect x="228" y="178" width="88" height="36" rx="8" fill="#1e293b"/>
  <rect x="324" y="178" width="88" height="36" rx="8" fill="#1e293b"/>
  <rect x="228" y="228" width="184" height="40" rx="10" fill="#10b981"/>
</svg>`;

const FONT_STYLESHEET = "/assets/fonts/inter.css";

export function canonicalUrl(path: string): string {
  if (path === "/") return `${APEX_ORIGIN}/`;
  return `${APEX_ORIGIN}${path}`;
}

const ROBOT_AGENTS = ["*", "GPTBot", "PerplexityBot", "ClaudeBot", "Google-Extended", "Bingbot"];

function robotGroup(agent: string): string {
  return [`User-agent: ${agent}`, "Allow: /", ""].join("\n");
}

export const SECURITY_TXT_EXPIRES = "2027-10-21T23:59:59.000Z";

export function renderSecurityTxt(): string {
  return [
    "Contact: mailto:hello@schedi.app",
    `Expires: ${SECURITY_TXT_EXPIRES}`,
    `Canonical: ${APEX_ORIGIN}/.well-known/security.txt`,
    "Preferred-Languages: en",
    "",
  ].join("\n");
}

export function renderRobots(): string {
  return [
    ...ROBOT_AGENTS.map(robotGroup),
    `Sitemap: ${APEX_ORIGIN}/sitemap.xml`,
    "",
  ].join("\n");
}

/** Non-production hosts. Production keeps renderRobots(). */
export function renderDisallowAllRobots(): string {
  return ["User-agent: *", "Disallow: /", ""].join("\n");
}

export function renderLlms(): string {
  const pages = publicPaths()
    .map((path) => `- ${APEX_ORIGIN}${path === "/" ? "/" : path}`)
    .join("\n");
  return [
    "# Schedi",
    "",
    "Schedi is booking software for a service business run by one owner. Clients book on a public page. The owner manages the roster, services, prices, durations, weekly hours, and time off from a back office. It is built around one owner's schedule, not a team's.",
    "",
    "Plans (USD, billed monthly):",
    "- Free: $0. One service, up to 5 bookings a week (Monday through Sunday), pay at the appointment, instant confirmation, and a Schedi badge on the booking page. No repeating appointments, no accept or deny, and no sending invoices.",
    "- Starter: $29 a month. Unlimited services and bookings. Cash App, Venmo, Zelle, PayPal, or pay at the appointment. Accept or deny each request. Starter does not include card checkout, repeating appointments, or sending invoices.",
    "- Pro: $49 a month. Everything in Starter, plus repeating appointments weekly, biweekly, or monthly, card checkout (Stripe), and appointment deposits. Sending invoices with payment links is included. Card checkout stays off until Stripe card payments and payouts are active. The deposit stays off until you turn it on.",
    "- Charging a cancellation fee on a card is coming soon. Free and Starter only show the rule.",
    "",
    "Billing:",
    ...OWNER_SUBSCRIPTION_POLICY_TERMS.map((line) => `- ${line}`),
    "",
    "Schedi does not calculate drive time and does not manage multiple cleaners or crews.",
    "",
    "Prices checked December 2, 2026, on each vendor's public pricing page.",
    "",
    "Pages:",
    pages,
    "",
    "Questions with a published answer on https://schedi.app/pricing and https://schedi.app/help:",
    "- How much does Schedi cost?",
    "- What do I get on the Free plan?",
    "- What does the Starter plan add?",
    "- What does the Pro plan add?",
    "- What payment methods can my clients use?",
    "- Can I approve or decline bookings before they're confirmed?",
    "- Can clients book repeating appointments?",
    "- Can I send invoices to clients?",
    "- Is there a contract, and what are the cancellation and refund terms?",
    "- Who is Schedi for?",
    "",
  ].join("\n");
}

export function renderSitemap(): string {
  const urls = publicPaths().map((path) => {
    const loc = escapeHtml(canonicalUrl(path));
    return `  <url><loc>${loc}</loc></url>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

// Theme toggle for marketing pages. Served as an external file (CSP: script-src 'self').
// Shares the app's localStorage key "schedi.theme" so the choice carries into the portal.
export const THEME_SCRIPT_PATH = "/marketing-theme.js";
export const MOTION_SCRIPT_PATH = "/schedi-motion.js";
export const REPORT_CHARTS_PATH = "/report-charts.js";
export const TIPS_SUBSCRIBE_SCRIPT_PATH = "/tips-subscribe.js";
export function renderMarketingTheme(): string {
  return `(function(){
var d=document.documentElement,K="schedi.theme";
function stored(){try{var v=localStorage.getItem(K);return v==="light"||v==="dark"?v:null;}catch(e){return null;}}
function sys(){try{return window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";}catch(e){return "dark";}}
function apply(m){d.setAttribute("data-theme",m);d.classList.add("theme-js");
var c=m==="light"?"#f8fafc":"#06080d";var ms=document.querySelectorAll('meta[name="theme-color"]');for(var i=0;i<ms.length;i++)ms[i].setAttribute("content",c);
var bs=document.querySelectorAll(".theme-btn");for(var j=0;j<bs.length;j++){var b=bs[j],t=m==="light"?"Switch to dark theme":"Switch to light theme";b.title=t;b.setAttribute("aria-label",t);var l=b.querySelector(".theme-btn-label");if(l)l.textContent=m==="light"?"Dark":"Light";}}
apply(stored()||sys());
function wire(){apply(d.getAttribute("data-theme")||"dark");var bs=document.querySelectorAll(".theme-btn");for(var i=0;i<bs.length;i++)bs[i].addEventListener("click",function(){var n=d.getAttribute("data-theme")==="light"?"dark":"light";try{localStorage.setItem(K,n);}catch(e){}apply(n);});wireNav();}
function wireNav(){
var header=document.querySelector(".site-header"),button=document.querySelector(".nav-toggle"),nav=document.getElementById("site-nav");
if(!header||!button||!nav)return;
function setOpen(open){
header.classList.toggle("is-open",!!open);
button.setAttribute("aria-expanded",open?"true":"false");
button.setAttribute("aria-label",open?"Close menu":"Open menu");
if(open){var first=nav.querySelector("a,button");if(first)first.focus();}
else if(document.activeElement&&nav.contains(document.activeElement))button.focus();
}
button.addEventListener("click",function(){setOpen(!header.classList.contains("is-open"));});
nav.addEventListener("click",function(event){var node=event.target;if(node&&node.closest&&node.closest("a"))setOpen(false);});
document.addEventListener("keydown",function(event){if(event.key==="Escape"&&header.classList.contains("is-open"))setOpen(false);});
document.addEventListener("click",function(event){if(!header.classList.contains("is-open")||header.contains(event.target))return;setOpen(false);});
var backdrop=header.querySelector(".nav-backdrop");
if(backdrop)backdrop.addEventListener("click",function(){setOpen(false);});
var compact=window.matchMedia&&window.matchMedia("(max-width:900px)");
function closeIfDesktop(){if(!compact||compact.matches)return;setOpen(false);}
window.addEventListener("resize",closeIfDesktop);
if(compact&&compact.addEventListener)compact.addEventListener("change",closeIfDesktop);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",wire);else wire();
})();
`;
}

export function renderMarketingBoot(): string {
  // Intentionally a no-op: "/" must stay on the landing page for everyone.
  // Logged-in owners reach the portal via Log in (/login).
  return `/* no-op */\n`;
}

function monthlyOffer(name: string, price: string, description?: string): Record<string, unknown> {
  const offer: Record<string, unknown> = {
    "@type": "Offer",
    name,
    price,
    priceCurrency: "USD",
    priceSpecification: {
      "@type": "UnitPriceSpecification",
      price,
      priceCurrency: "USD",
      billingDuration: 1,
      unitCode: "MON",
      unitText: "month",
    },
  };
  if (description) offer.description = description;
  return offer;
}

export function bingVerificationMeta(token: string | undefined): string {
  const value = String(token || "").trim();
  if (!/^[A-Za-z0-9._-]{8,128}$/.test(value)) return "";
  return `<meta name="msvalidate.01" content="${escapeHtml(value)}">`;
}

function jsonLd(page: MarketingPage): string {
  const graph: Record<string, unknown>[] = [];
  if (page.faqs.length) {
    graph.push({
      "@type": "FAQPage",
      mainEntity: page.faqs.map((faq) => ({
        "@type": "Question",
        name: faq.question,
        acceptedAnswer: { "@type": "Answer", text: faq.answer },
      })),
    });
  }
  if (page.softwareJsonLd) {
    graph.push({
      "@type": "Organization",
      name: "Schedi",
      url: `${APEX_ORIGIN}/`,
      logo: `${APEX_ORIGIN}/assets/logo-dark.svg`,
      email: "hello@schedi.app",
      sameAs: ["https://www.instagram.com/schediapp/"],
    });
    graph.push({
      "@type": "SoftwareApplication",
      name: "Schedi",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      url: `${APEX_ORIGIN}/`,
      offers: [
        monthlyOffer("Free", "0"),
        monthlyOffer("Starter", "29", "Billed monthly"),
        monthlyOffer(
          "Pro",
          "49",
          "Billed monthly. Adds repeating appointments, card checkout (Stripe), appointment deposits, and sending invoices with payment links. Charging a cancellation fee on a card is coming soon.",
        ),
      ],
    });
  }
  if (!graph.length) return "";
  const payload = { "@context": "https://schema.org", "@graph": graph };
  return `<script type="application/ld+json">${JSON.stringify(payload).replace(/</g, "\\u003c")}</script>`;
}

const LOGIN_HREF = "/login";
export const OG_IMAGE = "https://schedi.app/assets/og/schedi-og.png";
const OG_IMAGE_ALT = "Schedi logo. Booking pages for service businesses.";

function icon(name: string): string {
  const paths: Record<string, string> = {
    link: '<path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="m9 16 2 2 4-4"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    wallet: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20"/><path d="M16 15h2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
    repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/><path d="m9 12 2 2 4-4"/>',
    login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="m10 17 5-5-5-5"/><path d="M15 12H3"/>',
    minus: '<path d="M5 12h14"/>',
  };
  return `<svg class="ico" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ""}</svg>`;
}

function siteHeader(signupHref = "/signup"): string {
  const signup = escapeHtml(signupHref);
  return `<header class="site-header">
  <div class="wrap bar">
    <a class="brand" href="/" aria-label="Schedi home">
      <img class="logo-dark" src="/assets/logo-dark.svg" alt="Schedi" width="120" height="32" loading="lazy" decoding="async">
      <img class="logo-light" src="/assets/logo-light.svg" alt="Schedi" width="120" height="32" loading="lazy" decoding="async">
    </a>
    <nav id="site-nav" class="nav" aria-label="Primary">
      <a class="nav-link" href="/features">Features</a>
      <a class="nav-link" href="/pricing">Pricing</a>
      <a class="nav-link" href="${MOBILE_PATH}">Mobile</a>
      <a class="nav-link nav-mobile-only" href="/demo">Demo</a>
      <a class="nav-link" href="/compare">Compare</a>
      <a class="nav-link" href="/help">Help</a>
      <button type="button" class="theme-btn" title="Switch theme" aria-label="Switch theme"><svg class="ico i-sun" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg><svg class="ico i-moon" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg><span class="theme-btn-label">Light</span></button>
      <a class="btn btn-ghost btn-sm login" href="${LOGIN_HREF}">${icon("login")}<span>Log in</span></a>
      <a class="btn btn-primary nav-mobile-only nav-menu-cta" href="${signup}">Start free</a>
    </nav>
    <a class="btn btn-primary btn-sm nav-cta" href="${signup}"><span class="hide-xs">Get started free</span><span class="show-xs">Sign up</span></a>
    <button type="button" class="nav-toggle" aria-expanded="false" aria-controls="site-nav" aria-label="Open menu"><svg class="nav-toggle-open" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg><svg class="nav-toggle-close" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
  </div>
  <button type="button" class="nav-backdrop" tabindex="-1" aria-label="Close menu"></button>
</header>`;
}

function footer(signupHref = "/signup"): string {
  const signup = escapeHtml(signupHref);
  const verticalLinks = VERTICALS.map(
    (item) => `<a href="${item.path}">${escapeHtml(item.label)}</a>`,
  ).join(" ");
  return `<footer class="site-footer">
  <div class="wrap">
    <div class="foot-top">
      <div>
        <img class="foot-logo logo-dark" src="/assets/logo-dark.svg" alt="Schedi" width="110" height="30" loading="lazy"><img class="foot-logo logo-light" src="/assets/logo-light.svg" alt="Schedi" width="110" height="30" loading="lazy">
        <p class="muted">Simple online booking for small service businesses.</p>
      </div>
      <nav aria-label="Schedi for">
        <p>Schedi for</p>
        ${verticalLinks}
      </nav>
      <nav aria-label="Site">
        <p>Schedi</p>
        <a href="/">Home</a>
        <a href="/features">Features</a>
        <a href="/pricing">Pricing</a>
        <a href="/compare">Compare</a>
        <a href="/help">Help</a>
        <a href="${signup}">Sign up</a>
        <a href="/demo">Sample booking page</a>
        <a href="/mobile">Mobile services</a>
        <a href="${LOGIN_HREF}">Log in</a>
        <a href="/terms">Terms of Service</a>
        <a href="/privacy">Privacy Policy</a>
        <a href="https://www.instagram.com/schediapp/" rel="noopener noreferrer">Instagram</a>
      </nav>
    </div>
    <p class="muted small">&copy; Schedi. Made for barbers, salons, cleaners, and other service businesses run by one owner.</p>
  </div>
</footer>`;
}

function faqHtml(page: MarketingPage): string {
  if (!page.faqs.length) return "";
  const items = page.faqs
    .map(
      (faq) =>
        `<details class="faq"><summary><h3>${escapeHtml(faq.question)}</h3></summary><p>${escapeHtml(faq.answer)}</p></details>`,
    )
    .join("");
  return `<section class="faqs"><h2>Questions</h2>${items}</section>`;
}

type PlanKey = "free" | "starter" | "pro";
const PLANS: { key: PlanKey; name: string; blurb: string; cta: string; popular?: boolean }[] = [
  { key: "free", name: "Free", blurb: "Try Schedi with one service and get your link today.", cta: "Start free" },
  { key: "starter", name: "Starter", blurb: "No more 5-bookings-a-week cap. Unlimited services and bookings, approve each request, and get paid by Cash App, Venmo, Zelle, or PayPal.", cta: "Choose Starter" },
  { key: "pro", name: "Pro", blurb: "Repeating visits, card checkout, invoices, and appointment deposits for one owner.", cta: "Choose Pro", popular: true },
];

export function planCardsHtml(options?: { feeNote?: boolean }): string {
  const price = PLAN_COMPARE_ROWS[0];
  const rows = PLAN_COMPARE_ROWS.slice(1);
  const cards = PLANS.map((plan) => {
    const items = rows
      .map((row) => {
        const raw = row[plan.key];
        const v = marketingPlanValue(row, raw);
        const label = escapeHtml(row.label);
        if (row.comingSoon && v === "Coming soon") {
          return `<li class="soon"><span>${label}: <strong>Coming soon</strong></span></li>`;
        }
        if (row.comingSoon) {
          if (v === "No") return `<li class="off">${icon("minus")}<span>${label}</span></li>`;
          return `<li><span>${label}: <strong>${escapeHtml(v)}</strong></span></li>`;
        }
        if (v === "No") return `<li class="off">${icon("minus")}<span>${label}</span></li>`;
        if (v === "Yes") return `<li>${icon("check")}<span>${label}</span></li>`;
        return `<li>${icon("check")}<span>${label}: <strong>${escapeHtml(v)}</strong></span></li>`;
      })
      .join("");
    const amount = escapeHtml(price[plan.key]);
    return `<article class="plan${plan.popular ? " popular" : ""}" aria-label="${plan.name} plan">
      ${plan.popular ? '<p class="badge">Most popular</p>' : ""}
      <h3>${plan.name}</h3>
      <p class="price"><span class="amt">${amount}</span><span class="per">${plan.key === "free" ? "forever" : "/ month"}</span></p>
      <p class="blurb">${escapeHtml(plan.blurb)}</p>
      <a class="btn ${plan.popular ? "btn-primary" : "btn-ghost"} btn-block" href="/signup">${plan.cta}</a>
      <ul class="feat">${items}</ul>
    </article>`;
  }).join("\n");
  const feeNote = options?.feeNote
    ? `<p class="fee-note">No commission or per-booking fees. Just a flat monthly price. Stripe's standard card processing applies when you take card payments.</p>`
    : "";
  return `<div class="plans">${cards}</div>
  ${feeNote}
  <p class="muted center small">Monthly prices. Upgrade, switch, or stay on Free anytime from your Business Portal. Nothing is charged until checkout finishes. On Pro, card checkout stays off until Stripe card payments and payouts are active, and the deposit stays off until you turn it on. Charging a cancellation fee on a card is coming soon.</p>`;
}

const FEATURES: { icon: string; title: string; text: string }[] = [
  { icon: "link", title: "One link for everything", text: "Share schedi.app/your-business in a bio, text, or QR." },
  { icon: "calendar", title: "Open times, always current", text: "Clients only see times you're free." },
  { icon: "bell", title: "Reminder emails", text: "A morning-of email, not a text." },
  { icon: "wallet", title: "Get paid your way", text: "Pay in person, or with Cash App, Venmo, Zelle, or PayPal." },
  { icon: "repeat", title: "Repeating visits", text: "Weekly, biweekly, or monthly booking on Pro." },
  { icon: "shield", title: "You stay in control", text: "Accept or decline requests on Starter and Pro." },
];

function phoneMock(): string {
  return `<div class="mock" aria-hidden="true">
    <div class="phone">
      <div class="ph-top"><span class="dot"></span><span class="ph-title">Fresh Cuts Studio</span></div>
      <p class="ph-label">Choose a service</p>
      <div class="ph-svc active"><span>Classic cut</span><span>45 min</span></div>
      <div class="ph-svc"><span>Beard trim</span><span>20 min</span></div>
      <p class="ph-label">Pick a time</p>
      <div class="ph-times"><span>9:00</span><span class="on">10:30</span><span>1:15</span><span>3:00</span></div>
      <div class="ph-btn">Book appointment</div>
    </div>
    <div class="toast">${icon("check")}<div><strong>New booking</strong><span>Tue 10:30 · Classic cut</span></div></div>
  </div>`;
}

function homeSections(page: MarketingPage): string {
  const features = FEATURES.map(
    (f) => `<div class="card feature"><span class="ico-wrap">${icon(f.icon)}</span><h3>${f.title}</h3><p>${f.text}</p></div>`,
  ).join("");
  return `<section class="hero-sec">
    <div class="wrap hero-grid">
      <div class="hero-copy">
        <p class="eyebrow">${icon("calendar")}<span>Online booking for service businesses</span></p>
        <h1>${escapeHtml(page.h1)}</h1>
        <p class="lede">${escapeHtml(page.lede || "")}</p>
        <div class="ctas">
          <a class="btn btn-primary btn-lg" href="/signup">Create your booking page</a>
          <a class="btn btn-ghost btn-lg" href="/demo">See a sample booking page</a>
          <a class="btn btn-ghost btn-lg" href="/pricing">See pricing</a>
        </div>
        <ul class="trust">
          <li>${icon("check")}Free plan, $0</li>
          <li>${icon("check")}Set up in minutes</li>
          <li>${icon("check")}Works on any phone</li>
        </ul>
        <p class="hero-fee">No commission or per-booking fees — just a flat monthly price. $0 per-booking commission. Start free, upgrade anytime ($29 Starter / $49 Pro). Stripe's standard card processing applies when you take card payments.</p>
      </div>
      ${phoneMock()}
    </div>
  </section>
  <section class="sec mobile-strip" aria-labelledby="mobile-callout-title">
    <div class="wrap">
      <div class="band">
        <div>
          <p class="kicker">On the road</p>
          <h2 id="mobile-callout-title">Mobile &amp; on-the-road pros</h2>
          <p>Drive to clients? Mobile detailers, house cleaners, mobile pet groomers, handymen, and notaries can take day-and-window requests on a Schedi page.</p>
        </div>
        <div class="ctas">
          <a class="btn btn-primary" href="${MOBILE_PATH}">See mobile scheduling</a>
          <a class="btn btn-ghost" href="${MOBILE_DEMO_HREF}">Try the mobile demo</a>
        </div>
      </div>
    </div>
  </section>
  <section class="sec">
    <div class="wrap">
      <p class="kicker">Why Schedi</p>
      <h2 class="sec-title">Everything you need to fill your calendar</h2>
      <div class="grid3">${features}</div>
    </div>
  </section>
  <section class="sec alt">
    <div class="wrap">
      <p class="kicker">How it works</p>
      <h2 class="sec-title">Up and running in three steps</h2>
      <ol class="steps">
        <li class="card"><span class="num">1</span><h3>Create your page</h3><p>Sign up free. Get schedi.app/your-business.</p></li>
        <li class="card"><span class="num">2</span><h3>Add services and hours</h3><p>List services, duration, and hours.</p></li>
        <li class="card"><span class="num">3</span><h3>Share your link</h3><p>Clients pick a time. You see it in your portal.</p></li>
      </ol>
    </div>
  </section>
  <section class="sec" id="plans">
    <div class="wrap">
      <p class="kicker">Pricing</p>
      <h2 class="sec-title">Start free. Upgrade when you're ready.</h2>
      ${planCompareTableHtml({ proHighlight: true })}
      <div class="ctas plan-ctas">
        <a class="btn btn-ghost" href="/signup">Start free</a>
        <a class="btn btn-ghost" href="/signup">Choose Starter</a>
        <a class="btn btn-primary" href="/signup">Choose Pro</a>
      </div>
      <p class="fee-note">No commission or per-booking fees. Flat monthly price. Stripe's standard processing applies to card payments. Nothing is charged until checkout finishes. On Pro, card checkout stays off until Stripe payments and payouts are active; the deposit stays off until you turn it on. Charging a cancellation fee on a card is coming soon.</p>
      <p class="center"><a href="/compare">Compare every feature &rarr;</a></p>
    </div>
  </section>`;
}

function pricingSections(page: MarketingPage): string {
  return `<section class="hero-sec slim">
    <div class="wrap center">
      <p class="eyebrow">${icon("wallet")}<span>Pricing</span></p>
      <h1>${escapeHtml(page.h1)}</h1>
      <p class="lede">${escapeHtml(page.lede || "")}</p>
    </div>
  </section>
  <section class="sec tight">
    <div class="wrap">${planCardsHtml({ feeNote: true })}</div>
  </section>`;
}

function demoSections(page: MarketingPage): string {
  return `<section class="hero-sec slim">
    <div class="wrap">
      <p class="eyebrow">${icon("calendar")}<span>Sample booking page</span></p>
      <h1>${escapeHtml(page.h1)}</h1>
      <p class="lede" id="demo-lede">${escapeHtml(page.lede || "")}</p>
      ${page.bodyHtml}
    </div>
  </section>`;
}

function mobileSections(page: MarketingPage): string {
  const signup = escapeHtml(page.signupHref || "/signup?ref=mobile");
  return `<section class="hero-sec">
    <div class="wrap">
      <p class="eyebrow">${icon("calendar")}<span>For mobile service businesses</span></p>
      <h1>${escapeHtml(page.h1)}</h1>
      <p class="lede">${escapeHtml(page.lede || "")}</p>
      <div class="ctas">
        <a class="btn btn-primary btn-lg" href="/demo?mode=mobile">Try the live mobile demo</a>
        <a class="btn btn-ghost btn-lg" href="${signup}">Start free</a>
      </div>
      <ul class="trust">
        <li>${icon("check")}No account needed for the demo</li>
        <li>${icon("check")}Daily Maps links on every plan</li>
        <li>${icon("check")}Free, $29, or $49 a month</li>
      </ul>
    </div>
  </section>`;
}

function tipsOptInCard(): string {
  return `<section class="sec tips-sec" aria-labelledby="tips-optin-title">
    <div class="wrap">
      <div class="card tips-card">
        <h2 id="tips-optin-title">Not ready to sign up yet? Get one short booking tip a week</h2>
        <form id="tips-form" class="tips-form" action="/api/tips/subscribe" method="post">
          <label class="tips-email">Email
            <input type="email" name="email" autocomplete="email" inputmode="email" required maxlength="254" placeholder="you@example.com">
          </label>
          <div class="tips-hp" aria-hidden="true">
            <label>Website
              <input type="text" name="website" tabindex="-1" autocomplete="off">
            </label>
          </div>
          <button type="submit" class="btn btn-primary">Send me tips</button>
        </form>
        <p class="muted small">From hello@schedi.app. Unsubscribe anytime.</p>
        <p class="tips-status" role="status" aria-live="polite"></p>
      </div>
    </div>
  </section>`;
}

export function renderTipsSubscribeScript(): string {
  return `(function(){
var form=document.getElementById("tips-form");
if(!form)return;
var status=form.parentNode&&form.parentNode.querySelector(".tips-status");
var button=form.querySelector('button[type="submit"]');
function show(text,kind){if(!status)return;status.textContent=text;status.className="tips-status"+(kind?" "+kind:"");}
form.addEventListener("submit",function(event){
event.preventDefault();
var emailInput=form.querySelector('input[name="email"]');
var trap=form.querySelector('input[name="website"]');
var email=emailInput&&emailInput.value?String(emailInput.value).trim():"";
if(button)button.disabled=true;
show("Sending…","");
fetch("/api/tips/subscribe",{
method:"POST",
headers:{"Content-Type":"application/json"},
body:JSON.stringify({email:email,website:trap&&trap.value?String(trap.value):""})
}).then(function(res){return res.json().then(function(body){return {ok:res.ok,body:body};}).catch(function(){return {ok:res.ok,body:null};});}).then(function(result){
if(result.ok&&result.body&&result.body.ok){show("You're on the list. Watch for a short tip from hello@schedi.app.","ok");form.reset();return;}
if(result.body&&result.body.error==="invalid_email"){show("Enter a valid email address.","err");return;}
if(result.body&&result.body.error==="rate_limited"){show("Please wait a minute and try again.","err");return;}
show("Could not save that email. Try again in a moment.","err");
}).catch(function(){show("Could not save that email. Try again in a moment.","err");}).then(function(){if(button)button.disabled=false;});
});
})();`;
}

function ctaBand(includeSample = false): string {
  const sample = includeSample
    ? `<a class="btn btn-ghost btn-lg" href="/demo">See a sample booking page</a>`
    : "";
  return `<section class="sec">
    <div class="wrap">
      <div class="band">
        <div><h2>Ready to stop booking by text?</h2><p>Create your free booking page in a few minutes.</p></div>
        <div class="ctas">
          <a class="btn btn-primary btn-lg" href="/signup">Get started free</a>
          ${sample}
          <a class="btn btn-ghost btn-lg" href="${LOGIN_HREF}">Log in</a>
        </div>
      </div>
    </div>
  </section>`;
}

const CSS = `
:root{color-scheme:dark;--bg:#06080d;--bg2:#0b111c;--card:#0f1724;--line:#1e293b;--text:#e2e8f0;--head:#f8fafc;--muted:#94a3b8;--brand:#10b981;--brand2:#34d399;--brand-ink:#04130d;--brand-soft:rgba(16,185,129,.12);--shadow:0 20px 50px -24px rgba(0,0,0,.7)}
@media (prefers-color-scheme:light){:root{color-scheme:light;--bg:#f8fafc;--bg2:#eef7f3;--card:#ffffff;--line:#e2e8f0;--text:#334155;--head:#0f172a;--muted:#64748b;--brand:#047857;--brand2:#065f46;--brand-ink:#ffffff;--brand-soft:rgba(16,185,129,.1);--shadow:0 20px 40px -24px rgba(15,23,42,.25)}}
:root[data-theme=light]{color-scheme:light;--bg:#f8fafc;--bg2:#eef7f3;--card:#ffffff;--line:#e2e8f0;--text:#334155;--head:#0f172a;--muted:#64748b;--brand:#047857;--brand2:#065f46;--brand-ink:#ffffff;--brand-soft:rgba(16,185,129,.1);--shadow:0 20px 40px -24px rgba(15,23,42,.25)}
:root[data-theme=dark]{color-scheme:dark;--bg:#06080d;--bg2:#0b111c;--card:#0f1724;--line:#1e293b;--text:#e2e8f0;--head:#f8fafc;--muted:#94a3b8;--brand:#10b981;--brand2:#34d399;--brand-ink:#04130d;--brand-soft:rgba(16,185,129,.12);--shadow:0 20px 50px -24px rgba(0,0,0,.7)}
.logo-light{display:none}
@media (prefers-color-scheme:light){.logo-dark{display:none}.logo-light{display:inline}}
:root[data-theme=dark] .logo-dark{display:inline}:root[data-theme=dark] .logo-light{display:none}
:root[data-theme=light] .logo-dark{display:none}:root[data-theme=light] .logo-light{display:inline}
.theme-btn{display:none;align-items:center;justify-content:center;gap:.35rem;padding:.375rem .7rem;min-height:2rem;border-radius:.75rem;font:inherit;font-size:.75rem;font-weight:700;line-height:1.2;cursor:pointer;transition:background-color .15s,color .15s,border-color .15s;background:#ffffff;color:#0f172a;border:1px solid #d7dee8;box-shadow:0 1px 2px rgba(15,23,42,.08)}
.theme-js .theme-btn{display:inline-flex}
.theme-btn:hover{background:#f4f7fb;border-color:#cbd5e1;color:#020617}
.theme-btn:focus-visible{outline:2px solid #10b981;outline-offset:2px}
.theme-btn .ico{width:.9rem;height:.9rem}.theme-btn .i-moon{display:none}
:root[data-theme=light] .theme-btn{background:#0f172a;color:#f1f5f9;border-color:#334155;box-shadow:none}
:root[data-theme=light] .theme-btn:hover{background:#1e293b;border-color:#475569;color:#fff}
:root[data-theme=light] .theme-btn .i-sun{display:none}:root[data-theme=light] .theme-btn .i-moon{display:inline}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--text);line-height:1.6;overflow-x:hidden}
a{color:var(--brand2)}
.skip{position:absolute;left:1rem;top:0;transform:translateY(-120%);z-index:40;padding:.65rem 1rem;border-radius:12px;background:var(--brand);color:var(--brand-ink);font-weight:800;text-decoration:none}
.skip:focus{transform:none;top:1rem;outline:3px solid var(--head);outline-offset:2px}
img{max-width:100%}
.wrap{width:min(1120px,calc(100% - 2.5rem));margin:0 auto}
h1,h2,h3{color:var(--head);letter-spacing:-.02em}
h1{font-size:clamp(2.1rem,5.4vw,3.6rem);line-height:1.08;margin:0 0 1rem;font-weight:800}
h2{font-size:clamp(1.5rem,3vw,2.1rem);line-height:1.2;margin:2rem 0 .75rem;font-weight:800}
h3{font-size:1.1rem;margin:1rem 0 .3rem;font-weight:700}
.muted{color:var(--muted)}.small{font-size:.875rem}.center{text-align:center}
.ico{width:1.15em;height:1.15em;flex:none}
.site-header{position:sticky;top:0;z-index:20;background:color-mix(in srgb,var(--bg) 82%,transparent);backdrop-filter:saturate(1.4) blur(12px);-webkit-backdrop-filter:saturate(1.4) blur(12px);border-bottom:1px solid var(--line)}
.bar{display:flex;justify-content:space-between;align-items:center;gap:.75rem;min-height:64px;position:relative;z-index:31}
.nav-backdrop{display:none;position:fixed;inset:0;z-index:25;border:0;padding:0;background:transparent;cursor:pointer}
.brand{display:flex;align-items:center;flex:none}.brand img{height:32px;width:auto;display:block}
.nav{display:flex;align-items:center;gap:.4rem;margin-left:auto}
.nav-cta{flex:none}
.nav a.nav-mobile-only{display:none}
.nav-toggle{display:none;align-items:center;justify-content:center;width:44px;height:44px;padding:0;border-radius:12px;border:1px solid var(--line);background:transparent;color:var(--head);cursor:pointer;flex:none}
.nav-toggle:hover{background:var(--brand-soft);border-color:var(--brand)}
.nav-toggle:focus-visible{outline:3px solid var(--brand2);outline-offset:2px}
.nav-toggle-close{display:none}
.site-header.is-open .nav-toggle-open{display:none}
.site-header.is-open .nav-toggle-close{display:block}
.nav-link{color:var(--text);text-decoration:none;font-weight:600;font-size:.95rem;padding:.5rem .7rem;border-radius:10px}
.nav-link:hover{background:var(--brand-soft);color:var(--head)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.45rem;font-weight:700;text-decoration:none;border-radius:12px;padding:.75rem 1.15rem;border:1px solid transparent;transition:transform .15s,background .15s,border-color .15s;white-space:nowrap;font-size:1rem}
.btn:hover{transform:translateY(-1px)}
.btn:focus-visible,.nav-link:focus-visible{outline:3px solid var(--brand2);outline-offset:2px}
.btn-primary{background:var(--brand);color:var(--brand-ink);box-shadow:0 10px 24px -12px rgba(16,185,129,.8)}
.btn-primary:hover{background:var(--brand2)}
.btn-ghost{background:transparent;color:var(--head);border-color:var(--line)}
.btn-ghost:hover{border-color:var(--brand);background:var(--brand-soft)}
.btn-sm{padding:.5rem .85rem;font-size:.9rem;border-radius:10px}
.btn-lg{padding:.9rem 1.4rem;font-size:1.05rem}
.btn-block{width:100%}
.show-xs{display:none}
.hero-sec{padding:4.5rem 0 3.5rem;background:radial-gradient(900px 420px at 85% -10%,rgba(16,185,129,.18),transparent 60%),radial-gradient(700px 380px at -10% 10%,rgba(56,189,248,.08),transparent 60%)}
.hero-sec.slim{padding:3.5rem 0 1.5rem}
.hero-sec.slim .wrap.center .lede{margin-left:auto;margin-right:auto}
.hero-fee{margin:1.15rem 0 0;max-width:36rem;color:var(--text);font-size:.98rem;line-height:1.5}
.mobile-strip{padding:1.5rem 0 0}
.mobile-strip .band{padding:1.35rem 1.4rem;gap:.85rem}
.mobile-strip h2{margin:.25rem 0 .4rem;font-size:1.35rem}
.mobile-strip p{margin:0;color:var(--muted);max-width:40rem}
.hero-grid{display:grid;grid-template-columns:1.1fr .9fr;gap:3rem;align-items:center}
.eyebrow{display:inline-flex;align-items:center;gap:.45rem;margin:0 0 1.1rem;padding:.35rem .8rem;border-radius:999px;background:var(--brand-soft);color:var(--brand2);font-weight:700;font-size:.85rem;border:1px solid color-mix(in srgb,var(--brand) 35%,transparent)}
.lede{font-size:clamp(1.05rem,1.6vw,1.2rem);color:var(--muted);max-width:36rem;margin:0 0 1.75rem}
.ctas{display:flex;flex-wrap:wrap;gap:.75rem}
.trust{list-style:none;padding:0;margin:1.5rem 0 0;display:flex;flex-wrap:wrap;gap:.5rem 1.25rem;color:var(--muted);font-size:.92rem}
.trust li{display:flex;align-items:center;gap:.35rem}.trust .ico{color:var(--brand2)}
.mock{position:relative;display:flex;justify-content:center}
.phone{width:min(300px,100%);background:var(--card);border:1px solid var(--line);border-radius:32px;padding:1.25rem 1.1rem 1.4rem;box-shadow:var(--shadow)}
.ph-top{display:flex;align-items:center;gap:.6rem;margin-bottom:1rem}
.dot{width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,var(--brand),#0ea5e9)}
.ph-title{font-weight:800;color:var(--head)}
.ph-label{font-size:.75rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:.8rem 0 .45rem}
.ph-svc{display:flex;justify-content:space-between;padding:.65rem .8rem;border:1px solid var(--line);border-radius:12px;margin-bottom:.45rem;font-size:.9rem}
.ph-svc span:last-child{color:var(--muted)}
.ph-svc.active{border-color:var(--brand);background:var(--brand-soft);color:var(--head);font-weight:600}
.ph-times{display:grid;grid-template-columns:repeat(4,1fr);gap:.4rem}
.ph-times span{text-align:center;padding:.5rem 0;border:1px solid var(--line);border-radius:10px;font-size:.85rem}
.ph-times .on{background:var(--brand);color:var(--brand-ink);border-color:var(--brand);font-weight:700}
.ph-btn{margin-top:1rem;text-align:center;background:var(--brand);color:var(--brand-ink);font-weight:800;padding:.75rem;border-radius:12px}
.toast{position:absolute;left:0;bottom:1.5rem;display:flex;gap:.6rem;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:.7rem .9rem;box-shadow:var(--shadow);font-size:.85rem}
.toast .ico{color:var(--brand-ink);background:var(--brand);border-radius:999px;padding:4px;width:26px;height:26px}
.toast strong{display:block;color:var(--head)}.toast span{color:var(--muted)}
.sec{padding:4rem 0}.sec.tight{padding:1rem 0 3rem}
.sec.alt{background:var(--bg2);border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.kicker{margin:0;color:var(--brand2);font-weight:800;text-transform:uppercase;letter-spacing:.08em;font-size:.8rem;text-align:center}
.sec-title{text-align:center;margin:.4rem auto 2.25rem;max-width:40rem}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:1.1rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:1.4rem}
.feature h3{margin-top:.9rem}.feature p,.steps p{margin:0;color:var(--muted)}
.ico-wrap{display:inline-flex;padding:.6rem;border-radius:12px;background:var(--brand-soft);color:var(--brand2)}
.steps{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(3,1fr);gap:1.1rem}
.num{display:inline-grid;place-items:center;width:36px;height:36px;border-radius:999px;background:var(--brand);color:var(--brand-ink);font-weight:800}
.plans{display:grid;grid-template-columns:repeat(3,1fr);gap:1.1rem;align-items:stretch;margin-bottom:1.25rem}
.fee-note{margin:-.15rem auto 1.15rem;max-width:42rem;text-align:center;color:var(--text);font-size:.98rem;line-height:1.5}
.plan{position:relative;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:1.6rem 1.4rem;display:flex;flex-direction:column}
.plan.popular{border:2px solid var(--brand);box-shadow:0 24px 60px -28px rgba(16,185,129,.55)}
.plan h3{margin:0;font-size:1.25rem}
.badge{position:absolute;top:-.8rem;left:50%;transform:translateX(-50%);margin:0;background:var(--brand);color:var(--brand-ink);font-weight:800;font-size:.75rem;padding:.25rem .75rem;border-radius:999px;white-space:nowrap}
.price{margin:.6rem 0 .3rem;display:flex;align-items:baseline;gap:.35rem}
.amt{font-size:2.6rem;font-weight:800;color:var(--head);letter-spacing:-.03em;line-height:1}
.per{color:var(--muted);font-weight:600}
.blurb{color:var(--muted);margin:0 0 1.2rem;min-height:3.2em}
.plan .btn-block{margin-top:auto}
.feat{list-style:none;padding:0;margin:1.3rem 0 0;display:grid;gap:.55rem;font-size:.93rem}
.feat li{display:flex;gap:.5rem;align-items:flex-start}
.feat li .ico{color:var(--brand2);margin-top:.15rem}
.feat li.off{color:var(--muted);opacity:.65}.feat li.off .ico{color:var(--muted)}
.band{display:flex;flex-direction:column;align-items:center;text-align:center;gap:1rem;padding:2.5rem 1.75rem;border-radius:24px;background:linear-gradient(135deg,rgba(16,185,129,.18),rgba(14,165,233,.08));border:1px solid color-mix(in srgb,var(--brand) 40%,transparent)}
.band h2,.band p{width:100%;max-width:36rem;margin:0}
.band p{color:var(--muted)}
.band .ctas{width:100%;justify-content:center}
#copy{max-width:760px;margin:0 auto;padding:1rem 0 2rem}
#copy section{margin-top:1.5rem}
#copy ol{padding-left:1.25rem}
.table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--line);border-radius:16px;margin:1.25rem 0;background:var(--card)}
.plan-table table{width:100%}
.plan-table th,.plan-table td{overflow-wrap:break-word}
.plan-table .col-pro{background:var(--brand-soft);color:var(--head)}
.plan-ctas{justify-content:center;margin:1.15rem 0 .35rem}
#copy:has(.compare-wrap){max-width:none}
#copy:has(.compare-wrap)>p,#copy:has(.compare-wrap)>ul,#copy:has(.compare-wrap)>ol,#copy:has(.compare-wrap)>h2{max-width:42rem}
.compare-wrap table{width:100%;min-width:69.25rem;table-layout:fixed;border-collapse:separate;border-spacing:0}
.compare-wrap th,.compare-wrap td{overflow-wrap:normal;word-break:normal;padding:.7rem .5rem}
.compare-wrap thead th:not(:first-child):not(.col-schedi){min-width:8.25rem}
.compare-wrap th[id]{scroll-margin-top:5.5rem}
.compare-wrap tbody th,.compare-wrap thead th:first-child{position:sticky;left:0;z-index:2;width:10.5rem;min-width:10.5rem;max-width:10.5rem;background:var(--card);box-shadow:1px 0 0 var(--line)}
.compare-wrap .col-schedi{position:sticky;left:10.5rem;z-index:2;width:9.25rem;min-width:9.25rem;max-width:9.25rem;background:color-mix(in srgb,var(--brand) 16%,var(--card));box-shadow:1px 0 0 var(--line)}
.compare-wrap thead th.col-schedi,.compare-wrap thead th:first-child{z-index:3}
.compare-wrap .mark{font-weight:800}
.compare-wrap .mark.yes{color:var(--brand2)}
.compare-wrap .mark.no{color:var(--muted)}
.compare-wrap .note-ref{font-weight:700;text-decoration:none}
.swipe-hint{display:none;margin:0 0 .35rem;text-align:center;color:var(--muted);font-size:.85rem}
#copy ul{padding-left:1.2rem}
#copy li{margin:.4rem 0}
#copy a,#copy li{overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse;font-size:.92rem}
caption{text-align:left;padding:1rem 1rem .25rem;font-weight:800;color:var(--head)}
th,td{border-bottom:1px solid var(--line);text-align:left;padding:.7rem .8rem;vertical-align:top}
tbody tr:last-child th,tbody tr:last-child td{border-bottom:0}
thead th{color:var(--muted);font-size:.8rem;text-transform:uppercase;letter-spacing:.05em}
tbody th{font-weight:600;color:var(--head)}
.faqs{margin-top:2rem}
.faq{border:1px solid var(--line);border-radius:14px;background:var(--card);padding:0 1.1rem;margin:.6rem 0}
.faq summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;gap:1rem}
.faq summary::-webkit-details-marker{display:none}
.faq summary::after{content:"+";font-size:1.4rem;color:var(--brand2);font-weight:700}
.faq[open] summary::after{content:"\\2212"}
.faq h3{margin:.9rem 0;font-size:1rem}
.faq p{margin:0 0 1rem;color:var(--muted)}
.plain{padding:2.5rem 0 1rem}
.demo-book{max-width:440px;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:1.25rem;box-shadow:var(--shadow)}
.demo-note{margin:0 0 1rem;color:var(--muted);font-size:.9rem}
.demo-biz{display:flex;align-items:center;gap:.75rem;margin-bottom:1rem}
.demo-biz-name{margin:0;font-weight:800;color:var(--head)}
.demo-biz p{margin:0}
.demo-steps{list-style:none;display:flex;gap:.4rem;padding:0;margin:0 0 1rem;font-size:.8rem;font-weight:700;color:var(--muted)}
.demo-steps li{padding:.3rem .55rem;border-radius:999px;border:1px solid var(--line)}
.demo-steps li[aria-current="step"]{background:var(--brand);color:var(--brand-ink);border-color:var(--brand)}
.demo-kicker{margin:0 0 .75rem;font-weight:800;color:var(--head)}
.demo-list{display:grid;gap:.5rem}
.demo-choice{display:grid;grid-template-columns:1fr auto;grid-template-areas:"name meta" "blurb blurb";gap:.15rem .75rem;width:100%;text-align:left;font:inherit;color:var(--text);background:transparent;border:1px solid var(--line);border-radius:14px;padding:.75rem .85rem;cursor:pointer}
.demo-choice:hover,.demo-choice:focus-visible{border-color:var(--brand);background:var(--brand-soft);outline:none}
.demo-choice-name{grid-area:name;font-weight:700;color:var(--head)}
.demo-choice-meta{grid-area:meta;color:var(--muted);font-size:.85rem}
.demo-choice-blurb{grid-area:blurb;color:var(--muted);font-size:.85rem}
.demo-days,.demo-times{display:flex;flex-wrap:wrap;gap:.4rem;margin:0 0 .85rem}
.demo-chip{font:inherit;font-size:.85rem;font-weight:700;color:var(--text);background:transparent;border:1px solid var(--line);border-radius:10px;padding:.5rem .7rem;cursor:pointer}
.demo-chip:hover,.demo-chip:focus-visible{border-color:var(--brand);outline:none}
.demo-chip.on{background:var(--brand);color:var(--brand-ink);border-color:var(--brand)}
.demo-empty{margin:0 0 .85rem;color:var(--muted);font-size:.9rem}
.demo-summary{margin:0 0 .75rem;padding:.85rem;border:1px solid var(--line);border-radius:14px;background:var(--brand-soft);color:var(--head)}
.demo-book .ctas{margin-top:.5rem}
.demo-book p{margin:.4rem 0 .75rem}
.demo-shell{max-width:760px}
.demo-modes,.demo-views{display:flex;flex-wrap:wrap;gap:.4rem;margin:0 0 1rem}
.demo-mode{font:inherit;font-size:.85rem;font-weight:700;line-height:1.3;color:var(--text);background:transparent;border:1px solid var(--line);border-radius:999px;padding:.45rem .8rem;text-decoration:none;cursor:pointer;text-align:center}
.demo-mode:hover,.demo-mode:focus-visible{border-color:var(--brand);background:var(--brand-soft);outline:none;color:var(--head)}
.demo-mode[aria-selected="true"]{background:var(--brand);color:var(--brand-ink);border-color:var(--brand)}
#demo-standard[hidden],#demo-mobile[hidden]{display:none !important}
.demo-route{max-width:760px;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:1.25rem;box-shadow:var(--shadow)}
.demo-route p{margin:.35rem 0}
.demo-views{margin-bottom:.85rem}
.demo-home{margin:.2rem 0 .85rem;color:var(--muted);font-size:.85rem}
.demo-agenda{display:grid;grid-template-columns:1fr 1fr;gap:.85rem 1rem;margin-top:.25rem}
.demo-day{min-width:0}
.demo-day-title{margin:0;font-size:1rem}
.demo-day-sub{margin:0 0 .35rem;color:var(--muted);font-size:.8rem;font-weight:700}
.demo-stop{display:grid;grid-template-columns:5.4rem minmax(0,1fr);gap:.1rem .7rem;padding:.7rem 0;border-top:1px solid var(--line)}
.demo-stop.is-new,.demo-stop.is-moved{background:var(--brand-soft);border:1px solid var(--brand);border-radius:14px;padding:.7rem;margin-top:.45rem}
.demo-stop-time{margin:0;font-weight:800;color:var(--head)}
.demo-stop-body{min-width:0}
.demo-stop-name{margin:0;font-weight:800;color:var(--head)}
.demo-stop-meta,.demo-stop-addr,.demo-pending-note{margin:0;color:var(--muted);font-size:.85rem;overflow-wrap:anywhere}
.demo-stop-flag{margin:.2rem 0 0;color:var(--brand2);font-size:.75rem;font-weight:800}
.demo-stop-actions{margin-top:.4rem}
.demo-pin{display:inline-block;margin-left:.35rem;padding:.08rem .4rem;border-radius:999px;border:1px solid var(--line);color:var(--muted);font-size:.68rem;font-weight:800;letter-spacing:.04em;text-transform:uppercase;vertical-align:middle}
.demo-reschedule{font:inherit;font-size:.78rem;font-weight:800;color:var(--head);background:transparent;border:1px solid var(--line);border-radius:10px;padding:.45rem .7rem;min-height:2.5rem;cursor:pointer}
.demo-reschedule:hover,.demo-reschedule:focus-visible{border-color:var(--brand);background:var(--brand-soft);outline:none}
.demo-request{border:1px solid #d97706;border-radius:16px;padding:.85rem .9rem;margin:0 0 .9rem;background:color-mix(in srgb,#d97706 10%,var(--card))}
.demo-request .demo-kicker,.demo-reshuffle-card .demo-kicker{margin-bottom:.35rem}
.demo-reshuffle-card{border:1px solid var(--brand);border-radius:16px;padding:.85rem .9rem;margin:0 0 .9rem;background:var(--brand-soft)}
.demo-actions{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.75rem}
.demo-route-kicker{margin:.75rem 0 .4rem;font-size:.72rem;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:var(--muted)}
.demo-route-links{display:flex;flex-wrap:wrap;gap:.4rem;margin:0 0 .35rem}
.demo-route-links a{flex:1 1 11rem;min-width:0;text-align:center;text-decoration:none;font-size:.8rem;font-weight:700;line-height:1.35;padding:.55rem .7rem;border-radius:12px;border:1px solid var(--line);color:var(--head);background:transparent;overflow-wrap:anywhere}
.demo-route-links a:hover,.demo-route-links a:focus-visible{border-color:var(--brand);background:var(--brand-soft);outline:none}
.demo-banner{margin:0 0 .85rem;padding:.75rem .85rem;border-radius:14px;background:var(--brand-soft);border:1px solid var(--brand);color:var(--head);font-weight:800}
.demo-choice.on{border-color:var(--brand);background:var(--brand-soft)}
.demo-fit-kicker{margin:0 0 .45rem;font-size:.72rem;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--brand2)}
.demo-fit-list{display:grid;gap:.4rem;margin:0 0 .55rem}
.demo-fit{display:block;width:100%;text-align:left;font:inherit;color:var(--text);background:transparent;border:1px solid var(--line);border-radius:14px;padding:.65rem .75rem;cursor:pointer;overflow-wrap:anywhere}
.demo-fit:hover,.demo-fit:focus-visible{border-color:var(--brand);outline:none}
.demo-fit.on{border-color:var(--brand);background:var(--brand-soft)}
.demo-fit-title{display:block;font-weight:800;color:var(--head)}
.demo-fit-summary{display:block;margin-top:.15rem;color:var(--muted);font-size:.8rem;font-weight:600}
.demo-fit-note{margin:0 0 .75rem;color:var(--muted);font-size:.8rem}
.demo-duration{margin:0 0 .75rem;font-weight:800;color:var(--brand2);font-size:.85rem}
.demo-check-route{display:block;width:100%;margin:.15rem 0 .35rem;font:inherit;font-size:.82rem;font-weight:800;color:var(--brand2);background:transparent;border:1px solid var(--line);border-radius:12px;padding:.6rem .75rem;cursor:pointer}
.demo-check-route:hover,.demo-check-route:focus-visible{border-color:var(--brand);background:var(--brand-soft);outline:none}
.demo-review{width:100%;border-collapse:collapse;margin:0 0 .55rem;font-size:.82rem}
.demo-review th,.demo-review td{padding:.4rem .35rem .4rem 0;text-align:left;vertical-align:top;overflow-wrap:anywhere}
.demo-review th{color:var(--muted);font-size:.72rem;font-weight:800;letter-spacing:.04em;text-transform:uppercase}
.demo-review td:last-child,.demo-review th:last-child{text-align:right}
.demo-drive-save{margin:0 0 .75rem;font-weight:800;color:var(--head)}
.demo-move,.demo-pin-note{margin:0 0 .55rem;padding:.55rem .65rem;border:1px solid var(--line);border-radius:12px}
.demo-move-name{margin:0;font-weight:800;color:var(--head)}
.demo-move-times{margin:.15rem 0 0;color:var(--muted);font-size:.82rem}
.demo-move-times strong{color:var(--brand2)}
.demo-move-window{margin:.2rem 0 0;color:var(--brand2);font-size:.78rem;font-weight:800}
.demo-modal{position:fixed;inset:0;z-index:40;display:flex;align-items:center;justify-content:center;padding:.75rem;overflow:auto;background:color-mix(in srgb,var(--bg) 72%,transparent)}
.demo-modal-review{z-index:45}
.demo-modal-card{width:min(28rem,100%);margin:0 auto;background:var(--card);border:1px solid var(--line);border-radius:24px;padding:1.15rem;box-shadow:var(--shadow);min-width:0;display:flex;flex-direction:column;max-height:calc(100dvh - 1.5rem);overflow:hidden}
.demo-modal-review .demo-modal-card{width:min(32rem,100%)}
.demo-modal-scroll{overflow:auto;min-height:0;padding-right:.15rem}
.demo-modal-actions{flex:none;margin-top:.75rem}
.demo-modal-card h3{margin:0;font-size:1.15rem}
.demo-modal-head{display:flex;justify-content:space-between;align-items:flex-start;gap:.75rem;margin-bottom:.35rem}
.demo-modal-x{font:inherit;font-weight:700;line-height:1;width:2.25rem;height:2.25rem;border-radius:12px;border:1px solid var(--line);background:transparent;color:var(--head);cursor:pointer;flex:none}
.demo-modal-x:hover,.demo-modal-x:focus-visible{border-color:var(--brand);outline:none}
.demo-field{display:block;min-width:0;margin:0 0 .7rem;font-size:.8rem;font-weight:700;color:var(--muted)}
.demo-field input,.demo-field textarea{display:block;width:100%;max-width:100%;min-width:0;margin-top:.3rem;font:inherit;font-weight:600;color:var(--head);background:transparent;border:1px solid var(--line);border-radius:12px;padding:.55rem .7rem}
.demo-field-row{display:grid;grid-template-columns:1fr 1fr;gap:.6rem;min-width:0}
.demo-error{margin:0 0 .65rem;color:#d97706;font-size:.85rem;font-weight:800}
.demo-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.75rem;margin-top:.85rem}
.demo-reset{margin:0;padding:0;background:none;border:0;color:var(--muted);font:inherit;font-size:.8rem;font-weight:700;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.demo-reset:hover,.demo-reset:focus-visible{color:var(--head);outline:none}
.demo-address{margin-top:.35rem}
@media (max-width:720px){
  .demo-agenda{grid-template-columns:1fr}
  .demo-route{padding:1rem}
  .demo-modal{padding:.75rem}
  .demo-field-row{grid-template-columns:1fr}
  .demo-stop{grid-template-columns:4.6rem minmax(0,1fr);gap:.1rem .5rem}
}
.hero{width:min(100%,640px);height:auto;border-radius:16px;margin:0 0 1.25rem}
figure{margin:0 0 1rem}
figure img,figure video{max-width:100%;height:auto;border-radius:12px}
.walkthrough{display:grid;grid-template-columns:1.25fr .75fr;gap:1.5rem;align-items:start}
.walkthrough-video{width:100%;height:auto;border-radius:16px;background:#020617;border:1px solid var(--line);display:block}
.walkthrough-copy h3{margin-top:0}
.walkthrough-copy p{margin:0 0 1rem}
.walkthrough-copy .ctas{margin-top:.25rem}
@media (max-width:900px){.walkthrough{grid-template-columns:1fr}}
.help-clip-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:1rem;align-items:start}
.help-clip-grid figure{margin:0;padding:.65rem;border:1px solid var(--line);border-radius:16px;background:var(--card);box-shadow:var(--shadow)}
.schedi-help-video-frame{position:relative;width:100%;aspect-ratio:9/16;background:#020617;border-radius:12px;overflow:hidden;border:1px solid color-mix(in srgb,var(--brand) 28%,var(--line))}
.help-clip-grid video{position:absolute;inset:0;width:100%;height:100%;border:0;display:block;object-fit:contain;background:#020617}
.help-clip-grid figcaption{margin-top:.55rem;font-size:.86rem;color:var(--muted)}
.help-clip-grid figcaption strong{color:var(--head)}
.site-footer{border-top:1px solid var(--line);padding:3rem 0 2.5rem;color:var(--muted);margin-top:2rem}
.foot-top{display:grid;grid-template-columns:1.2fr 1fr 1fr;gap:2rem;margin-bottom:1.5rem}
.foot-logo{height:30px;width:auto}
.site-footer nav{display:flex;flex-direction:column;gap:.45rem}
.site-footer nav p{margin:0 0 .25rem;font-weight:800;color:var(--head)}
.site-footer a{color:var(--muted);text-decoration:none}.site-footer a:hover{color:var(--brand2)}
.tips-sec{padding-top:0}
.tips-card{max-width:40rem;margin:0 auto;padding:1.4rem 1.35rem 1.2rem}
.tips-card h2{margin:0 0 .9rem;font-size:clamp(1.2rem,2.4vw,1.55rem)}
.tips-form{display:flex;flex-wrap:wrap;gap:.7rem;align-items:flex-end;position:relative}
.tips-email{display:flex;flex-direction:column;gap:.35rem;flex:1 1 16rem;font-size:.85rem;font-weight:700;color:var(--head)}
.tips-email input{font:inherit;font-weight:500;padding:.75rem .85rem;border-radius:12px;border:1px solid var(--line);background:var(--bg);color:var(--text)}
.tips-email input:focus-visible{outline:3px solid var(--brand2);outline-offset:2px}
.tips-hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
.tips-status{min-height:1.3rem;margin:.55rem 0 0;font-size:.9rem}
.tips-status.ok{color:var(--brand2);font-weight:700}
.tips-status.err{color:#f59e0b;font-weight:700}
@media (max-width:900px){.hero-grid{grid-template-columns:1fr;gap:2.5rem}.grid3,.steps{grid-template-columns:1fr 1fr}.plans{grid-template-columns:1fr;max-width:460px;margin-left:auto;margin-right:auto}.plan.popular{order:-1}.blurb{min-height:0}.foot-top{grid-template-columns:1fr 1fr}.foot-top>div:first-child{grid-column:1/-1}.bar{gap:.5rem}.nav{display:none;position:absolute;z-index:30;top:100%;left:0;right:0;margin:0;flex-direction:column;align-items:stretch;gap:.15rem;padding:.65rem 1rem 1rem;background:var(--bg);border-bottom:1px solid var(--line);box-shadow:var(--shadow)}.site-header.is-open .nav{display:flex}.site-header.is-open .nav-backdrop{display:block}.nav-link{display:flex;align-items:center;min-height:44px;padding:.8rem .7rem}.nav .theme-btn,.nav .login{align-self:stretch;justify-content:flex-start;min-height:44px;width:100%}.nav .theme-btn-label{display:inline}.nav-cta{margin-left:auto;min-height:44px}.nav-toggle{display:inline-flex}.nav a.nav-mobile-only{display:flex}.nav-menu-cta{justify-content:center;min-height:44px;margin-top:.35rem}}
@media (max-width:800px){.swipe-hint{display:block}.compare-wrap{max-height:72vh;overflow:auto}.compare-wrap thead th{position:sticky;top:0;z-index:3;background:var(--card)}.compare-wrap thead th:first-child,.compare-wrap thead th.col-schedi{z-index:4;background:var(--card)}.compare-wrap thead th.col-schedi{background:color-mix(in srgb,var(--brand) 16%,var(--card))}}
@media (max-width:640px){.wrap{width:calc(100% - 2rem)}.hero-sec{padding:2.5rem 0 2.5rem}.grid3,.steps{grid-template-columns:1fr}.ctas .btn{flex:1 1 100%}.sec{padding:3rem 0}.band{padding:1.5rem}.band .ctas{flex-direction:column;align-items:stretch}.band .ctas .btn{width:100%}.tips-form .btn{width:100%}.toast{left:.25rem;bottom:.5rem}th,td{padding:.55rem .5rem}table{font-size:.82rem}.plan-table thead th{letter-spacing:0}.plan-table th,.plan-table td{padding:.5rem .3rem}}
@media (max-width:400px){.theme-btn{padding:.375rem .5rem}.theme-btn-label{display:none}.nav .theme-btn-label{display:inline}.hide-xs{display:none}.show-xs{display:inline}.brand img{height:28px}.btn-sm{padding:.48rem .7rem;font-size:.86rem}.login .ico{display:none}.bar{gap:.4rem}}
`;

export function renderMarketingPage(
  page: MarketingPage,
  bingToken?: string,
  options?: { robots?: string },
): string {
  const canonical = page.canonicalUrl || canonicalUrl(page.path);
  const robots =
    options?.robots ?? (page.listing === "scaffold" ? "noindex, follow" : "index, follow");
  const title = escapeHtml(page.title);
  const description = escapeHtml(page.description);
  const rich = page.layout === "home" || page.layout === "pricing" || page.layout === "demo" || page.layout === "mobile";
  const signupHref = page.signupHref || "/signup";
  const hero = page.hero && !rich
    ? `<img class="hero" src="${HERO_PATH}" alt="Phone showing a Schedi booking page" width="640" height="360" fetchpriority="high" decoding="async">`
    : "";
  const heroPreload = page.hero && !rich
    ? `<link rel="preload" href="${HERO_PATH}" as="image" type="image/svg+xml" fetchpriority="high">`
    : `<link rel="preload" href="/assets/logo-dark.svg" as="image" type="image/svg+xml">`;
  const boot = page.portalBoot ? `<script src="/marketing-boot.js" defer></script>` : "";
  const pageScript = page.scriptSrc ? `<script src="${escapeHtml(page.scriptSrc)}" defer></script>` : "";
  const tipsScript =
    page.layout === "pricing" || page.layout === "demo"
      ? `<script src="${TIPS_SUBSCRIBE_SCRIPT_PATH}" defer></script>`
      : "";
  let mainHtml: string;
  if (page.layout === "home") {
    mainHtml = `${homeSections(page)}
  <div class="wrap"><article id="copy">
    <h2>More about Schedi</h2>
    ${page.bodyHtml}
    ${faqHtml(page)}
  </article></div>
  ${ctaBand(true)}`;
  } else if (page.layout === "pricing") {
    mainHtml = `${pricingSections(page)}
  <div class="wrap"><article id="copy">
    ${page.bodyHtml}
    ${faqHtml(page)}
  </article></div>
  ${ctaBand()}
  ${tipsOptInCard()}`;
  } else if (page.layout === "demo") {
    mainHtml = `${demoSections(page)}
  <div class="wrap"><article id="copy">
    ${faqHtml(page)}
  </article></div>
  ${tipsOptInCard()}`;
  } else if (page.layout === "mobile") {
    mainHtml = `${mobileSections(page)}
  ${page.bodyHtml}
  <div class="wrap"><article id="copy">
    ${faqHtml(page)}
  </article></div>`;
  } else {
    mainHtml = `<div class="wrap plain">
  ${hero}
  <article id="copy">
    <h1>${escapeHtml(page.h1)}</h1>
    ${page.bodyHtml}
    ${faqHtml(page)}
  </article>
  </div>`;
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script src="${THEME_SCRIPT_PATH}"></script>
<script src="${SIGNUP_ATTRIBUTION_SCRIPT_PATH}"></script>
<meta name="theme-color" content="#06080d" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#f8fafc" media="(prefers-color-scheme: light)">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${canonical}">
<meta name="robots" content="${robots}">
${bingVerificationMeta(bingToken)}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Schedi">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${OG_IMAGE}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:type" content="image/png">
<meta property="og:image:alt" content="${OG_IMAGE_ALT}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${OG_IMAGE}">
<meta name="twitter:image:alt" content="${OG_IMAGE_ALT}">
<link rel="preload" href="${FONT_STYLESHEET}" as="style">
<link rel="stylesheet" href="${FONT_STYLESHEET}">
${heroPreload}
<link rel="icon" href="/assets/homescreen-icon.png" type="image/png">
<style>${CSS}</style>
${jsonLd(page)}
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
${siteHeader(signupHref)}
<main id="content">
  ${mainHtml}
</main>
${footer(signupHref)}
${boot}
${pageScript}
${tipsScript}
<script src="${MOTION_SCRIPT_PATH}" defer></script>
</body>
</html>
`;
}

export function renderNotFound(): string {
  const title = "Page not found | Schedi";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="robots" content="noindex, follow">
<link rel="canonical" href="${APEX_ORIGIN}/">
</head>
<body>
<main>
  <h1>Page not found</h1>
  <p>That page is not on Schedi. Visit the <a href="/">home page</a> or <a href="/pricing">pricing</a>.</p>
</main>
</body>
</html>
`;
}

export function copyWordCount(html: string): number {
  const match = html.match(/<article id="copy">([\s\S]*?)<\/article>/);
  const inner = match ? match[1] : "";
  const text = inner
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length;
}
