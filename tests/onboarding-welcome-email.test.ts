import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workerIndex = readFileSync(new URL("../workers/schedi-email-worker/src/index.js", import.meta.url), "utf8");
const ownerReset = readFileSync(new URL("../workers/schedi-email-worker/src/owner-reset.js", import.meta.url), "utf8");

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

function extractConst(source: string, name: string): string {
  const match = source.match(new RegExp("const " + name + " = [\\s\\S]*?;"));
  if (!match) throw new Error("missing const " + name);
  return match[0];
}

function onboardingBuilder() {
  const src = [
    extractConst(workerIndex, "ONBOARDING_FROM"),
    extractConst(workerIndex, "BILLING_PRICES"),
    extractConst(workerIndex, "BILLING_APP_ORIGIN"),
    extractConst(workerIndex, "ONBOARDING_REPLY_TO"),
    extractConst(workerIndex, "ONBOARDING_MARK_URL"),
    extractFunction(workerIndex, "escHtml"),
    extractFunction(workerIndex, "onboardingEmailShell"),
    extractFunction(workerIndex, "onboardingPara"),
    extractFunction(workerIndex, "onboardingButton"),
    extractFunction(workerIndex, "ownerFirstName"),
    extractFunction(workerIndex, "visibleSchediUrl"),
    extractFunction(workerIndex, "billingSubscribeUrl"),
    extractFunction(workerIndex, "buildOnboardingMessage"),
  ].join("\n");
  return new Function(`${src}\nreturn buildOnboardingMessage;`)() as (info: Record<string, unknown>) => {
    from: string;
    replyTo: string;
    subject: string;
    text: string;
    html: string;
    publicUrl: string;
    paymentLink: string;
  };
}

function unbalancedTags(html: string): string[] {
  const voids = new Set(["meta", "img", "br", "hr", "input", "link"]);
  const stack: string[] = [];
  const re = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const raw = match[0];
    const name = match[1].toLowerCase();
    if (voids.has(name) || raw.endsWith("/>")) continue;
    if (raw.startsWith("</")) {
      const open = stack.pop();
      if (open !== name) return ["expected </" + open + "> but found " + raw];
    } else {
      stack.push(name);
    }
  }
  return stack;
}

const buildOnboardingMessage = onboardingBuilder();

describe("signup welcome email", () => {
  it("uses the same branded card as the password-reset owner email", () => {
    const resetShell = extractFunction(ownerReset, "emailShell");
    expect(resetShell).toContain("background-color:#020617");
    expect(resetShell).toContain("background-color:#0b1325");
    expect(resetShell).toContain("border-radius:24px");
    expect(ownerReset).toContain('const MARK_URL = \'https://schedi.app/assets/homescreen-icon.png\'');
    expect(resetShell).toContain("MARK_URL");
    expect(resetShell).toContain("Powered by Schedi");
    expect(workerIndex).toContain("function onboardingEmailShell");
    expect(extractFunction(workerIndex, "onboardingEmailShell")).toContain("background-color:#020617");
    expect(extractFunction(workerIndex, "onboardingEmailShell")).toContain("Powered by Schedi");
  });

  it("renders the welcome copy inside the branded template for a paid signup", () => {
    const mail = buildOnboardingMessage({
      slug: "harbor-studio",
      plan: "starter",
      businessName: "Harbor Studio",
      ownerName: "Axel Rivera",
      ownerEmail: "owner@example.com",
      password: "TempPass1!",
    });
    expect(mail.from).toBe("Schedi <onboarding@schedi.app>");
    expect(mail.replyTo).toBe("admin@schedi.app");
    expect(mail.subject).toBe("Your Schedi booking page is ready");
    expect(mail.publicUrl).toBe("https://schedi.app/harbor-studio/");
    expect(mail.paymentLink).toContain("https://schedi.app/billing/subscribe?");
    expect(mail.text).toContain("Hi Axel,");
    expect(mail.text).toContain("Harbor Studio is ready on Schedi.");
    expect(mail.text).toContain("Public booking page: https://schedi.app/harbor-studio/");
    expect(mail.text).toContain("Business portal: https://schedi.app/");
    expect(mail.text).toContain("Owner email: owner@example.com");
    expect(mail.text).toContain("Temporary password: TempPass1!");
    expect(mail.text).toContain("Change the password after you log in.");
    expect(mail.text).toContain("You chose Starter at $29/mo.");
    expect(mail.text).toContain("Axel\nSchedi\nadmin@schedi.app");

    expect(mail.html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(mail.html).toContain("background-color:#020617");
    expect(mail.html).toContain("background-color:#0b1325");
    expect(mail.html).toContain("border-radius:24px");
    expect(mail.html).toContain("https://schedi.app/assets/homescreen-icon.png");
    expect(mail.html).toContain("Your booking page is ready");
    expect(mail.html).toContain("Harbor Studio");
    expect(mail.html).toContain("Hi Axel,");
    expect(mail.html).toContain("is ready on Schedi.");
    expect(mail.html).toContain("https://schedi.app/harbor-studio/");
    expect(mail.html).toContain("Open booking page");
    expect(mail.html).toContain("Open Business Portal");
    expect(mail.html).toContain("owner@example.com");
    expect(mail.html).toContain("TempPass1!");
    expect(mail.html).toContain("Change the password after you log in.");
    expect(mail.html).toContain("Hours start at 9:00 AM");
    expect(mail.html).toContain("Email confirmations are on.");
    expect(mail.html).toContain("Use the Share button on the booking page");
    expect(mail.html).toContain("You chose Starter at $29/mo.");
    expect(mail.html).toContain("Pay for that subscription");
    expect(mail.html).toContain("https&#58;//schedi.app/billing/subscribe?tenantId=harbor-studio&amp;plan=starter");
    expect(mail.html).not.toContain("subscribe?tenantId=harbor-studio&plan=starter</a>");
    expect(mail.html).toContain("Questions? Reply to this email.");
    expect(mail.html).toContain("Powered by Schedi");
    expect(mail.html).toContain("Axel<br>Schedi<br>admin@schedi.app");
    expect(mail.html).not.toContain("google.com/url");
    expect(mail.html).not.toMatch(/\$\{/);
    expect(unbalancedTags(mail.html)).toEqual([]);
  });

  it("keeps Free-plan and agency variants, and escapes owner-supplied names", () => {
    const free = buildOnboardingMessage({
      slug: "free-cuts",
      plan: "free",
      businessName: "Free Cuts",
      ownerName: "Sam",
      ownerEmail: "sam@example.com",
      password: "FreePass1!",
    });
    expect(free.html).toContain("You are on the Free plan");
    expect(free.html).toContain("Move to Starter");
    expect(free.text).toContain("You are on the Free plan");
    expect(unbalancedTags(free.html)).toEqual([]);

    const agency = buildOnboardingMessage({
      agency: true,
      slug: "agency-cuts",
      plan: "starter",
      businessName: "Agency Cuts",
      ownerName: "Pat",
      ownerEmail: "pat@example.com",
      password: "AgencyPass1!",
    });
    expect(agency.html).toContain("Your booking page is ready");
    expect(agency.html).toContain("Open booking page");
    expect(agency.html).not.toContain("You chose Starter");
    expect(agency.html).not.toContain("Pay for that subscription");
    expect(agency.text).not.toContain("You chose Starter");
    expect(unbalancedTags(agency.html)).toEqual([]);

    const escaped = buildOnboardingMessage({
      slug: "safe-biz",
      plan: "pro",
      businessName: 'Cuts <script>alert(1)</script> & "Co"',
      ownerName: "<b>Lee</b>",
      ownerEmail: "lee@example.com",
      password: 'p<"w>&',
    });
    expect(escaped.html).toContain("Cuts &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Co&quot;");
    expect(escaped.html).toContain("Hi &lt;b&gt;Lee&lt;/b&gt;,");
    expect(escaped.html).toContain("p&lt;&quot;w&gt;&amp;");
    expect(escaped.html).not.toContain("<script>alert(1)</script>");
    expect(escaped.html).toContain("You chose Pro at $49/mo.");
    expect(unbalancedTags(escaped.html)).toEqual([]);
  });
});
