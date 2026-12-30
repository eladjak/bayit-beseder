"use client";

import {
  Calendar,
  Wand2,
  Plus,
  LayoutGrid,
  List,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { useTranslation } from "@/hooks/useTranslation";
import { ShareButton } from "@/components/share-button";
import { useFirstVisit } from "@/hooks/useFirstVisit";
import { FeatureTooltip } from "@/components/feature-tooltip";

interface WeeklyHeaderStats {
  total: number;
  completionRate: number;
  myTasks: number;
  partnerTasks: number;
}

interface WeeklyHeaderProps {
  weekRange: string;
  stats: WeeklyHeaderStats;
  zoneMode: boolean;
  calendarConnected: boolean;
  calendarEventsCount: number;
  partnerName?: string;
  onOpenWizard: () => void;
  onToggleZoneMode: () => void;
  onOpenZonePicker: () => void;
}

export function WeeklyHeader({
  weekRange,
  stats,
  zoneMode,
  calendarConnected,
  calendarEventsCount,
  partnerName,
  onOpenWizard,
  onToggleZoneMode,
  onOpenZonePicker,
}: WeeklyHeaderProps) {
  const { t } = useTranslation();
  const { isFirstVisit: showWizardTip, dismiss: dismissWizardTip } = useFirstVisit("weekly");

  function handleWizardClick() {
    dismissWizardTip();
    onOpenWizard();
  }

  return (
    <div className="rounded-b-[2rem] bg-surface border-b border-border px-4 pt-6 pb-5 overflow-hidden">
      <div className="flex flex-col gap-4 mb-4 relative z-10 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-foreground tracking-tight">
              {t("weekly.title")} 🗓️
            </h1>
            <ShareButton
              title={t("share.weeklyPlan")}
              text={t("share.weeklyText")}
              url={
                typeof window !== "undefined"
                  ? window.location.href
                  : "https://www.bayitbeseder.com"
              }
              className="!min-h-11 !min-w-11 !bg-surface-hover !text-foreground border border-border hover:!bg-border/40"
            />
          </div>
          <p className="text-sm font-medium text-muted mt-0.5">{weekRange}</p>
          <p className="text-sm text-muted mt-1">{t("weekly.subtitle")}</p>
        </div>

        <div className="flex flex-col gap-2 lg:items-end">
          {/* Primary CTA: wizard OR manual */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full lg:w-auto">
              <button
                type="button"
                onClick={handleWizardClick}
                className="relative flex min-h-11 w-full items-center justify-center gap-2 px-4 py-2 rounded-xl bg-primary hover:bg-primary-dark dark:bg-primary-dark text-white text-sm font-bold shadow-sm active:scale-95 transition-transform"
                title={t("weekly.wizardCreateTitle")}
              >
                <Wand2 className="w-4 h-4" />
                <span>{t("weekly.wizardCta")}</span>
              </button>
              <FeatureTooltip
                visible={showWizardTip}
                text="לחצו כאן כדי ליצור תוכנית שבועית אוטומטית!"
                onDismiss={dismissWizardTip}
                position="below"
                className="max-lg:!relative max-lg:!w-full max-lg:!max-w-none"
              />
            </div>
            {/* Alopik v2 — secondary path to personalize before planning (per Elad 24.5) */}
            <Link
              href="/settings#pets"
              className="flex min-h-11 items-center gap-1.5 px-3.5 py-2 rounded-xl bg-surface-hover text-foreground text-sm font-medium border border-border hover:bg-border/40 active:scale-95 transition-transform"
              title="התאם את החבר/ה שלך לדרך והרקעים"
              aria-label="העדפות חוויה — חבר/ה לדרך ורקעים"
            >
              <span aria-hidden="true">🐾</span>
              <span>העדפות</span>
            </Link>
            <button
              type="button"
              onClick={() => toast.info(t("weekly.manualModeToast"))}
              className="flex min-h-11 items-center gap-2 px-3.5 py-2 rounded-xl bg-surface-hover text-foreground text-sm font-medium border border-border hover:bg-border/40 active:scale-95 transition-transform"
              title={t("weekly.manualModeTitle")}
            >
              <Plus className="w-4 h-4" />
              <span>{t("weekly.manualMode")}</span>
            </button>
          </div>

          {/* Secondary controls row */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleZoneMode}
              className={`flex min-h-11 items-center gap-1.5 px-3 py-2 rounded-xl border text-sm font-medium transition-colors active:scale-95 ${
                zoneMode
                  ? "bg-primary/10 border-primary/30 text-primary dark:text-primary-light"
                  : "bg-surface-hover border-border text-foreground hover:bg-border/40"
              }`}
              title={t("weekly.zoneMode")}
            >
              {zoneMode ? (
                <LayoutGrid className="w-4 h-4" />
              ) : (
                <List className="w-4 h-4" />
              )}
              <span>
                {zoneMode ? t("weekly.viewZones") : t("weekly.viewList")}
              </span>
            </button>
            {zoneMode && (
              <button
                type="button"
                onClick={onOpenZonePicker}
                className="flex min-h-11 items-center gap-1.5 px-3 py-2 bg-surface-hover rounded-xl border border-border text-foreground text-sm font-medium hover:bg-border/40 transition-colors active:scale-95"
                title={t("weekly.configureZonesTitle")}
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>
                  {t("weekly.viewZones")}
                </span>
              </button>
            )}
            <div className="flex min-h-11 items-center gap-1.5 px-3 py-2 bg-surface-hover rounded-xl border border-border text-foreground text-sm font-medium">
              <Calendar className="w-4 h-4 text-muted" />
              <span>
                {stats.total} {t("weekly.taskCount")}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Week summary stats */}
      <div className={`grid gap-2 ${calendarConnected ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
        <div className="bg-background border border-border rounded-xl px-3 py-2.5">
          <div className="text-sm text-muted mb-0.5">{t("weekly.statCompleted")}</div>
          <div className="text-lg font-bold text-foreground tabular-nums">{stats.completionRate}%</div>
        </div>
        <div className="bg-background border border-border rounded-xl px-3 py-2.5">
          <div className="text-sm text-muted mb-0.5">{t("weekly.statMine")}</div>
          <div className="text-lg font-bold text-foreground tabular-nums">{stats.myTasks}</div>
        </div>
        <div className="bg-background border border-border rounded-xl px-3 py-2.5">
          <div className="text-sm text-muted mb-0.5">
            {partnerName || t("weekly.statPartnerFallback")}
          </div>
          <div className="text-lg font-bold text-foreground tabular-nums">{stats.partnerTasks}</div>
        </div>
        {calendarConnected && (
          <div className="bg-background border border-border rounded-xl px-3 py-2.5">
            <div className="text-sm text-muted mb-0.5">{t("weekly.statCalendar")}</div>
            <div className="text-lg font-bold text-foreground tabular-nums">{calendarEventsCount}</div>
          </div>
        )}
      </div>
    </div>
  );
}
