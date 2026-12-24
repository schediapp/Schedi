import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { helpVideoFigcaption, MARKETING_PAGES } from "../worker/content";
import { renderMarketingPage } from "../worker/render";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

type HelpVideo = {
  slug: string;
  file: string;
  poster?: string;
  title: string;
  desc: string;
  aud: string;
  kind?: string;
};

const HELP_SLUGS = [
  "add-to-home-screen",
  "owner-01-create-your-page",
  "owner-02-add-services",
  "owner-03-set-hours",
  "owner-04-payment-options",
  "owner-05-share-booking-link",
  "owner-06-accept-booking-request",
  "owner-07-appointments-report",
  "owner-08-add-manual-appointment",
  "owner-09-mark-paid",
  "owner-10-reschedule",
  "owner-11-cancel-appointment",
  "owner-12-special-hours",
  "owner-13-date-blocks",
  "owner-14-email-confirmations",
  "owner-15-recurring-visits-pro",
  "owner-16-clients",
  "owner-17-import-clients-csv",
  "owner-18-compare-plans",
  "owner-19-roster-week-month",
  "owner-20-booking-alerts-iphone",
  "owner-21-booking-qr-code",
  "owner-22-booking-alerts-android",
  "client-booking-demo",
] as const;

function helpVideoBust(slug: string): string {
  return slug.startsWith("owner-") ? "?v=17" : "";
}

function videoSrc(slug: string): string {
  return `/assets/help-videos/${slug}.mp4${helpVideoBust(slug)}`;
}

function posterSrc(slug: string): string {
  return `/assets/help-videos/${slug}.jpg${helpVideoBust(slug)}`;
}

function portalCatalog() {
  const start = html.indexOf("var SCHEDI_HELP_VIDEOS");
  const end = html.indexOf("function schediHelpVideoCard");
  const sandbox: { videos?: HelpVideo[]; groups?: [string, string[]][]; player?: string } = {};
  runInNewContext(`${html.slice(start, end)}
    function esc(v) {
      return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }
    this.videos = SCHEDI_HELP_VIDEOS;
    this.groups = SCHEDI_HELP_VIDEO_GROUPS;
    this.player = schediHelpVideoPlayer(SCHEDI_HELP_VIDEOS[0]);
  `, sandbox);
  return sandbox;
}

describe("Help page videos", () => {
  const portal = portalCatalog();
  const videos = portal.videos || [];
  const bySlug = new Map(videos.map((video) => [video.slug, video]));

  it("lists all 24 local help clips, including Add to Home Screen", () => {
    expect(videos.length).toBe(24);
    expect(HELP_SLUGS).toHaveLength(24);
    const catalog = html.slice(html.indexOf("var SCHEDI_HELP_VIDEOS"), html.indexOf("var SCHEDI_HELP_VIDEO_GROUPS"));
    for (const video of videos) {
      expect(video.file, video.slug).toBe(videoSrc(video.slug));
      expect(video.file, video.slug).toMatch(/^\/assets\/help-videos\/[a-z0-9-]+\.mp4(?:\?v=\d+)?$/);
      if (video.slug === "add-to-home-screen") {
        expect(video.poster).toBeUndefined();
      } else {
        expect(video.poster, video.slug).toBe(posterSrc(video.slug));
      }
    }
    expect(new Set(videos.map((video) => video.slug))).toEqual(new Set(HELP_SLUGS));
    expect(catalog).not.toMatch(/youtube/i);
    expect(catalog).toMatch(/\?v=17/);
    expect(catalog).not.toMatch(/\?v=(?!17)\d+/);
    expect(bySlug.get("client-booking-demo")?.file).toBe("/assets/help-videos/client-booking-demo.mp4");
    expect(bySlug.get("client-booking-demo")?.poster).toBe("/assets/help-videos/client-booking-demo.jpg");
    expect(html).toContain("/^\\/assets\\/help-videos\\/[a-z0-9-]+\\.mp4(?:\\?v=\\d+)?$/");
    expect(html).toContain("/^\\/assets\\/help-videos\\/[a-z0-9-]+\\.jpg(?:\\?v=\\d+)?$/");
    expect(bySlug.get("add-to-home-screen")).toMatchObject({
      title: "Add Schedi to your Home Screen",
      desc: "Install Schedi on your iPhone or Android home screen in seconds so your calendar and booking alerts are one tap away.",
      file: "/assets/help-videos/add-to-home-screen.mp4",
      aud: "owner",
    });
    const setup = portal.groups?.find((group) => group[0] === "Get set up");
    expect(setup?.[1][0]).toBe("add-to-home-screen");

    const hq = readFileSync(new URL("../site/hq.html", import.meta.url), "utf8");
    const hqCatalog = hq.slice(hq.indexOf("var SCHEDI_HELP_VIDEOS"), hq.indexOf("var SCHEDI_HELP_VIDEO_GROUPS"));
    const hqFiles = [...hqCatalog.matchAll(/"file": "([^"]+)"/g)].map((match) => match[1]);
    expect(hqFiles).toHaveLength(21);
    expect(hqFiles[0]).toBe("/assets/help-videos/add-to-home-screen.mp4");
    for (const file of hqFiles) {
      expect(file).toMatch(/^\/assets\/help-videos\/[a-z0-9-]+\.mp4(?:\?v=\d+)?$/);
      if (file.includes("/owner-")) expect(file).toMatch(/\?v=17$/);
      else expect(file).not.toMatch(/\?v=/);
    }
    expect(hqCatalog).toMatch(/owner-01-create-your-page\.jpg\?v=17/);
    expect(hqCatalog).toContain("/assets/help-videos/client-booking-demo.jpg");
    expect(hqCatalog).not.toMatch(/youtube/i);
    expect(hq).toContain("/^\\/assets\\/help-videos\\/[a-z0-9-]+\\.mp4(?:\\?v=\\d+)?$/");
    expect(hq).toContain("/^\\/assets\\/help-videos\\/[a-z0-9-]+\\.jpg(?:\\?v=\\d+)?$/");
    expect(hq).toContain("<video");
    expect(hq).toContain('preload="metadata"');
    expect(hq).not.toContain("youtube-nocookie.com");
  });

  it("renames the reports and time-off clips and adds the booking QR code", () => {
    expect(bySlug.get("owner-07-appointments-report")?.title).toBe("Reports");
    expect(bySlug.get("owner-08-add-manual-appointment")?.title).toBe("Add a walk-in or phone booking");
    expect(bySlug.get("owner-04-payment-options")?.title).toBe("Payment options");
    expect(bySlug.get("owner-13-date-blocks")?.title).toBe("Time off and vacation");
    expect(bySlug.get("owner-21-booking-qr-code")).toMatchObject({
      title: "Booking QR code",
      desc: "How to show, generate, download or print, and save your booking QR code.",
      file: "/assets/help-videos/owner-21-booking-qr-code.mp4?v=17",
      aud: "owner",
    });
    const setup = portal.groups?.find((group) => group[0] === "Get set up");
    expect(setup?.[1]).toContain("owner-21-booking-qr-code");
    const android = bySlug.get("owner-22-booking-alerts-android");
    expect(android).toMatchObject({
      title: "Booking alerts on Android (Chrome)",
      desc: "Turn on a pop-up in Chrome on Android when a booking comes in.",
      file: "/assets/help-videos/owner-22-booking-alerts-android.mp4?v=17",
      aud: "owner",
    });
    expect(android?.kind).toBeUndefined();
    const order = videos.map((video) => video.slug);
    expect(order.indexOf("owner-22-booking-alerts-android")).toBe(order.indexOf("owner-20-booking-alerts-iphone") + 1);
    const emails = portal.groups?.find((group) => group[0] === "Emails and Pro features");
    expect(emails?.[1].indexOf("owner-22-booking-alerts-android")).toBe((emails?.[1].indexOf("owner-20-booking-alerts-iphone") ?? -2) + 1);
    const listed = new Set((portal.groups || []).flatMap((group) => group[1]));
    for (const video of videos) expect(listed.has(video.slug), video.slug).toBe(true);
  });

  it("sizes the portal player as a portrait 9:16 MP4", () => {
    const player = portal.player || "";
    expect(player).toContain('class="schedi-help-video-frame');
    expect(player).toContain("<video");
    expect(player).toContain('controls');
    expect(player).toContain("playsinline");
    expect(player).toContain('preload="metadata"');
    expect(player).toContain('src="/assets/help-videos/add-to-home-screen.mp4#t=0.1"');
    expect(player).toContain('title="Add Schedi to your Home Screen"');
    expect(player).not.toContain("<iframe");
    expect(player).not.toContain("youtube-nocookie.com");
    expect(html).toContain("aspect-ratio: 9 / 16");
  });

  it("plays every public help clip from local MP4s and keeps portrait markup", () => {
    const page = MARKETING_PAGES.find((item) => item.path === "/help");
    const rendered = renderMarketingPage(page!);
    const sources = rendered.match(/\/assets\/help-videos\/[a-z0-9-]+\.mp4(?:\?v=\d+)?(?:#t=0\.1)?/g) || [];
    const uniqueFiles = new Set(sources.map((src) => src.replace(/#t=0\.1$/, "")));
    expect(uniqueFiles).toEqual(new Set(HELP_SLUGS.map(videoSrc)));
    expect(rendered.match(/<video\b/g) || []).toHaveLength(24);
    expect(rendered).toContain("<video");
    expect(rendered).toContain('controls');
    expect(rendered).toContain("playsinline");
    expect(rendered).toContain('preload="metadata"');
    expect(rendered).not.toContain("youtube-nocookie.com");
    expect(rendered).not.toContain("<iframe");
    expect(rendered).toContain('id="add-to-home-screen"');
    expect(rendered.indexOf('id="add-to-home-screen"')).toBeLessThan(rendered.indexOf('id="owner-01-create-your-page"'));
    expect(rendered).toContain(">Add Schedi to your Home Screen<");
    expect(rendered).toContain("Install Schedi on your iPhone or Android home screen in seconds so your calendar and booking alerts are one tap away.");
    expect(rendered).toContain('src="/assets/help-videos/add-to-home-screen.mp4#t=0.1"');
    expect(rendered).toContain('src="/assets/help-videos/owner-01-create-your-page.mp4?v=17"');
    expect(rendered).toContain('poster="/assets/help-videos/owner-01-create-your-page.jpg?v=17"');
    expect(rendered).toContain('src="/assets/help-videos/client-booking-demo.mp4"');
    expect(rendered).toContain('poster="/assets/help-videos/client-booking-demo.jpg"');
    expect(rendered).not.toContain("client-booking-demo.mp4?v=");
    expect(rendered).not.toContain("add-to-home-screen.mp4?v=");
    expect(rendered).toContain(">Reports<");
    expect(rendered).toContain(">Time off and vacation<");
    expect(rendered).not.toContain("Appointments report");
    expect(rendered).not.toContain("Vacation and date blocks");
    expect(rendered).toContain('src="/assets/help-videos/owner-20-booking-alerts-iphone.mp4?v=17"');
    expect(rendered).toContain('title="Booking alerts on iPhone"');
    expect(rendered).toContain('src="/assets/help-videos/owner-22-booking-alerts-android.mp4?v=17"');
    expect(rendered).toContain("<strong>Booking alerts on Android (Chrome)</strong>. Turn on a pop-up in Chrome on Android when a booking comes in.");
    expect(rendered.indexOf("owner-22-booking-alerts-android")).toBeGreaterThan(rendered.indexOf("owner-20-booking-alerts-iphone"));
    expect(rendered.indexOf("owner-22-booking-alerts-android")).toBeLessThan(rendered.indexOf("owner-21-booking-qr-code"));
    expect(rendered).toContain('src="/assets/help-videos/owner-21-booking-qr-code.mp4?v=17"');
    expect(rendered).toContain("How to show, generate, download or print, and save your booking QR code.");
    expect(rendered).toContain("<strong>Booking alerts on iPhone</strong>. Turn on a pop-up on your iPhone when a booking comes in.");
    expect(rendered).toContain("<strong>Add a walk-in or phone booking</strong>. Log a walk-in or phone booking with the Walk-in toggle, saved-client suggest, open time slot, and payment status.");
    expect(rendered).toContain("<strong>Booking QR code</strong>. How to show, generate, download or print, and save your booking QR code.");
    expect(rendered).not.toMatch(/<\/strong> \./);
    expect(rendered).not.toMatch(/\(\d+:\d+\)/);
    expect(rendered).toContain("aspect-ratio:9/16");
  });

  it("drops the duration separator when a caption has no duration", () => {
    expect(helpVideoFigcaption("Booking alerts on iPhone", "", "Turn on a pop-up.")).toBe(
      "<strong>Booking alerts on iPhone</strong>. Turn on a pop-up.",
    );
    expect(helpVideoFigcaption("Booking QR code", "   ", "Save your code.")).toBe(
      "<strong>Booking QR code</strong>. Save your code.",
    );
    expect(helpVideoFigcaption("Booking QR code", "0:25", "Save your code.")).toBe(
      "<strong>Booking QR code</strong> (0:25). Save your code.",
    );
  });

  it("records the re-shot owner poster durations in the help-video manifest", () => {
    const manifest = JSON.parse(readFileSync(new URL("../site/assets/help-videos/manifest.json", import.meta.url), "utf8")) as {
      slug: string;
      duration: number;
    }[];
    const byManifestSlug = new Map(manifest.map((entry) => [entry.slug, entry]));
    expect(byManifestSlug.get("owner-01-create-your-page")?.duration).toBe(22.6);
    expect(byManifestSlug.get("owner-15-recurring-visits-pro")?.duration).toBe(23.7);
    expect(manifest.filter((entry) => entry.slug.startsWith("owner-"))).toHaveLength(22);
  });
});
