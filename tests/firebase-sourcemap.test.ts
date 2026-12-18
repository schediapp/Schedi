import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "../worker/handler";

const vendorDir = new URL("../site/vendor/firebase/11.6.1/", import.meta.url);
const shells = ["../index.html", "../site/hq.html", "../site/booking.html", "../site/firebase-messaging-sw.js"];

describe("firebase scripts do not ask DevTools for source maps", () => {
  it("serves the pinned SDK from this origin with the sourceMappingURL comment removed", () => {
    const names = readdirSync(vendorDir).filter((name) => name.endsWith(".js")).sort();
    expect(names).toEqual([
      "firebase-app-compat.js",
      "firebase-app.js",
      "firebase-auth.js",
      "firebase-firestore.js",
      "firebase-messaging-compat.js",
      "firebase-messaging.js",
    ]);
    for (const name of names) {
      const source = readFileSync(new URL(name, vendorDir), "utf8");
      expect(source, name).not.toContain("sourceMappingURL");
      expect(source, name).not.toMatch(/from"https:\/\/www\.gstatic\.com/);
    }
    const auth = readFileSync(new URL("firebase-auth.js", vendorDir), "utf8");
    expect(auth).toContain('from"/vendor/firebase/11.6.1/firebase-app.js"');
    for (const shell of shells) {
      const html = readFileSync(new URL(shell, import.meta.url), "utf8");
      expect(html, shell).not.toContain("https://www.gstatic.com/firebasejs/");
      expect(html, shell).toContain("/vendor/firebase/11.6.1/");
    }
    const policy = contentSecurityPolicy(true);
    const connect = policy.split(";").map((part) => part.trim()).find((part) => part.startsWith("connect-src"));
    expect(connect).toBeTruthy();
    expect(connect).not.toContain("gstatic");
    expect(policy).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.gstatic.com");
  });
});
