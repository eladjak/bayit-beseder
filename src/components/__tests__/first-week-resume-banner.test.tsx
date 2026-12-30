import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  FIRST_WEEK_DRAFT_KEY,
  FIRST_WEEK_RESUME_MARKER_KEY,
  FIRST_WEEK_RESUME_TTL_MS,
  markFirstWeekConfirmReturn,
} from "@/lib/first-week/resume";

vi.mock("@/hooks/useTranslation", () => ({
  useTranslation: () => ({ locale: "he", t: (k: string) => k }),
}));

import { FirstWeekResumeBanner } from "../first-week-resume-banner";

const VALID_DRAFT = JSON.stringify({
  week: [0, 1, 2, 3, 4, 5, 6],
  servings: 2,
  pantry: [],
  owner: "אני",
  weekStart: "2027-01-03",
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("FirstWeekResumeBanner", () => {
  it("does not render for a generic existing draft without confirmation intent", async () => {
    localStorage.setItem(FIRST_WEEK_DRAFT_KEY, VALID_DRAFT);
    render(<FirstWeekResumeBanner />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId("first-week-resume-banner")).toBeNull();
  });

  it("renders a dismissible link to /first-week when confirmation return is pending", async () => {
    localStorage.setItem(FIRST_WEEK_DRAFT_KEY, VALID_DRAFT);
    markFirstWeekConfirmReturn(Date.now(), localStorage);

    render(<FirstWeekResumeBanner />);
    await waitFor(() => expect(screen.getByTestId("first-week-resume-banner")).toBeTruthy());

    const link = screen.getByRole("link", { name: "להמשיך לטיוטה" });
    expect(link.getAttribute("href")).toBe("/first-week");

    fireEvent.click(link);
    expect(localStorage.getItem(FIRST_WEEK_RESUME_MARKER_KEY)).toBeNull();
    expect(screen.queryByTestId("first-week-resume-banner")).toBeNull();
  });

  it("clears the marker and hides when dismissed", async () => {
    localStorage.setItem(FIRST_WEEK_DRAFT_KEY, VALID_DRAFT);
    markFirstWeekConfirmReturn(Date.now(), localStorage);

    render(<FirstWeekResumeBanner />);
    await waitFor(() => expect(screen.getByTestId("first-week-resume-banner")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "לא עכשיו" }));
    expect(localStorage.getItem(FIRST_WEEK_RESUME_MARKER_KEY)).toBeNull();
    expect(screen.queryByTestId("first-week-resume-banner")).toBeNull();
  });

  it("does not render and clears an expired marker", async () => {
    localStorage.setItem(FIRST_WEEK_DRAFT_KEY, VALID_DRAFT);
    markFirstWeekConfirmReturn(Date.now() - FIRST_WEEK_RESUME_TTL_MS - 1_000, localStorage);

    render(<FirstWeekResumeBanner />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId("first-week-resume-banner")).toBeNull();
    expect(localStorage.getItem(FIRST_WEEK_RESUME_MARKER_KEY)).toBeNull();
  });
});
