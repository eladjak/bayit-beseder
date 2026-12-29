// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { NextStep } from "../NextStep";
import { TodayV2 } from "../TodayV2";
import { daysUntil } from "../useTodayModel";
import type { TaskRow } from "@/lib/types/database";

const data = vi.hoisted(() => ({ tasks: [] as unknown[], loading: false, error: null as string | null }));
vi.mock("@/hooks/useCopy", () => ({ useCopy: () => ({ c: (key: string, v?: { count?: number }) => v?.count === undefined ? key : `${key}:${v.count}` }) }));
vi.mock("@/hooks/useTranslation", () => ({ useTranslation: () => ({ locale: "he" }) }));
vi.mock("@/components/v2/Illustration", () => ({ Illustration: () => null }));
vi.mock("@/screens/first-minute/FirstMinute", () => ({ FirstMinute: () => <p>first minute</p> }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "u", name: "Noa", household_id: "home" }, loading: false, refetch: vi.fn() }) }));
vi.mock("@/hooks/useHousehold", () => ({ useHousehold: () => ({ loading: false, status: "ready", household: { name: "Home" }, retry: vi.fn() }) }));
vi.mock("@/hooks/useHouseholdMembers", () => ({ useHouseholdMembers: () => ({ members: [] }) }));
vi.mock("@/hooks/useTasks", () => ({ useTasks: () => ({ ...data, refetch: vi.fn() }) }));
vi.mock("@/hooks/useCompletions", () => ({ useCompletions: () => ({ completions: [], loading: false, error: null, refetch: vi.fn(), isCompletedToday: () => false, markComplete: vi.fn(), undoComplete: vi.fn() }) }));
vi.mock("@/hooks/useCategories", () => ({ useCategories: () => ({ categoryMap: {} }) }));
vi.mock("@/hooks/useShoppingList", () => ({ useShoppingList: () => ({ items: [], storage: "server", loading: false, loadError: null }) }));
vi.mock("../TodayMeal", () => ({ TodayMeal: () => null }));

const task = (due_date: string | null) => ({ id: "t", title: "Laundry", household_id: "home", assigned_to: null, category_id: null, due_date, status: "pending", recurring: null, created_at: "2026-01-01" }) as unknown as TaskRow;
const step = (due: string | null) => render(<NextStep task={task(due)} today="2026-12-29" pending={false} checked={false} failed={false} onComplete={() => {}} />);

beforeEach(() => { localStorage.clear(); Object.assign(data, { tasks: [], loading: false, error: null }); });
afterEach(cleanup);

it("opens the first minute for a new family with no tasks", () => { render(<TodayV2 />); expect(screen.getByText("first minute")).toBeTruthy(); });
it("does not open it again once it was done", () => { localStorage.setItem("bayit-beseder-onboarding-done", "true"); render(<TodayV2 />); expect(screen.queryByText("first minute")).toBeNull(); });
it("does not open it for a family that has tasks", () => { data.tasks = [task("2026-12-29")]; render(<TodayV2 />); expect(screen.queryByText("first minute")).toBeNull(); });
it("does not take a failed or unfinished load for an empty home", () => {
  data.error = "x"; render(<TodayV2 />); expect(screen.queryByText("first minute")).toBeNull(); cleanup();
  Object.assign(data, { error: null, loading: true }); render(<TodayV2 />); expect(screen.queryByText("first minute")).toBeNull();
});
it("keeps the first minute open while its own steps add tasks", () => {
  const view = render(<TodayV2 />); data.tasks = [task(null)]; view.rerender(<TodayV2 />); expect(screen.getByText("first minute")).toBeTruthy();
});
it.each([["2026-12-29", "today"], ["2026-12-30", "tomorrow"], ["2026-12-28", "lateOne"], ["2026-12-24", "late:5"], [null, "noDate"]])("says %s as %s, never a machine date", (due, text) => {
  const { container } = step(due); expect(screen.getByText(text as string)).toBeTruthy(); expect(container.textContent).not.toMatch(/\d{4}-\d{2}/);
});
it("counts days across a month and a clock change", () => { expect(daysUntil("2027-01-01", "2026-12-29")).toBe(3); expect(daysUntil("2027-03-28", "2027-03-25")).toBe(3); });
