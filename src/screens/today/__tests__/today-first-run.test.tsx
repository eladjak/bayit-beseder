// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { NextStep } from "../NextStep";
import { TodayV2 } from "../TodayV2";
import { daysUntil } from "../useTodayModel";
import type { TaskRow } from "@/lib/types/database";

const data = vi.hoisted(() => ({ tasks: [] as unknown[], loading: false, error: null as string | null }));
const world = vi.hoisted(() => ({ rows: [] as unknown[], rowsError: null as unknown, home: "ready", actionError: null as string | null, loadError: null as string | null, asked: 0 }));
vi.mock("@/components/SupabaseProvider", () => { const client = { from: () => ({ select: () => ({ eq: () => ({ limit: async () => { world.asked++; return { data: world.rowsError ? null : world.rows, error: world.rowsError }; } }) }) }) }; return { useSupabase: () => client }; });
vi.mock("@/hooks/useCopy", () => ({ useCopy: () => ({ c: (key: string, v?: { count?: number }) => v?.count === undefined ? key : `${key}:${v.count}` }) }));
vi.mock("@/hooks/useTranslation", () => ({ useTranslation: () => ({ locale: "he" }) }));
vi.mock("@/components/v2/Illustration", () => ({ Illustration: () => null }));
vi.mock("@/screens/first-minute/FirstMinute", () => ({ FirstMinute: () => <p>first minute</p> }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: { id: "u", name: "Noa", household_id: "home" }, loading: false, refetch: vi.fn() }) }));
vi.mock("@/hooks/useHousehold", () => ({ useHousehold: () => ({ loading: false, status: world.home, household: { name: "Home" }, retry: vi.fn() }) }));
vi.mock("@/hooks/useHouseholdMembers", () => ({ useHouseholdMembers: () => ({ members: [] }) }));
vi.mock("@/hooks/useTasks", () => ({ useTasks: () => ({ ...data, refetch: vi.fn() }) }));
vi.mock("@/hooks/useCompletions", () => ({ useCompletions: () => ({ completions: [], loading: false, error: world.actionError, loadError: world.loadError, refetch: vi.fn(), isCompletedToday: () => false, markComplete: vi.fn(), undoComplete: vi.fn() }) }));
vi.mock("@/hooks/useCategories", () => ({ useCategories: () => ({ categoryMap: {} }) }));
vi.mock("@/hooks/useShoppingList", () => ({ useShoppingList: () => ({ items: [], storage: "server", loading: false, loadError: null }) }));
vi.mock("../TodayMeal", () => ({ TodayMeal: () => null }));

const task = (due_date: string | null) => ({ id: "t", title: "Laundry", household_id: "home", assigned_to: null, category_id: null, due_date, status: "pending", recurring: null, created_at: "2026-01-01" }) as unknown as TaskRow;
const step = (due: string | null) => render(<NextStep task={task(due)} today="2026-12-29" pending={false} checked={false} failed={false} onComplete={() => {}} />);

beforeEach(() => { localStorage.clear(); Object.assign(data, { tasks: [], loading: false, error: null }); Object.assign(world, { rows: [], rowsError: null, home: "ready", actionError: null, loadError: null, asked: 0 }); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
afterEach(cleanup);

const isOpen = () => screen.queryByText("first minute") !== null;
const show = async () => { const view = render(<TodayV2 />); await settle(); return view; };

it("opens the first minute for a new family with no tasks", async () => { await show(); expect(isOpen()).toBe(true); });
it("does not open it again once it was done", async () => { localStorage.setItem("bayit-beseder-onboarding-done", "true"); await show(); expect(isOpen()).toBe(false); });
it("does not open it for a family that has tasks", async () => { data.tasks = [task("2026-12-29")]; await show(); expect(isOpen()).toBe(false); expect(world.asked).toBe(0); });
it("does not trust an empty list when the home really has tasks", async () => { world.rows = [{ id: "t" }]; await show(); expect(world.asked).toBe(1); expect(isOpen()).toBe(false); });
it("does not open it when the question itself failed", async () => { world.rowsError = { message: "x" }; await show(); expect(world.asked).toBe(1); expect(isOpen()).toBe(false); });
it.each([["tasks failed", () => { data.error = "x"; }], ["still loading", () => { data.loading = true; }], ["home failed", () => { world.home = "error"; }]])("does not open it when %s", async (_, arrange) => {
  arrange(); await show(); expect(isOpen()).toBe(false);
});
it("does not open it over the offline notice", async () => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  try { await show(); expect(isOpen()).toBe(false); expect(screen.getByRole("alert").textContent).toContain("offline"); } finally { Reflect.deleteProperty(navigator, "onLine"); }
});
it("keeps it open while its own steps add tasks", async () => {
  const view = await show(); data.tasks = [task(null)]; view.rerender(<TodayV2 />); await settle(); expect(isOpen()).toBe(true);
});
it("keeps the day on screen when saving one task failed", async () => {
  data.tasks = [task("2026-12-29")]; world.actionError = "could not save"; await show(); expect(screen.getByText("Laundry")).toBeTruthy(); expect(screen.queryByRole("alert")).toBeNull();
});
it("shows the notice when the completions did not load", async () => {
  data.tasks = [task("2026-12-29")]; world.loadError = "x"; await show(); expect(screen.getByRole("alert").textContent).toContain("error"); expect(screen.queryByText("Laundry")).toBeNull();
});
it.each([["2026-12-29", "today"], ["2026-12-30", "tomorrow"], ["2026-12-28", "lateOne"], ["2026-12-24", "late:5"], [null, "noDate"]])("says %s as %s, never a machine date", (due, text) => {
  const { container } = step(due); expect(screen.getByText(text as string)).toBeTruthy(); expect(container.textContent).not.toMatch(/\d{4}-\d{2}/);
});
it("counts days across a month and a clock change", () => { expect(daysUntil("2027-01-01", "2026-12-29")).toBe(3); expect(daysUntil("2027-03-28", "2027-03-25")).toBe(3); });
