"use client";

import { useEffect, useMemo, useState } from "react";
import { MotionConfig } from "framer-motion";
import { useProfile } from "@/hooks/useProfile";
import { usePetCollectionSync, useBackgroundCollectionSync } from "@/hooks/usePetCollectionSync";
import { registerKonamiListener } from "@/lib/easter-eggs";
import { toast } from "sonner";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { BottomNav } from "@/components/bottom-nav";
import { AuthGuard } from "@/components/AuthGuard";
import { ConsentGuard } from "@/components/privacy/ConsentGuard";
import { NotificationBanner } from "@/components/NotificationBanner";
import { ServiceWorkerRegistrar } from "@/components/ServiceWorkerRegistrar";
import { ServiceWorkerUpdateToast } from "@/components/ServiceWorkerUpdateToast";
import { PageTransition } from "@/components/page-transition";
import { SupabaseProvider } from "@/components/SupabaseProvider";
import { PWAInstallBanner } from "@/components/pwa-install-banner";
import { FirstWeekResumeBanner } from "@/components/first-week-resume-banner";
import { LanguageToggle } from "@/components/language-toggle";
import { KeyboardShortcutsHelp } from "@/components/keyboard-shortcuts-help";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { NotificationCenter } from "@/components/notifications/NotificationCenter";
import { useNotifications } from "@/hooks/useNotifications";
import { useTranslation } from "@/hooks/useTranslation";
import { ONBOARDING_DONE_EVENT } from "@/hooks/useFirstVisit";
import { useAssistantVisibility } from "@/hooks/useAssistantVisibility";

// Lazy-load the AI chat components to keep the initial bundle lean
const ChatFAB = dynamic(
  () => import("@/components/ai-chat/chat-fab").then((m) => ({ default: m.ChatFAB })),
  { ssr: false },
);

const ChatDrawer = dynamic(
  () => import("@/components/ai-chat/chat-drawer").then((m) => ({ default: m.ChatDrawer })),
  { ssr: false },
);

// Alopik v2 #1: Quick Love button (FAB). Lazy-loaded to keep initial bundle lean.
const QuickLoveButton = dynamic(
  () => import("@/components/quick-love-button").then((m) => ({ default: m.QuickLoveButton })),
  { ssr: false },
);

// Alopik v2 #2: Daily Surprise Box. Lazy-loaded.
const SurpriseBox = dynamic(
  () => import("@/components/surprise-box").then((m) => ({ default: m.SurpriseBox })),
  { ssr: false },
);

// Alopik v2 Phase 2: Weekly Wheel of Fortune (Friday-Sat). Lazy-loaded.
const WeeklyWheel = dynamic(
  () => import("@/components/gamification/weekly-wheel").then((m) => ({ default: m.WeeklyWheel })),
  { ssr: false },
);

// Alopik v2 Phase 3 #7: Active pet badge in top utility bar.
const ActivePetBadge = dynamic(
  () => import("@/components/pets/active-pet-badge").then((m) => ({ default: m.ActivePetBadge })),
  { ssr: false },
);

// Alopik v2 Phase 3: Celebration toast for newly-unlocked pets/backgrounds.
const CelebrationToast = dynamic(
  () => import("@/components/celebration-toast").then((m) => ({ default: m.CelebrationToast })),
  { ssr: false },
);

// Alopik v2 Loop L: Welcome Gift modal — auto-pops after onboarding once.
const WelcomeGiftModal = dynamic(
  () => import("@/components/welcome-gift").then((m) => ({ default: m.WelcomeGiftModal })),
  { ssr: false },
);

// Alopik v2 #3: Onboarding Wizard. Lazy-loaded.
const OnboardingWizard = dynamic(
  () => import("@/components/onboarding/onboarding-wizard").then((m) => ({ default: m.OnboardingWizard })),
  { ssr: false },
);

function AppLayoutInner({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const normalizedPath = (pathname ?? "").replace(/\/+$/, "");
  const isDashboard = normalizedPath === "/dashboard";
  const isWeekly = normalizedPath === "/weekly";
  const { locale } = useTranslation();
  const [chatOpen, setChatOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const { notifications, unreadCount, markAsRead, markAllAsRead, dismiss } = useNotifications();
  // Whether the floating AI-assistant bubble is shown at all — a persisted,
  // explicit user choice (toggle lives in Settings). The keyboard shortcut
  // (Ctrl+/) and the assistant's own drawer still work regardless; this only
  // controls the always-on floating entry point, which some users want off
  // their screen entirely, especially once they've learned the shortcut.
  const { visible: assistantVisible } = useAssistantVisibility();

  // Alopik v2 #3: Show onboarding wizard once per user (localStorage flag).
  //
  // It must QUEUE BEHIND the conversational household-setup wizard on the
  // dashboard. Both used to open at once, and because the setup wizard renders
  // above it, the tour's own "דלג"/"סגור" controls were physically unclickable —
  // a first-run user was stuck looking at a dialog they could not dismiss.
  // Poll the setup flag so the tour opens the moment setup is done or skipped.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (localStorage.getItem("bayit-onboarding-done-v1")) return;

    const timer = window.setTimeout(() => setOnboardingOpen(true), 0);
    return () => window.clearTimeout(timer);
  }, []);

  // Whether the dashboard's household-setup wizard is currently on screen.
  //
  // This is a CONTINUOUS condition, not a one-shot check with a grace period.
  // The setup wizard is dynamically imported and gated on tasks loading, so it
  // can appear AFTER the tour has already opened — a timed guess loses that race
  // (verified: a 1500ms grace still produced two stacked dialogs). Suppressing
  // the tour for as long as the wizard is present cannot race.
  const [setupWizardVisible, setSetupWizardVisible] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const check = () => setSetupWizardVisible(!!document.querySelector("[data-setup-wizard]"));
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  // Alopik v2 Phase 3: auto-unlock pets + backgrounds when streak advances
  const { profile, loading: profileLoading } = useProfile();
  const streak = profileLoading ? null : (profile?.streak ?? 0);
  const newPets = usePetCollectionSync(streak);
  const newBgs = useBackgroundCollectionSync(streak);

  const celebrationItems = useMemo(
    () => [
      ...newPets.map((p) => ({ id: `pet-${p.id}`, emoji: p.emoji, title: p.name })),
      ...newBgs.map((b) => ({ id: `bg-${b.id}`, emoji: b.emoji, title: b.name, subtitle: "רקע חדש נפתח" })),
    ],
    [newPets, newBgs],
  );

  // Easter egg: Konami code unlocks epic tier
  useEffect(() => {
    const cleanup = registerKonamiListener(() => {
      toast.success("🐉 קוד הקונאמי! פתחת את הדרקון והחדים-קרן! 🦄");
    });
    return cleanup;
  }, []);

  useKeyboardShortcuts({
    onNewTask: () => router.push("/tasks"),
    onOpenAIChat: () => setChatOpen(true),
    onEscape: () => {
      if (chatOpen) setChatOpen(false);
      if (shortcutsOpen) setShortcutsOpen(false);
    },
    onShowHelp: () => setShortcutsOpen(true),
  });

  return (
    <div className="min-h-dvh bg-background lg:pr-56">
      {/* Skip to main content — visible on keyboard focus, RTL-aware */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:right-4 focus:z-[100] focus:bg-primary focus:text-white focus:px-4 focus:py-2 focus:rounded-lg focus:shadow-lg focus:outline-none"
      >
        דלג לתוכן הראשי
      </a>
      {/* Global utility bar — bell + language toggle, sticky top bar inside content flow */}
      <div className={`sticky top-0 z-40 flex bg-background items-center gap-1.5 px-3 py-1.5 max-w-lg sm:max-w-xl mx-auto justify-end ${isWeekly ? "md:max-w-none xl:max-w-[1440px]" : "lg:max-w-2xl"}`}>
        <button type="button" onClick={() => setChatOpen(true)} className="min-h-11 rounded-xl px-3 text-sm font-semibold text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary">{locale === "en" ? "Ask the assistant" : "עזרה מהעוזר"}</button>
        <ActivePetBadge onClick={() => router.push("/settings#pets")} />
        <LanguageToggle />
        <NotificationCenter
          notifications={notifications}
          unreadCount={unreadCount}
          markAsRead={markAsRead}
          markAllAsRead={markAllAsRead}
          dismiss={dismiss}
        />
      </div>
      <NotificationBanner />
      <PWAInstallBanner />
      <ServiceWorkerRegistrar />
      <ServiceWorkerUpdateToast />
      <main id="main-content" className={`mx-auto max-w-lg pb-[calc(7rem+env(safe-area-inset-bottom,0px))] sm:max-w-xl lg:pb-12 ${isWeekly ? "md:max-w-none xl:max-w-[1440px]" : "lg:max-w-4xl"}`}>
      {/* Alopik v2 #3: Adult-toned onboarding wizard (once per user, re-trigger from settings) */}
      <OnboardingWizard
        open={isDashboard && onboardingOpen && !setupWizardVisible}
        onClose={() => {
          setOnboardingOpen(false);
          if (typeof window !== "undefined") {
            localStorage.setItem("bayit-onboarding-done-v1", "1");
            window.dispatchEvent(new Event(ONBOARDING_DONE_EVENT));
          }
        }}
        onComplete={() => {
          setOnboardingOpen(false);
          if (typeof window !== "undefined") {
            localStorage.setItem("bayit-onboarding-done-v1", "1");
            window.dispatchEvent(new Event(ONBOARDING_DONE_EVENT));
          }
        }}
      />

        {isDashboard && <FirstWeekResumeBanner />}
        <PageTransition>{children}</PageTransition>
        <WelcomeGiftModal />
      <details id="house-tools" className="mx-auto mt-4 max-w-lg px-4 lg:max-w-4xl">
        <summary className="flex min-h-12 cursor-pointer items-center rounded-xl border border-border bg-surface px-4 font-semibold focus-visible:outline-2 focus-visible:outline-primary">{locale === "en" ? "Household tools" : "כלי הבית"}</summary>
        <div className="flex flex-wrap gap-2 py-3"><QuickLoveButton /><SurpriseBox /><WeeklyWheel /></div>
      </details>
      </main>
      <BottomNav />

      {/* AI Chat floating button — hidden when the user turned it off in
          Settings (persisted; see useAssistantVisibility). panelOpen tells
          it whether the full drawer is open, so it knows not to show a
          reaction peek for something the user is already looking at. */}
      {assistantVisible && <ChatFAB onClick={() => setChatOpen(true)} panelOpen={chatOpen} />}


      {/* Alopik v2 Phase 3: Celebration toast for new pet/background unlocks */}
      <CelebrationToast items={celebrationItems} />


      {/* AI Chat drawer */}
      <ChatDrawer open={chatOpen} onClose={() => setChatOpen(false)} />

      {/* Keyboard shortcuts help modal */}
      <KeyboardShortcutsHelp
        isOpen={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SupabaseProvider>
      <AuthGuard allowDemo={false}>
        {/* Privacy gate: nothing below renders until the current policy is accepted. */}
        <ConsentGuard>
          <MotionConfig reducedMotion="user">
            <AppLayoutInner>{children}</AppLayoutInner>
          </MotionConfig>
        </ConsentGuard>
      </AuthGuard>
    </SupabaseProvider>
  );
}
