// Published answer pages. Mark's internal section "Held for later (not for publishing)"
// is not rendered on any page, in llms.txt, or in JSON-LD.

import type { Faq, MarketingPage } from "./content";
import { OWNER_SUBSCRIPTION_POLICY_TERMS } from "../src/lib/subscription-policy";

function p(html: string): string {
  return `<p>${html}</p>`;
}

function h2(id: string, text: string): string {
  const anchor = id ? ` id="${id}"` : "";
  return `<h2${anchor}>${text}</h2>`;
}

const POLICY = OWNER_SUBSCRIPTION_POLICY_TERMS.join(" ");

export const INVOICE_FAQ: Faq = {
  question: "Can I send invoices to clients?",
  answer:
    "Yes, on Pro. Pro can email an invoice from any appointment with card, Square, Cash App, Zelle, Venmo, or PayPal payment options. Free and Starter do not include sending invoices.",
};

export const AEO_FAQS: Faq[] = [
  {
    question: "How much does Schedi cost?",
    answer:
      "Schedi has three plans: Free at $0, Starter at $29 a month, and Pro at $49 a month. Paid plans are month-to-month with no contract. Free includes one service and up to 5 bookings a week. Starter adds unlimited services and bookings, manual payment options, and accept or deny for each request. Pro includes everything in Starter, plus repeating appointments that can be weekly, biweekly, or monthly, and sending invoices with payment links.",
  },
  {
    question: "What do I get on the Free plan?",
    answer:
      "The Free plan costs $0. It includes one service and up to 5 bookings a week (Monday through Sunday). Clients pay at the appointment, and bookings confirm instantly. Your booking page shows a Schedi badge. The Free plan does not include repeating appointments, sending invoices, or the option to accept or deny requests.",
  },
  {
    question: "What does the Starter plan add?",
    answer:
      "Starter costs $29 a month and removes the Free plan's limits: you get unlimited services and unlimited bookings. It also adds manual payment options and lets you accept or deny each booking request. The manual payment options are Cash App, Venmo, Zelle, PayPal, and pay at the appointment. Each service has its own price and duration, so you can list a 30-minute lesson and a 60-minute lesson side by side. Starter does not include card checkout, repeating appointments, or sending invoices.",
  },
  {
    question: "What does the Pro plan add?",
    answer:
      "Pro costs $49 a month and includes everything in Starter, plus repeating appointments, card checkout (Stripe), appointment deposits, and sending invoices with payment links. Repeating appointments can be weekly, biweekly, or monthly. Card checkout stays off until Stripe card payments and payouts are active. The deposit stays off until you turn it on. Charging a cancellation fee on a card is coming soon.",
  },
  {
    question: "What payment methods can my clients use?",
    answer:
      "It depends on your plan. On Free, clients pay at the appointment. On Starter, you can offer Cash App, Venmo, Zelle, PayPal, or pay at the appointment. Pro includes the Starter payment options, plus card checkout (Stripe) and appointment deposits. Card checkout stays off until Stripe card payments and payouts are active. The deposit stays off until you turn it on. Starter does not include card checkout. Charging a cancellation fee on a card is coming soon. Sending invoices with payment links is Pro only.",
  },
  {
    question: "Can I approve or decline bookings before they're confirmed?",
    answer:
      "Yes, on Starter and Pro. You can accept or deny each booking request. On the Free plan, bookings confirm instantly, and there is no accept or deny step.",
  },
  {
    question: "Can clients book repeating appointments?",
    answer:
      "Yes, on Pro. Pro supports repeating appointments every week, every two weeks, or every month. Free and Starter do not include repeating appointments. Repeating appointments are different from repeating blocks, which are back-office blocks for time you're regularly unavailable, like a daily lunch break.",
  },
  INVOICE_FAQ,
  {
    question: "Is there a contract, and what are the cancellation and refund terms?",
    answer: POLICY,
  },
  {
    question: "Who is Schedi for?",
    answer:
      "Schedi is booking software for service businesses run by one owner. It fits barbers, salons, cleaners, pet groomers and pet care, lawn care, auto detailers, photographers, notaries, and lesson teachers. You get a public booking page where clients book, and a back office where you manage your roster, services, prices, durations, weekly hours, and time off. It is built around one owner's schedule, not a team's.",
  },
];

const signupCta = `<p><a href="/signup">Create your page</a>. You can start on Free. Nothing is charged until checkout finishes.</p>`;

export function barberPage(): MarketingPage {
  return {
    path: "/for/barbers",
    title: "Booking software for barbers | Schedi",
    description:
      "Booking software for barbers who run their own chair. Free is $0, Starter is $29/mo, and Pro is $49/mo.",
    h1: "Booking software for barbers",
    hero: true,
    faqs: [
      {
        question: "Can I take walk-ins and online bookings together?",
        answer: "Yes. Add walk-ins manually in your roster, alongside the bookings clients make online.",
      },
      {
        question: "Can I block off my lunch break every day?",
        answer: "Yes. Add a repeating block for the time you're unavailable.",
      },
      {
        question: "Can I take a week off without clients booking it?",
        answer: "Yes. Add a vacation or date block for those days.",
      },
    ],
    bodyHtml: [
      p("Schedi is booking software for barbers who run their own chair. Clients book from your public booking page, and you handle walk-ins, changes, and time off from one back office."),
      p("Plans are Free at $0, Starter at $29 a month, and Pro at $49 a month. Paid plans are month-to-month with no contract."),
      h2("", "What you get"),
      p("Public booking page: clients choose a service and book a time inside the hours you set. You don't need your own website. Share your booking page link anywhere you talk to clients."),
      p("Services with prices and durations: list each cut the way you sell it, such as a haircut, a skin fade, a beard trim, or a kids' cut, each with its own price and length. The Free plan includes one service. Starter and Pro include unlimited services."),
      p("A roster you control: reschedule or cancel any appointment, and add walk-ins by hand so walk-ins and online bookings sit in the same roster."),
      p("Your hours and time off: set weekly hours, add repeating blocks for things like a daily lunch break, and block vacation days or single dates."),
      p("Branded confirmation email: clients get a confirmation email with your branding when they book."),
      h2("", "Getting paid"),
      p("On Free, clients pay at the appointment. On Starter, clients can pay with Cash App, Venmo, Zelle, PayPal, or at the appointment. On Pro, card checkout (Stripe) and appointment deposits are included. Card checkout stays off until Stripe card payments and payouts are active. The deposit stays off until you turn it on. Charging a cancellation fee on a card is coming soon. Sending invoices with payment links is Pro only."),
      h2("", "Regulars on a set schedule"),
      p("Pro includes repeating appointments, so a regular who comes in every week, every two weeks, or every month can keep the same slot without rebooking each time."),
      h2("", "Which plan fits a barber"),
      p("Free ($0): you want to try online booking with one service and up to 5 bookings a week. Bookings confirm instantly."),
      p("Starter ($29 a month): you offer more than one service, take more than 5 bookings a week, want to accept or deny each request, or get paid through Cash App, Venmo, Zelle, or PayPal."),
      p("Pro ($49 a month): you want standing appointments for regulars, or to send invoices with payment links."),
      h2("", "How Schedi compares"),
      p(`Schedi is built for one barber, with a $0 Free plan and Starter at $29 a month, a dollar under Squire's $30 a month Independent plan. Squire is built for barbershops and lists multiple barber accounts and a waitlist on its shop plans (<a href="/compare#squire">Schedi vs Squire</a>).`),
      h2("", "What Schedi doesn't do"),
      p("Schedi is not a multi-chair or team calendar."),
      p(`Related: <a href="/for/hair-salons">hair salons</a>, <a href="/for/tattoo-artists">tattoo artists</a>. See <a href="/pricing">pricing</a> or the <a href="/compare">comparison with other booking tools</a>.`),
      signupCta,
    ].join("\n"),
  };
}

export function cleaningPage(): MarketingPage {
  return {
    path: "/for/cleaning-services",
    title: "Booking software for cleaning businesses | Schedi",
    description:
      "Booking software for a cleaning business run by one owner. Free $0, Starter $29/mo, Pro $49/mo with recurring cleans.",
    h1: "Booking software for cleaning businesses",
    hero: true,
    faqs: [
      {
        question: "Can cleaning clients book a repeating clean?",
        answer:
          "Yes, on Pro. Pro ($49 a month) includes repeating appointments every week, every two weeks, or every month. Free and Starter do not include repeating appointments.",
      },
      {
        question: "Does Schedi calculate drive time between cleans?",
        answer:
          "No. Schedi does not calculate drive time. You can build travel into a service's duration, set weekly hours for the window you are willing to be on the road, and use date blocks for days you are booked.",
      },
    ],
    bodyHtml: [
      p("Schedi is booking software for cleaning businesses run by one owner. Clients book cleans from your public booking page, and on Pro you can set recurring cleans weekly, biweekly, or monthly."),
      p("Plans are Free at $0, Starter at $29 a month, and Pro at $49 a month."),
      h2("", "Recurring cleans"),
      p("Most cleaning clients want the same day on a regular cycle. Schedi Pro ($49 a month) includes repeating appointments every week, every two weeks, or every month, so a biweekly client stays on your schedule without rebooking."),
      p("Free and Starter do not include repeating appointments. If most of your work is recurring, Pro is the plan to look at."),
      h2("", "Planning for travel to the client"),
      p("You go to the client, so your schedule has to leave room for driving. Schedi does not calculate drive time. You can plan for it with the tools it has:"),
      p("Build travel into each service's duration. For example, if a standard clean takes 2.5 hours and you usually need 30 minutes to get to the next job, set that service's duration to 3 hours."),
      p("Set weekly hours that match the window you're willing to be on the road, and use date blocks for days you're booked with a large job."),
      p("On Starter and Pro, accept or deny each request, so you can decline jobs that are too far away or outside your area before they're confirmed."),
      h2("", "Services and prices"),
      p("List each type of clean with its own price and duration, such as a standard clean, a deep clean, or a move-out clean. The Free plan includes one service. Starter and Pro include unlimited services."),
      h2("", "Getting paid"),
      p("On Free, clients pay at the appointment. On Starter, clients can pay with Cash App, Venmo, Zelle, PayPal, or at the appointment. On Pro, card checkout (Stripe) and appointment deposits are included. Card checkout stays off until Stripe card payments and payouts are active. The deposit stays off until you turn it on. Charging a cancellation fee on a card is coming soon. Sending invoices with payment links is Pro only."),
      h2("", "Managing your week"),
      p("Your roster shows every booking. You can reschedule or cancel a clean, and add a job by hand when a client calls or texts you directly. Repeating blocks cover regular unavailable time, and vacation or date blocks cover days off. Clients get a branded confirmation email when they book."),
      h2("", "Which plan fits a cleaning business"),
      p("Free ($0): one service, up to 5 bookings a week, bookings confirm instantly, and clients pay at the appointment."),
      p("Starter ($29 a month): unlimited services and bookings, approval of each request, and payment by Cash App, Venmo, Zelle, PayPal, or at the appointment. No recurring cleans."),
      p("Pro ($49 a month): everything in Starter plus recurring cleans (weekly, biweekly, monthly) and sending invoices with payment links."),
      h2("", "How Schedi compares"),
      p(`Schedi has a $0 Free plan, and Starter is $29 a month, under Jobber's $49 a month Core plan with no commitment. Jobber Core is $29 a month when billed annually. Schedi Starter stays month-to-month at $29. Pro at $49 a month adds repeating cleans and sending invoices with payment links for one owner. Jobber is field-service software built for quotes, invoices, and crews (<a href="/compare#jobber">Schedi vs Jobber</a>).`),
      h2("", "What Schedi doesn't do"),
      p("Schedi does not calculate drive time, and it does not manage multiple cleaners or crews."),
      p(`See <a href="/pricing">pricing</a> or the <a href="/">Schedi home page</a>.`),
      signupCta,
    ].join("\n"),
  };
}

export function featuresPage(): MarketingPage {
  return {
    path: "/features",
    title: "Schedi features | Booking page and back office",
    description:
      "A public booking page and back office for one owner. Free $0, Starter $29/mo, and Pro $49/mo, month-to-month.",
    h1: "Features of Schedi",
    softwareJsonLd: true,
    faqs: AEO_FAQS.filter((faq) =>
      faq.question === "How much does Schedi cost?" || faq.question === "Who is Schedi for?",
    ),
    bodyHtml: [
      p("Schedi is a public booking page and a back office for a service business run by one owner. Clients pick a service and a time. You manage the roster, services, prices, durations, weekly hours, and time off in one place."),
      p("Plans are Free at $0, Starter at $29 a month, and Pro at $49 a month. Paid plans are month-to-month with no contract."),
      h2("", "Public booking page"),
      p("You don't need your own website. Share one link, shaped like schedi.app/your-business. Clients choose a service and an open time inside the hours you set. They enter their name, phone, and email."),
      h2("", "Services"),
      p("Each service has its own price and duration. The Free plan includes one service and up to 5 bookings a week. Starter and Pro include unlimited services and unlimited bookings."),
      h2("", "Roster"),
      p("Reschedule or cancel a booking, and add a walk-in or a phone booking by hand so it sits on the same roster. On Starter and Pro you accept or deny each request. On Free, bookings confirm instantly."),
      h2("", "Hours and time off"),
      p("Set weekly hours, add repeating blocks for time you are regularly unavailable (such as a lunch break), and add vacation or date blocks for days off."),
      h2("", "Getting paid"),
      p("On Free, clients pay at the appointment. On Starter, clients can pay with Cash App, Venmo, Zelle, PayPal, or at the appointment. Starter does not include card checkout. Pro includes the Starter payment options, card checkout (Stripe), appointment deposits, repeating appointments, and sending invoices with payment links. Card checkout stays off until Stripe card payments and payouts are active. The deposit stays off until you turn it on. Charging a cancellation fee on a card is coming soon."),
      h2("", "Repeating appointments"),
      p("Pro ($49 a month) lets a client keep a weekly, biweekly, or monthly slot. Free and Starter do not include repeating appointments. A repeating appointment is not the same thing as a repeating block for your own time off."),
      p(`Read <a href="/pricing">pricing</a>, <a href="/for/barbers">booking software for barbers</a>, <a href="/for/cleaning-services">booking software for cleaning businesses</a>, or <a href="/compare">Schedi vs other booking tools</a>.`),
    ].join("\n"),
  };
}

const COMPARE_COLUMNS: { id: string; label: string; title?: string; schedi?: boolean }[] = [
  { id: "schedi", label: "Schedi", schedi: true },
  { id: "squire", label: "Squire" },
  { id: "booksy", label: "Booksy" },
  { id: "vagaro", label: "Vagaro" },
  { id: "acuity", label: "Acuity", title: "Acuity Scheduling" },
  { id: "jobber", label: "Jobber" },
  { id: "square", label: "Square Appointments" },
];

function noteRef(n: number): string {
  return `<sup><a class="note-ref" href="#note-${n}">${n}</a></sup>`;
}

function markCell(value: string): string {
  const linked = value.replace(/\[(\d+)\]/g, (_, n: string) => noteRef(Number(n)));
  if (linked.startsWith("✓")) return `<span class="mark yes">✓</span>${linked.slice(1)}`;
  if (linked.startsWith("✕")) return `<span class="mark no">✕</span>${linked.slice(1)}`;
  return linked;
}

function compareCell(value: string, schedi: boolean): string {
  const cls = schedi ? ' class="col-schedi"' : "";
  return `<td${cls}>${markCell(value)}</td>`;
}

function compareTableHtml(): string {
  const rows: { feature: string; cells: string[] }[] = [
    {
      feature: "Starting monthly price",
      cells: [
        "$0 / $29 / $49",
        "$30 Independent",
        "$29.99 + tax",
        "$30 Standard, or $23.99 for 6 months; also $0/mo with processing [1]",
        "$20, or $16 annual. No free plan",
        "$49 Core; $39 on a 1-year term; $29 annual",
        "$0 Free / $49 Plus / $149 Premium, per location",
      ],
    },
    {
      feature: "Commission / per-booking fees",
      cells: [
        "None",
        "—",
        "None, unless Boost: 30% of first visit, max $100",
        "$0 from booking and Marketplace on Standard; up to 3% platform fee on the $0/mo plan [1]",
        "None listed",
        "None listed",
        "None listed; processing fees apply",
      ],
    },
    {
      feature: "Card processing",
      cells: [
        "Stripe rates, Pro cards only [2]",
        "—",
        "See rates [3]",
        "— no single public rate",
        "Via Stripe, Square, PayPal, or Venmo",
        "2.9% + 30¢ online; 2.7% + 30¢ Tap to Pay",
        "See rates [4]",
      ],
    },
    {
      feature: "Setup fee",
      cells: ["None", "—", "None listed", "None listed", "None", "None listed", "None listed"],
    },
    {
      feature: "Contract / cancel",
      cells: [
        "Month-to-month. Cancel anytime. First payment refundable in 15 days",
        "Independent: 14-day trial. Higher plans: &quot;Get a demo&quot;",
        "14-day trial, no card. Cancel anytime",
        "30-day trial. Cancel anytime",
        "7-day trial, no card. Cancel anytime",
        "14-day trial, no card. Monthly, 1-year, or annual",
        "Plus and Premium: 30-day trial. Cancel anytime",
      ],
    },
    {
      feature: "Online booking page",
      cells: [
        "✓ One link, like schedi.app/your-business",
        "✓",
        "✓",
        "✓ Also Instagram, Facebook, Apple Maps",
        "✓ Every plan",
        "✓ Core and up",
        "✓ Every plan",
      ],
    },
    {
      feature: "Reminders",
      cells: [
        "✓ Morning-of email, not a text",
        "✓ Unlimited email and text",
        "✓ Confirmations and reminders free",
        "✓ Unlimited notifications. Text marketing from $20/mo",
        "Email on every plan. Text starts on Standard",
        "✕ Not on Core. Starts on Connect ($139, or $99 annual)",
        "✓ Every plan, text and email. Confirmations on Plus and Premium",
      ],
    },
    {
      feature: "Appointment deposits",
      cells: [
        "✓ Pro only; off until turned on",
        "— no-show protection listed; deposits unverified",
        "— no-show protection listed; deposits unverified",
        "— on $10/mo Shopping Cart add-on; unverified on Standard",
        "✓ Every plan",
        "— payments on Core; deposits unverified",
        "✓ Every plan",
      ],
    },
    {
      feature: "Send invoices",
      cells: [
        "✓ Pro only, with payment links",
        "— unverified",
        "— unverified",
        "✓",
        "— payments yes; send-invoice unverified",
        "✓ Core",
        "— Square invoices exist; not isolated on the Appointments table",
      ],
    },
    {
      feature: "Pay at appointment / cash",
      cells: ["✓ All plans", "—", "—", "—", "—", "—", "✓ Cash or check free, every plan"],
    },
    {
      feature: "Manual pay (Cash App, Venmo, Zelle, PayPal), no Schedi processing",
      cells: [
        "✓ Starter and Pro",
        "—",
        "— (integrated cards listed)",
        "—",
        "Venmo and PayPal as processors",
        "—",
        "— (Apple Pay / Google Pay listed)",
      ],
    },
    {
      feature: "Accept or deny each request",
      cells: [
        "✓ Starter and Pro. Free auto-confirms",
        "—",
        "—",
        "—",
        "—",
        "— requests tracked; accept/deny unverified",
        "—",
      ],
    },
    {
      feature: "Repeating appointments",
      cells: [
        "✓ Pro: weekly, biweekly, or monthly",
        "—",
        "— memberships listed; slots unverified",
        "— memberships listed; slots unverified",
        "Packages start on Standard",
        "— repeat work marketed; Core slots unverified",
        "Packages on Plus and Premium, not Free",
      ],
    },
    {
      feature: "Waitlist",
      cells: [
        "✕ Not live",
        "✓ Pro ($50) and up",
        "✓",
        "✓",
        "✓ Standard and up",
        "—",
        "✓ Plus and Premium, not Free",
      ],
    },
    {
      feature: "Extra staff",
      cells: [
        "One owner",
        "Independent: one barber. No per-barber fee listed",
        "$20/mo per extra user",
        "$10 per extra calendar, up to 7, then free",
        "1 / 6 / 36 calendars",
        "$29/mo per extra user",
        "Unlimited calendars, including Free",
      ],
    },
    {
      feature: "Client marketplace",
      cells: ["✕", "✕", "✓ Optional Boost", "✓ Free listing", "✕", "✕", "✕"],
    },
    {
      feature: "Published setup time",
      cells: ["Minutes, in three steps", "—", "—", "Free switch help. No time figure", "—", "—", "—"],
    },
    {
      feature: "Built for",
      cells: [
        "One owner",
        "Barbers, solo or shop",
        "Barbers and beauty, plus a marketplace",
        "All-in-one salon system",
        "General appointment scheduling",
        "Field-service teams",
        "Solo on Free; teams on Plus; large salons on Premium",
      ],
    },
  ];
  const head = COMPARE_COLUMNS.map((col) => {
    const cls = col.schedi ? ' class="col-schedi"' : "";
    const id = col.schedi ? "" : ` id="${col.id}"`;
    const title = col.title ? ` title="${col.title}"` : "";
    return `<th scope="col"${id}${cls}${title}>${col.label}</th>`;
  }).join("");
  const body = rows
    .map((row) => {
      const cells = row.cells.map((value, index) => compareCell(value, Boolean(COMPARE_COLUMNS[index]?.schedi))).join("");
      return `<tr><th scope="row">${row.feature}</th>${cells}</tr>`;
    })
    .join("\n");
  return `<p class="swipe-hint">Swipe sideways. Feature names and the Schedi column stay put.</p>
<div class="table-wrap compare-wrap"><table>
        <caption>Feature comparison. The Schedi column is highlighted. ✓ means yes, ✕ means no, and — means the pricing page does not say.</caption>
        <thead>
          <tr><th scope="col">Feature</th>${head}</tr>
        </thead>
        <tbody>
          ${body}
        </tbody>
      </table></div>`;
}

function sourceLink(href: string): string {
  return `<a href="${href}" rel="nofollow noopener noreferrer">${href}</a>`;
}

export function comparePage(): MarketingPage {
  return {
    path: "/compare",
    title: "Schedi vs other booking tools | Schedi",
    description:
      "Schedi compared with Squire, Booksy, Vagaro, Acuity Scheduling, Jobber, and Square Appointments. Prices as of Oct 2026, from each vendor's pricing page.",
    h1: "Schedi vs other booking tools",
    softwareJsonLd: true,
    faqs: [],
    bodyHtml: [
      p("Schedi is a booking page and back office for one owner. Free is $0. Starter is $29 a month. Pro is $49 a month and adds repeating appointments, card checkout (Stripe), appointment deposits, and invoices with payment links."),
      p("Paid plans have no setup fee and no contract. Month-to-month. Cancel anytime. First payment refundable within 15 days. On Pro, card checkout stays off until Stripe payments and payouts are active, and the deposit stays off until you turn it on. Charging a cancellation fee on a card is coming soon."),
      p("Prices checked December 2, 2026 (America/New_York) on each vendor's public pricing page. Columns use the solo-owner plan in the price row, unless a cell says otherwise. ✓ = yes, ✕ = no, — = not clearly stated on that pricing page."),
      h2("", "Why Schedi"),
      `<ul>
        <li><strong>A real free plan, then a flat monthly price.</strong> Free is $0, then $29 or $49 a month. No commission and no per-booking fees.</li>
        <li><strong>Built for one owner, not a marketplace or a crew.</strong> One booking link and a simple back office. No marketplace, shop, or dispatch plan required.</li>
        <li><strong>Clients can pay the way they already pay.</strong> Cash App, Venmo, Zelle, PayPal, or pay at the appointment on Starter and Pro, with no card processing fees through Schedi. Cards, deposits, and invoices are Pro-only.</li>
      </ul>`,
      h2("", "Feature comparison"),
      compareTableHtml(),
      p("Schedi does not calculate drive time or manage multiple cleaners or crews."),
      h2("notes", "Notes"),
      `<ol>
        <li id="note-1">Vagaro now labels the one-person plan <strong>Standard</strong>, not &quot;Just Me.&quot; &quot;Free with Credit Card Processing&quot; can be $0/mo when processing covers the subscription, with a platform fee of up to 3% on transactions.</li>
        <li id="note-2">Cash App, Venmo, Zelle, PayPal, and pay at the appointment do not create a Stripe charge.</li>
        <li id="note-3">Booksy: 2.69% + $0.30 mobile or keyed; 2.49% + $0.10 card reader; 2.49% + $0.20 Tap to Pay.</li>
        <li id="note-4">Square in person / online: Free 2.6% + 15¢ / 3.3% + 30¢. Plus 2.5% + 15¢ / 2.9% + 30¢. Premium 2.4% + 15¢ / 2.9% + 30¢. Cash or check is free.</li>
      </ol>`,
      h2("", "Sources (checked December 2, 2026, America/New_York)"),
      `<ul>
        <li>Squire — ${sourceLink("https://getsquire.com/pricing")} — Independent $30/mo USD; Pro $50; Executive $150/mo per shop; Titan $250/mo per shop</li>
        <li>Booksy — ${sourceLink("https://biz.booksy.com/en-us/pricing")} — $29.99/mo + tax; extra users $20/mo</li>
        <li>Vagaro — ${sourceLink("https://www.vagaro.com/pro/pricing")} — Standard $30, or $23.99 for 6 months; $0/mo processing plan in note 1; extra calendars $10 up to seven</li>
        <li>Acuity Scheduling — ${sourceLink("https://acuityscheduling.com/pricing")} — Starter $16 / $20; Standard $27 / $34; Premium $55 / $69 (annual / monthly); 7-day trial; no free plan</li>
        <li>Jobber — ${sourceLink("https://www.getjobber.com/pricing/")} — One user: Core $49 / $39 / $29; Connect $139 / $119 / $99; Grow $199 / $169 / $149 (no-commitment monthly / 1-year term / annual); extra users $29/mo; reminders start on Connect</li>
        <li>Square Appointments — ${sourceLink("https://squareup.com/us/en/appointments/pricing")} — Free $0, Plus $49, Premium $149, per location; rates in note 4</li>
      </ul>`,
      h2("", "Quick guide"),
      `<ul>
        <li><strong>Barbers:</strong> Schedi Free $0, Starter $29/mo. Squire Independent $30/mo. Booksy $29.99/mo, with a marketplace.</li>
        <li><strong>Salons and groomers:</strong> Schedi is booking for one owner. Vagaro Standard is $30/mo, or $23.99 for 6 months, and is all-in-one salon software. Square Free is $0/mo per location, with processing fees when paid by card.</li>
        <li><strong>Photographers, teachers, and notaries:</strong> Schedi has a $0 Free plan. Acuity has no free plan. Its one-calendar plan is $20/mo, or $16 annual, less than Schedi Starter if you are paying.</li>
        <li><strong>Cleaners and other field trades:</strong> Schedi books one owner, with invoices on Pro at $49/mo. Jobber Core is $49/mo, or $29 annual, and is built for quotes, invoices, and crews. Jobber reminders start on Connect, not Core.</li>
      </ul>`,
      p('Pages for specific businesses: <a href="/for/barbers">barbers</a> and <a href="/for/cleaning-services">cleaning businesses</a>. See <a href="/pricing">pricing</a>.'),
    ].join("\n"),
  };
}
