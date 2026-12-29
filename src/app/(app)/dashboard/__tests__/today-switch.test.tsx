// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

// The one rule that protects families on the live site: only an explicit "on" shows the new screen.
const flag = vi.hoisted(() => ({ value: null as boolean | null }));
vi.mock("@/hooks/useNewUi", () => ({ useNewUi: () => flag.value }));
vi.mock("@/screens/today/TodayV2", () => ({ TodayV2: () => <p>new today</p> }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => { throw new Error("old screen rendered"); } }));

import DashboardPage from "../page";

afterEach(cleanup);

it.each([null, false])("keeps the old screen while the switch is %s", (value) => {
  flag.value = value;
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(() => render(<DashboardPage />)).toThrow("old screen rendered");
  expect(screen.queryByText("new today")).toBeNull();
  quiet.mockRestore();
});

it("shows the new screen when the switch is on", () => {
  flag.value = true;
  render(<DashboardPage />);
  expect(screen.getByText("new today")).toBeTruthy();
});
