"use client";

import { useState } from "react";
import Image from "next/image";
import { motion, AnimatePresence } from "framer-motion";
import { Check, Clock, Trash2, RefreshCw } from "lucide-react";
import { CATEGORY_ILLUSTRATIONS } from "@/lib/categories";
import { getCategoryColor, getCategoryLabel } from "@/lib/seed-data";
import { haptic } from "@/lib/haptics";
import { useTranslation } from "@/hooks/useTranslation";

export interface TaskItem {
  id: string;
  title: string;
  category: string;
  estimated_minutes: number;
  assigned_to_name?: string;
  completed: boolean;
  points?: number;
  assigned_to?: string | null;
}

interface TodayOverviewProps {
  tasks: TaskItem[];
  onToggle: (taskId: string) => Promise<void>;
  onClaim?: (taskId: string) => Promise<void>;
  onClearCompleted?: () => void;
  currentUserId?: string;
  /** Max tasks to show before "show more" button. 0 = show all. */
  maxItems?: number;
  heading?: string;
  single?: boolean;
}

const listVariants = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.06,
      delayChildren: 0.1,
    },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 12, scale: 0.97 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      type: "spring" as const,
      stiffness: 400,
      damping: 25,
    },
  },
  exit: {
    opacity: 0,
    x: -60,
    scale: 0.95,
    transition: { duration: 0.2 },
  },
};

export function TodayOverview({ tasks, onToggle, onClaim, onClearCompleted, currentUserId, maxItems = 0, heading, single = false }: TodayOverviewProps) {
  const { t, locale } = useTranslation();
  const [completing, setCompleting] = useState<string | null>(null);
  const [optimisticCompleted, setOptimisticCompleted] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState(false);

  async function handleToggle(taskId: string) {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;

    // Optimistic UI update
    const wasCompleted = task.completed || optimisticCompleted.has(taskId);
    const newOptimistic = new Set(optimisticCompleted);

    if (wasCompleted) {
      newOptimistic.delete(taskId);
    } else {
      newOptimistic.add(taskId);
    }

    setOptimisticCompleted(newOptimistic);
    setCompleting(taskId);
    try {
      // Wait for the parent handler to complete
      await onToggle(taskId);
      haptic("success");
      // Success - keep the optimistic state
    } catch (error) {
      // Rollback on failure
      setOptimisticCompleted(optimisticCompleted);
      console.error("Failed to toggle task:", error);
    } finally {
      setTimeout(() => setCompleting(null), 200);
    }
  }

  if (single && tasks[0]) {
    const task = tasks[0];
    const done = task.completed || optimisticCompleted.has(task.id);
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface p-4">
        <div className="flex min-w-0 flex-1 basis-48 items-start gap-3">
          <Image src={CATEGORY_ILLUSTRATIONS[task.category] ?? CATEGORY_ILLUSTRATIONS.general} alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-xl object-cover" />
          <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] font-semibold">
            {task.title}
            <span className="mt-1 block text-sm font-normal text-muted">{getCategoryLabel(task.category)}</span>
          </span>
        </div>
        <button type="button" disabled={done || completing === task.id} onClick={() => handleToggle(task.id)} aria-label={done ? `${locale === "en" ? "Completed" : "הושלמה"}: ${task.title}` : `${t("tasks.markComplete")}: ${task.title}`} aria-pressed={done} className="inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-primary px-4 font-bold text-white disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"><Check className="size-4" aria-hidden="true" />{done ? (locale === "en" ? "Completed" : "הושלמה") : (locale === "en" ? "Done" : "סיימתי")}</button>
      </div>
    );
  }

  if (tasks.length === 0) {
    return (
      <motion.div
        className="card-elevated p-4 text-center"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ type: "spring", stiffness: 300, damping: 25 }}
      >
        <Image
          src="/illustrations/empty-tasks.jpg"
          alt="אין משימות להיום"
          width={192}
          height={192}
          sizes="192px"
          className="w-48 h-48 mx-auto object-cover rounded-2xl mb-3"
        />
        <p className="font-medium text-foreground">{t("dashboard.noTasksToday")}</p>
        <p className="text-sm text-muted">{t("dashboard.enjoySilence")}</p>
      </motion.div>
    );
  }

  const completed = tasks.filter((t) => t.completed).length;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <h2 className="font-semibold text-foreground">{heading ?? t("dashboard.todayHeader")}</h2>
        <div className="flex items-center gap-2">
          {onClearCompleted && completed > 0 && (
            <button
              onClick={onClearCompleted}
              className="text-[10px] px-2 py-0.5 rounded-md text-muted hover:text-danger hover:bg-danger/10 transition-colors flex items-center gap-1"
              aria-label={t("dashboard.clearCompleted") || "נקה הושלמו"}
            >
              <Trash2 className="w-3 h-3" />
              {t("dashboard.clearCompleted") || "נקה הכל"}
            </button>
          )}
          <span
            className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-primary/10 text-primary"
            aria-live="polite"
            aria-atomic="true"
            aria-label={`${completed} מתוך ${tasks.length} משימות הושלמו`}
          >
            {completed}/{tasks.length}
          </span>
        </div>
      </div>
      {/* Daily auto-reset hint */}
      {completed > 0 && completed < tasks.length && (
        <p className="text-[10px] text-muted px-1 flex items-center gap-1">
          <RefreshCw className="w-3 h-3" />
          {t("dashboard.autoResetHint") || "המשימות מתאפסות אוטומטית כל יום"}
        </p>
      )}
      <motion.div
        className="space-y-2"
        variants={listVariants}
        initial="hidden"
        animate="visible"
      >
        <AnimatePresence mode="popLayout">
          {(maxItems > 0 && !expanded ? tasks.slice(0, maxItems) : tasks).map((task) => {
            const catColor = getCategoryColor(task.category);
            const isCompleted = task.completed || optimisticCompleted.has(task.id);
            const isLoading = completing === task.id;

            return (
              <motion.div
                key={task.id}
                layout
                variants={itemVariants}
                exit="exit"
                className={`card-elevated p-4 flex items-center gap-3 active:scale-[0.98] transition-transform duration-100 overflow-hidden relative ${
                  isCompleted ? "opacity-60" : ""
                } ${isLoading ? "pointer-events-none" : ""}`}
              >
                {/* Category accent bar */}
                <div
                  className="absolute right-0 top-2 bottom-2 w-[3px] rounded-full"
                  style={{ backgroundColor: catColor }}
                />

                {/* Animated check button */}
                <button
                  onClick={() => handleToggle(task.id)}
                  disabled={isLoading || isCompleted}
                  aria-label={isCompleted ? `הושלמה: ${task.title}` : `${t("tasks.markComplete")}: ${task.title}`}
                  aria-pressed={isCompleted}
                  className="w-11 h-11 rounded-full border-2 flex items-center justify-center flex-shrink-0 relative overflow-hidden transition-all disabled:cursor-wait"
                  style={{
                    borderColor: isCompleted
                      ? "var(--color-success)"
                      : isLoading
                        ? "var(--color-success)"
                        : "var(--color-border)",
                    backgroundColor: isCompleted
                      ? "var(--color-success)"
                      : isLoading
                        ? "rgba(16, 185, 129, 0.2)"
                        : "transparent",
                    boxShadow: isCompleted ? "0 0 8px rgba(16, 185, 129, 0.3)" : "none",
                    opacity: isLoading ? 0.7 : 1,
                  }}
                >
                  <AnimatePresence>
                    {isLoading && !isCompleted && (
                      <motion.div
                        className="absolute inset-0 rounded-full bg-success/20"
                        initial={{ scale: 0 }}
                        animate={{ scale: 2.5, opacity: 0 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.4 }}
                      />
                    )}
                  </AnimatePresence>
                  <AnimatePresence>
                    {isCompleted && (
                      <motion.div
                        initial={{ scale: 0, rotate: -45 }}
                        animate={{ scale: 1, rotate: 0 }}
                        exit={{ scale: 0, rotate: 45 }}
                        transition={{
                          type: "spring",
                          stiffness: 500,
                          damping: 15,
                          mass: 0.5,
                        }}
                      >
                        <Check
                          className="w-4 h-4 text-white"
                          strokeWidth={3}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </button>
                <div className="flex-1 min-w-0">
                  <p
                    className={`text-sm font-medium ${
                      isCompleted
                        ? "line-through text-muted"
                        : "text-foreground"
                    }`}
                  >
                    {task.title}
                  </p>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span
                      className="text-[10px] px-2 py-0.5 rounded-md text-white font-medium"
                      style={{
                        backgroundColor: catColor,
                      }}
                    >
                      {getCategoryLabel(task.category)}
                    </span>
                    {task.points != null && task.points > 0 && (
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded-md font-bold"
                        style={{
                          backgroundColor: task.points >= 20 ? "#EF444420" : task.points >= 10 ? "#F59E0B20" : "#22C55E20",
                          color: task.points >= 20 ? "#EF4444" : task.points >= 10 ? "#F59E0B" : "#22C55E",
                        }}
                      >
                        {task.points} {t("difficulty.points")?.replace("{n}", "") || "pts"}
                      </span>
                    )}
                    {task.estimated_minutes > 0 && <span className="text-[10px] text-muted flex items-center gap-0.5">
                      <Clock className="w-3 h-3" />
                      {task.estimated_minutes > 0 && `${task.estimated_minutes} ${t("common.minutes")}`}
                    </span>}
                  </div>
                </div>

                {/* Claim button for unassigned tasks */}
                {onClaim && !isCompleted && !task.assigned_to && (
                  <motion.button
                    whileTap={{ scale: 0.9 }}
                    onClick={() => onClaim(task.id)}
                    className="flex-shrink-0 px-3 py-1.5 rounded-lg border-2 border-primary text-primary text-[11px] font-bold hover:bg-primary hover:text-white transition-colors"
                  >
                    {t("claiming.claimTask")}
                  </motion.button>
                )}

                {/* Show who claimed */}
                {task.assigned_to_name && task.assigned_to !== currentUserId && (
                  <span className="flex-shrink-0 text-[10px] text-muted bg-muted/30 px-2 py-1 rounded-lg">
                    {task.assigned_to_name}
                  </span>
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </motion.div>

      {/* Show more button when tasks are truncated */}
      {maxItems > 0 && tasks.length > maxItems && !expanded && (
        <motion.button
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          onClick={() => setExpanded(true)}
          className="w-full py-2.5 text-xs font-semibold text-primary hover:bg-primary/5 rounded-xl border border-dashed border-primary/30 transition-colors active:scale-[0.98]"
        >
          {(t("dashboard.showMore") || "הצג עוד {count} משימות").replace("{count}", String(tasks.length - maxItems))} ▼
        </motion.button>
      )}

      {maxItems > 0 && expanded && tasks.length > maxItems && (
        <button
          onClick={() => setExpanded(false)}
          className="w-full py-2 text-xs text-muted hover:text-foreground transition-colors"
        >
          {t("dashboard.showLess") || "הצג פחות"} ▲
        </button>
      )}
    </div>
  );
}
