// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import sitemap from "../app/sitemap";

const read = (file: string) => readFileSync(file, "utf8");
const base = "https://www.bayitbeseder.com";
const expected = ["", "/blog", "/contact", "/privacy", "/terms"];

describe("public sitemap and private navigation", () => {
  it("lists only the five indexable page URLs in both sitemap sources", () => {
    const dynamic = sitemap().map(({ url }) => new URL(url).pathname.replace(/\/$/, ""));
    const staticXml = read("public/sitemap.xml");
    const staticPaths = [...staticXml.matchAll(/<loc>(.*?)<\/loc>/g)]
      .map(([, url]) => new URL(url).pathname.replace(/\/$/, ""));
    expect(dynamic).toEqual(expected);
    expect(staticPaths).toEqual(expected);
    expect(sitemap().every(({ url }) => url.startsWith(base) && !url.includes("#"))).toBe(true);
    expect(staticXml).not.toContain("#");
  });

  it("keeps private navigation links while marking them nofollow", () => {
    const home = read("src/app/page.tsx");
    for (const path of ["dashboard", "tasks", "shopping", "weekly", "stats"]) {
      expect(home).toContain(`<Link rel="nofollow" href="/${path}"`);
    }
    const blog = read("src/app/blog/blog-content.tsx");
    expect(blog).toContain('<Link rel="nofollow" href="/dashboard"');
    expect(blog).toMatch(/href=\{cta\.href\}\s+rel="nofollow"/);
    const destinations = [...blog.matchAll(/href: "([^"]+)"/g)].map(([, href]) => href);
    expect(destinations.length).toBeGreaterThan(0);
    expect(destinations.every((href) => ["/weekly", "/tasks", "/settings"].includes(href))).toBe(true);
  });
});
