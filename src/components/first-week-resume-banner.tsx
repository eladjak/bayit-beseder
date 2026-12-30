"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CalendarCheck, X } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import {
  canResumeFirstWeekAfterConfirm,
  clearFirstWeekConfirmReturn,
} from "@/lib/first-week/resume";

/**
 * Narrowly scoped fallback for users who registered from /first-week,
 * confirmed their email in the same browser, and landed on /dashboard
 * because the email confirmation redirect omitted ?next=/first-week.
 * Never forces a redirect; offers a dismissible link back to /first-week.
 */
export function FirstWeekResumeBanner() {
  const { locale } = useTranslation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(canResumeFirstWeekAfterConfirm());
  }, []);

  const handleResume = useCallback(() => {
    clearFirstWeekConfirmReturn();
    setVisible(false);
  }, []);

  const handleDismiss = useCallback(() => {
    clearFirstWeekConfirmReturn();
    setVisible(false);
  }, []);

  if (!visible) return null;

  const isEn = locale === "en";

  return (
    <div
      role="region"
      aria-label={isEn ? "Resume your first-week draft" : "חזרה לטיוטת השבוע הראשון"}
      data-testid="first-week-resume-banner"
      dir={isEn ? "ltr" : "rtl"}
      className="mx-4 mt-2 mb-3"
    >
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary/20 bg-primary/10 p-3.5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/20 text-primary">
          <CalendarCheck className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-44 flex-1">
          <p className="text-sm font-semibold text-foreground">
            {isEn ? "Your first-week draft is waiting" : "השבוע הראשון שלכם מחכה"}
          </p>
          <p className="mt-0.5 text-xs leading-5 text-muted">
            {isEn
              ? "Your draft is still saved in this browser. Return to save it to your home."
              : "הטיוטה שהכנתם שמורה בדפדפן הזה. אפשר לחזור אליה ולשמור בבית."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/first-week"
            onClick={handleResume}
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-xs font-semibold text-white transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {isEn ? "Resume draft" : "להמשיך לטיוטה"}
          </Link>
          <button
            type="button"
            onClick={handleDismiss}
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border bg-surface px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {isEn ? "Not now" : "לא עכשיו"}
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label={isEn ? "Dismiss first-week resume banner" : "סגירת הודעת חזרה לטיוטה"}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl text-muted transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
