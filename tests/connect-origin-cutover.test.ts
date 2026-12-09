import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "../worker/handler";
// @ts-expect-error plain JS worker module
import { CONNECT_APP_ORIGIN } from "../workers/schedi-email-worker/src/connect-handoff.js";
// @ts-expect-error plain JS worker module
import { CONNECT_PUBLIC_CHECKOUT } from "../workers/schedi-email-worker/src/card-quote-link.js";

const ROOT = new URL("..", import.meta.url).pathname;
const RAILWAY_HOST = "up.railway.app";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe("Connect origin cutover", () => {
  it("sends handoff and card checkout to connect.schedi.app", () => {
    expect(CONNECT_APP_ORIGIN).toBe("https://connect.schedi.app");
    expect(CONNECT_PUBLIC_CHECKOUT).toBe("https://connect.schedi.app/api/public-checkout");
    const index = readFileSync(join(ROOT, "workers/schedi-email-worker/src/index.js"), "utf8");
    expect(index).toContain("const CONNECT_PUBLIC_CHECKOUT = 'https://connect.schedi.app/api/public-checkout'");
    expect(contentSecurityPolicy(true)).toContain("https://connect.schedi.app");
    expect(contentSecurityPolicy(true)).not.toContain(RAILWAY_HOST);
  });

  it("keeps the Railway host out of live caller files", () => {
    const files = [
      ...walk(join(ROOT, "workers/schedi-email-worker/src")),
      ...walk(join(ROOT, "worker")),
      ...walk(join(ROOT, "site")),
      join(ROOT, "index.html"),
    ];
    const hits: string[] = [];
    for (const file of files) {
      if (lstatSync(file).isSymbolicLink()) continue;
      const text = readFileSync(file).toString("utf8");
      if (text.includes(RAILWAY_HOST)) hits.push(file.slice(ROOT.length));
    }
    expect(hits).toEqual([]);
  });
});
