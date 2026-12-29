import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

const nav = vi.hoisted(() => ({ pathname: "/dashboard", push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  usePathname: () => nav.pathname,
}));

vi.mock("next/dynamic", () => ({
  default: (loader: () => Promise<unknown>) => {
    const src = loader.toString();
    if (src.includes("onboarding-wizard")) {
      return function MockOnboardingWizard({ open, onClose }: { open: boolean; onClose: () => void }) {
        if (!open) return null;
        return (
          <div data-testid="onboarding-tour">
            <button type="button" onClick={onClose}>close-tour</button>
          </div>
        );
      };
    }
    return () => null;
  },
}));

vi.mock("framer-motion", () => ({
  MotionConfig: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/hooks/useProfile", () => ({ useProfile: () => ({ profile: null, loading: false }) }));
vi.mock("@/hooks/usePetCollectionSync", () => ({
  usePetCollectionSync: () => [],
  useBackgroundCollectionSync: () => [],
}));
vi.mock("@/lib/easter-eggs", () => ({ registerKonamiListener: () => () => {} }));
vi.mock("@/components/bottom-nav", () => ({ BottomNav: () => null }));
vi.mock("@/components/AuthGuard", () => ({ AuthGuard: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/privacy/ConsentGuard", () => ({ ConsentGuard: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/NotificationBanner", () => ({ NotificationBanner: () => null }));
vi.mock("@/components/ServiceWorkerRegistrar", () => ({ ServiceWorkerRegistrar: () => null }));
vi.mock("@/components/ServiceWorkerUpdateToast", () => ({ ServiceWorkerUpdateToast: () => null }));
vi.mock("@/components/page-transition", () => ({ PageTransition: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/SupabaseProvider", () => ({ SupabaseProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/pwa-install-banner", () => ({ PWAInstallBanner: () => null }));
vi.mock("@/components/language-toggle", () => ({ LanguageToggle: () => null }));
vi.mock("@/components/keyboard-shortcuts-help", () => ({ KeyboardShortcutsHelp: () => null }));
vi.mock("@/hooks/useKeyboardShortcuts", () => ({ useKeyboardShortcuts: () => {} }));
vi.mock("@/components/notifications/NotificationCenter", () => ({ NotificationCenter: () => null }));
vi.mock("@/hooks/useNotifications", () => ({
  useNotifications: () => ({ notifications: [], unreadCount: 0, markAsRead: vi.fn(), markAllAsRead: vi.fn(), dismiss: vi.fn() }),
}));
vi.mock("@/hooks/useTranslation", () => ({ useTranslation: () => ({ locale: "he", t: (k: string) => k }) }));
vi.mock("@/hooks/useAssistantVisibility", () => ({ useAssistantVisibility: () => ({ visible: false }) }));

import AppLayout from "../layout";

beforeEach(() => {
  cleanup();
  localStorage.clear();
  nav.pathname = "/dashboard";
});

describe("OnboardingWizard route gating", () => {
  it("does not show the welcome tour on non-dashboard routes", async () => {
    nav.pathname = "/shopping";
    render(<AppLayout><div>shopping</div></AppLayout>);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId("onboarding-tour")).toBeNull();
    expect(localStorage.getItem("bayit-onboarding-done-v1")).toBeNull();
  });

  it("shows the welcome tour on /dashboard and remembers dismissal", async () => {
    nav.pathname = "/dashboard";
    render(<AppLayout><div>dashboard</div></AppLayout>);
    await waitFor(() => expect(screen.getByTestId("onboarding-tour")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "close-tour" }));
    expect(screen.queryByTestId("onboarding-tour")).toBeNull();
    expect(localStorage.getItem("bayit-onboarding-done-v1")).toBe("1");
  });
});
