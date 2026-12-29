// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { FloatingCta, PulsingCtaButton, SocialProofSection } from "../landing-interactive";
import { StickyCta } from "../sticky-cta";

let leaveHero: () => void = () => {};
beforeEach(() => {
  const watchers: Array<(e: Array<{ isIntersecting: boolean }>) => void> = [];
  vi.stubGlobal("IntersectionObserver", class { constructor(cb: (typeof watchers)[number]) { watchers.push(cb); } observe() {} unobserve() {} disconnect() {} });
  leaveHero = () => act(() => watchers.forEach((cb) => cb([{ isIntersecting: false }])));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows one start button per screen size once the top is scrolled away", () => {
  render(<><div id="hero-section" /><FloatingCta /><StickyCta /></>);
  leaveHero();
  const boxes = screen.getAllByText(/התחילו בחינם/).map((link) => link.closest(".fixed")!.className.split(/\s+/));
  expect(boxes).toHaveLength(2);
  const phoneOnly = boxes.filter((c) => c.includes("md:hidden"));
  const wideOnly = boxes.filter((c) => c.includes("hidden") && c.includes("md:block"));
  expect([phoneOnly.length, wideOnly.length]).toEqual([1, 1]);
});

it("does not promise numbers that are updated weekly", () => {
  const { container } = render(<SocialProofSection />);
  expect(container.textContent).not.toMatch(/מתעדכנים|במספרים/);
});

it("leads every start button to the same place as the main one: the first week", () => {
  render(<><div id="hero-section" /><FloatingCta /><StickyCta /><PulsingCtaButton /></>);
  leaveHero();
  const targets = screen.getAllByText(/התחילו בחינם/).map((node) => node.closest("a")!.getAttribute("href"));
  expect(targets).toEqual(["/first-week", "/first-week", "/first-week"]);
});
