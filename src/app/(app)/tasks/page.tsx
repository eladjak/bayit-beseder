"use client";

import { useNewUi } from "@/hooks/useNewUi";
import { TasksV2 } from "@/screens/tasks/TasksV2";

import { useState, useMemo, useCallback, useRef, useEffect, type CSSProperties, type FormEvent, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { JoyCompletion, isConfirmedCompletion } from "@/components/joy-completion";
import { motion, AnimatePresence } from "framer-motion";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Camera, Check, ChevronDown, Clock, Filter, GripVertical, LayoutTemplate, Loader2, Pencil, Plus, Printer, Settings, Trash2 } from "lucide-react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import Link from "next/link";
import { toast } from "sonner";
import { haptic } from "@/lib/haptics";
import {
  getRecurrenceLabel,
  TASK_TEMPLATES_SEED,
} from "@/lib/seed-data";
import {
  CATEGORY_KEY_TO_NAME,
  CATEGORY_NAME_TO_KEY,
  CATEGORY_ILLUSTRATIONS,
  resolveCategoryKey,
  getCategoryColor,
  getCategoryLabel,
} from "@/lib/categories";
import { CategoryCard } from "@/components/category-card";
import { TaskCategoryManager } from "@/components/tasks/task-category-manager";
import { TaskListSkeleton } from "@/components/skeleton";
import { useTasks } from "@/hooks/useTasks";
import { isRecurring, isTaskOverdue } from "@/lib/task-flags";
import { TaskCompleteMark } from "@/components/tasks/task-complete-mark";
import { useCompletions } from "@/hooks/useCompletions";
import { useProfile } from "@/hooks/useProfile";
import { useCategories } from "@/hooks/useCategories";
import { useTaskCategories, type TaskCategoryRow } from "@/hooks/useTaskCategories";
import { useTaskStreaks } from "@/hooks/useTaskStreaks";
import { useTaskPhoto } from "@/hooks/useTaskPhoto";
import { TaskPhotoCapture } from "@/components/task-photo-capture";
import { useTranslation } from "@/hooks/useTranslation";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { TaskTemplatePicker } from "@/components/task-template-picker";
import type { TaskTemplate } from "@/lib/task-templates";
import { useFirstVisit } from "@/hooks/useFirstVisit";
import { ilToday } from "@/lib/il-date";

const VoiceInputButton = dynamic(
  () => import("@/components/voice-input-button").then((m) => m.VoiceInputButton),
  { ssr: false }
);

interface DbTaskView {
  id: string;
  title: string;
  category_id: string | null;
  categoryKey: string;
  estimated_minutes: number;
  isCompleted: boolean;
  tips: string[];
  isEmergency: boolean;
  recurrenceLabel: string;
  dueDate?: string;
  isOverdue: boolean;
  points: number;
  position: number | null;
  created_at: string;
  assigned_to: string | null;
  // Set by the nightly planner cron when a task has been overdue more than
  // 14 days: it's left in place (due_date untouched) instead of being
  // silently moved, so a person decides what to do with it. See
  // src/lib/auto-scheduler.ts and migration 023.
  needsReview: boolean;
}

function TasksPageV1() {
  const { isFirstVisit: showTasksTip, dismiss: dismissTasksTip } = useFirstVisit("tasks");
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [showAddForm, setShowAddForm] = useState(false);
  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [titleError, setTitleError] = useState<string | null>(null);
  const [addTaskError, setAddTaskError] = useState<string | null>(null);
  const [isAddingTask, setIsAddingTask] = useState(false);
  const newTaskInput = useRef<HTMLInputElement>(null);
  const addTaskButton = useRef<HTMLButtonElement>(null);
  const addingTask = useRef(false);
  const [joyConfirmation, setJoyConfirmation] = useState(0);
  const [celebratingId, setCelebratingId] = useState<string | null>(null);
  const [newTaskCategory, setNewTaskCategory] = useState("general");
  const [editingTask, setEditingTask] = useState<DbTaskView | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const { t, locale } = useTranslation();

  useEffect(() => {
    if (showAddForm) newTaskInput.current?.focus();
  }, [showAddForm]);

  useEffect(() => {
    if (addTaskError && !isAddingTask) newTaskInput.current?.focus();
  }, [addTaskError, isAddingTask]);

  const handleNewTaskTranscript = useCallback((text: string) => {
    setNewTaskTitle(text);
    setTitleError(null);
  }, []);

  // Supabase hooks
  const { profile, loading: profileLoading } = useProfile();
  const {
    tasks: dbTasks,
    loading: tasksLoading,
    error: tasksError,
    createTask,
    deleteTask,
    updateTask,
    refetch: refetchTasks,
  } = useTasks({ realtime: true });
  const { markComplete, undoComplete, completions, isCompletedToday, refetch: refetchCompletions } = useCompletions({ limit: 500 });
  const { getStreak } = useTaskStreaks(completions);
  const { uploadPhoto } = useTaskPhoto();
  // taskId currently showing the photo capture UI
  const [photoTaskId, setPhotoTaskId] = useState<string | null>(null);
  // taskId → pending photo URL (uploading)
  const [pendingPhotoUrl, setPendingPhotoUrl] = useState<Record<string, string>>({});

  // Skipped recurring tasks: key = `{taskId}-{YYYY-MM-DD}`, stored in localStorage
  const todayDateStr = ilToday();
  const [skippedTaskIds, setSkippedTaskIds] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    const stored = localStorage.getItem("bayit-skipped");
    if (!stored) return new Set();
    try {
      const arr: string[] = JSON.parse(stored);
      // Keep only today's entries
      return new Set(arr.filter((k) => k.endsWith(`-${ilToday()}`)));
    } catch {
      return new Set();
    }
  });

  function isSkippedToday(taskId: string): boolean {
    return skippedTaskIds.has(`${taskId}-${todayDateStr}`);
  }

  // Un-flags a task the nightly planner marked "needs review" (overdue more
  // than 14 days, so it was left in place instead of moved — see
  // src/lib/auto-scheduler.ts) and brings it back into today's pending
  // list. This is the only thing that clears flagged_for_review_at — the
  // cron only ever sets it, never clears it (a person decides, not the
  // planner).
  async function bringBackToToday(taskId: string) {
    const success = await updateTask(taskId, {
      due_date: todayDateStr,
      flagged_for_review_at: null,
    });
    if (!success) {
      toast.error(t("tasks.bringBackToTodayFailed"));
      return;
    }
    refetchTasks();
  }

  function toggleSkip(taskId: string) {
    const key = `${taskId}-${todayDateStr}`;
    setSkippedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      if (typeof window !== "undefined") {
        localStorage.setItem("bayit-skipped", JSON.stringify(Array.from(next)));
      }
      return next;
    });
  }

  const { categories, categoryMap } = useCategories();
  const {
    taskCategories,
    addTaskCategory,
    updateTaskCategory,
    deleteTaskCategory,
    reorderTaskCategories,
  } = useTaskCategories();

  // ---- Auto-seed tasks for authenticated users on first visit ----
  const seedAttempted = useRef(false);
  useEffect(() => {
    if (seedAttempted.current || tasksLoading || tasksError || dbTasks.length > 0 || !profile?.household_id) return;
    seedAttempted.current = true;
    fetch("/api/seed", { method: "POST" })
      .then((res) => res.json())
      .then((data) => {
        if (data.seeded) {
          refetchTasks();
        }
      })
      .catch(() => {
        // Seed failed - will use mock data fallback
      });
  }, [tasksLoading, tasksError, dbTasks.length, profile, refetchTasks]);

  // Determine if we should use DB data or mock.
  // "Sticky" — once we see real DB tasks, don't flip back to mock during refetches.
  const sawDbTasks = useRef(false);
  if (!tasksLoading && dbTasks.length > 0) {
    sawDbTasks.current = true;
  }
  // A member of a household is always in "real data" mode — even with zero tasks.
  // WHY — this gates the add-task form (`showAddForm && hasDbTasks`). With the old
  // `dbTasks.length > 0` test, a household with no tasks could never render the
  // form, so "+ משימה" was a dead button for exactly the users who most needed it:
  // the ones with an empty home trying to add their first chore.
  const hasDbTasks =
    sawDbTasks.current || !!profile?.household_id || (!tasksLoading && dbTasks.length > 0);

  // Optimistic state: track tasks completed in this session before DB confirms
  const [optimisticCompleted, setOptimisticCompleted] = useState<Set<string>>(new Set());
  const [optimisticUncompleted, setOptimisticUncompleted] = useState<Set<string>>(new Set());

  // Build a name→key lookup from dynamic task categories
  // Dynamic categories use their name as the key (since they have no legacy key).
  // For backward compat the 8 hardcoded names still map to the legacy keys via categories.ts.
  const dynamicCategoryNameToKey = useMemo(() => {
    const map: Record<string, string> = {};
    for (const tc of taskCategories) {
      // Use the category id as key for dynamic categories so it's always unique
      map[tc.name] = tc.id;
    }
    return map;
  }, [taskCategories]);

  // Convert DB tasks to a display-friendly shape
  const dbTaskViews: DbTaskView[] = useMemo(
    () =>
      dbTasks.map((dbTask) => {
        const categoryName = dbTask.category_id ? categoryMap[dbTask.category_id] : null;
        // Prefer dynamic category id lookup, fall back to hardcoded key
        const categoryKey = resolveCategoryKey(categoryName, dynamicCategoryNameToKey);

        // Overdue is a one-off concept — a recurring chore is simply due again.
        // See isTaskOverdue: this is what produced the 43-item shame wall.
        const isOverdue = isTaskOverdue(dbTask);

        // For recurring tasks, use today's completions instead of permanent status.
        const dbCompleted = isRecurring(dbTask.recurring)
          ? isCompletedToday(dbTask.id)
          : dbTask.status === "completed";
        const isCompleted = optimisticCompleted.has(dbTask.id)
          ? true
          : optimisticUncompleted.has(dbTask.id)
            ? false
            : dbCompleted;

        return {
          id: dbTask.id,
          title: dbTask.title,
          category_id: dbTask.category_id,
          categoryKey,
          estimated_minutes: 10,
          isCompleted,
          tips: [],
          isEmergency: false,
          recurrenceLabel: isRecurring(dbTask.recurring) ? t("common.recurring") : t("common.oneTime"),
          dueDate: dbTask.due_date ?? undefined,
          isOverdue: !!isOverdue,
          points: dbTask.points ?? 0,
          position: dbTask.position ?? null,
          created_at: dbTask.created_at,
          assigned_to: dbTask.assigned_to ?? null,
          needsReview: dbTask.flagged_for_review_at != null,
        };
      }).sort((a, b) => {
        const aPosition = a.position ?? Number.MAX_SAFE_INTEGER;
        const bPosition = b.position ?? Number.MAX_SAFE_INTEGER;
        if (aPosition !== bPosition) return aPosition - bPosition;
        return b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id);
      }),
    [dbTasks, categoryMap, dynamicCategoryNameToKey, optimisticCompleted, optimisticUncompleted, isCompletedToday, t]
  );

  // ---- Mock tasks (fallback mode) ----
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());

  const filteredMockTasks = useMemo(
    () =>
      activeCategory === "all"
        ? TASK_TEMPLATES_SEED
        : TASK_TEMPLATES_SEED.filter((t) => t.category === activeCategory),
    [activeCategory]
  );

  const filteredDbTasks = useMemo(
    () =>
      activeCategory === "all"
        ? dbTaskViews
        : dbTaskViews.filter((t) => t.categoryKey === activeCategory),
    [activeCategory, dbTaskViews]
  );

  const allPendingDbTasks = useMemo(
    () => dbTaskViews.filter((t) => !t.isCompleted && !t.needsReview),
    [dbTaskViews]
  );

  // A task being celebrated stays in the pending list for the length of the
  // mark, so the check can actually be seen drawing before the row leaves.
  // Without this the row is filtered out on the same tick as the click and the
  // completion moment is invisible — which is how it shipped.
  //
  // Flagged-for-review tasks (needsReview) are deliberately excluded from
  // the normal pending list — that's the point of flagging instead of
  // silently rescheduling them (see auto-scheduler.ts). They're shown in
  // their own collapsible section below instead (needsReviewDbTasks).
  const pendingDbTasks = useMemo(
    () =>
      filteredDbTasks.filter(
        (t) => (!t.isCompleted || t.id === celebratingId) && !t.needsReview
      ),
    [filteredDbTasks, celebratingId]
  );
  const completedDbTasks = useMemo(
    () => filteredDbTasks.filter((t) => t.isCompleted && t.id !== celebratingId),
    [filteredDbTasks, celebratingId]
  );
  const needsReviewDbTasks = useMemo(
    () => dbTaskViews.filter((t) => t.needsReview),
    [dbTaskViews]
  );
  const [showNeedsReview, setShowNeedsReview] = useState(false);
  const [showCompleted, setShowCompleted] = useState(true);

  // Virtualizer parent refs
  const pendingListRef = useRef<HTMLDivElement>(null);
  const completedListRef = useRef<HTMLDivElement>(null);

  // Toggle for mock tasks
  function toggleMockTask(index: number) {
    const key = `task-${index}`;
    const isCurrentlyCompleted = completedIds.has(key);
    setCompletedIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
    if (isCurrentlyCompleted) {
      haptic("tap");
      toast(t("tasks.demoUncomplete"));
    } else {
      haptic("success");
      toast.success(t("tasks.demoComplete"));
    }
  }

  // Toggle for DB tasks – optimistic UI with rollback
  const toggleDbTask = useCallback(
    async (taskId: string) => {
      if (!profile) {
        toast.error(t("tasks.loginRequired"));
        return;
      }

      const task = dbTasks.find((t) => t.id === taskId);
      if (!task) return;

      const dbCompleted = isRecurring(task.recurring)
        ? isCompletedToday(task.id)
        : task.status === "completed";
      const isCurrentlyCompleted = optimisticCompleted.has(taskId)
        ? true
        : optimisticUncompleted.has(taskId)
          ? false
          : dbCompleted;

      if (isCurrentlyCompleted) {
        haptic("tap");
        setOptimisticUncompleted((prev) => new Set(prev).add(taskId));
        setOptimisticCompleted((prev) => {
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });

        const success = await undoComplete(taskId);
        if (success) {
          await Promise.all([refetchTasks(), refetchCompletions()]);
        }
        setOptimisticUncompleted((prev) => {
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });
        if (success) {
          toast.info(t("tasks.removedMark"));
        } else {
          toast.error(t("tasks.operationFailed"));
        }
      } else {
        haptic("success");
        // Let the completion mark actually land before the row leaves the list.
        // 180ms == the draw duration, inside the 200ms feedback ceiling — long
        // enough to see, short enough that it never feels like waiting.
        setCelebratingId(taskId);
        window.setTimeout(() => {
          setCelebratingId((cur) => (cur === taskId ? null : cur));
        }, 700);
        setOptimisticCompleted((prev) => new Set(prev).add(taskId));
        setOptimisticUncompleted((prev) => {
          const next = new Set(prev);
          next.delete(taskId);
          return next;
        });

        const photoUrl = pendingPhotoUrl[taskId] ?? undefined;
        const result = await markComplete({ taskId, userId: profile.id, recurring: isRecurring(task.recurring), photoUrl });
        // Non-recurring completion updates the task in the database through a
        // separate hook. Refresh before dropping the optimistic state so a
        // delayed or absent realtime event cannot put the row back in pending.
        // Queued offline rows have no server update to fetch yet.
        if (result && !isRecurring(task.recurring) && !result.id.startsWith("offline-")) {
          await refetchTasks();
        }
        if (!result?.id.startsWith("offline-")) {
          setOptimisticCompleted((prev) => {
            const next = new Set(prev);
            next.delete(taskId);
            return next;
          });
        }
        // Clear pending photo
        if (photoUrl) {
          setPendingPhotoUrl((prev) => {
            const next = { ...prev };
            delete next[taskId];
            return next;
          });
        }
        if (result) {
          if (isConfirmedCompletion(result)) {
            setJoyConfirmation(Date.now());
            toast.success(t("tasks.taskCompleted"), { className: "joy-success-toast", icon: <Image data-joy-restore="completion" src="/illustrations/tasks-done.jpg" alt="" width={40} height={40} className="h-10 w-10 rounded-xl object-cover" /> });
          } else {
            toast.info(locale === "he" ? "הסימון נשמר לשליחה כשהחיבור יחזור" : "Saved to send when the connection returns");
          }
        } else {
          toast.error(t("tasks.operationFailed"));
        }
      }
    },
    [dbTasks, profile, markComplete, undoComplete, updateTask, optimisticCompleted, optimisticUncompleted, isCompletedToday, refetchCompletions, refetchTasks, pendingPhotoUrl, t, locale]
  );

  // Add new task to DB
  const handleAddTask = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (addingTask.current) return;

    const title = newTaskTitle.trim();
    setAddTaskError(null);
    if (!title) {
      setTitleError(t("tasks.titleRequired"));
      newTaskInput.current?.focus();
      return;
    }
    setTitleError(null);

    // Find category_id from categories table
    const categoryName = CATEGORY_KEY_TO_NAME[newTaskCategory] ?? newTaskCategory;
    const category = categories.find((c) => c.name === categoryName);

    addingTask.current = true;
    setIsAddingTask(true);
    try {
      const result = await createTask({
        title,
        category_id: category?.id ?? null,
        assigned_to: profile?.id ?? null,
        status: "pending",
        due_date: ilToday(),
        points: 10,
        recurring: false,
      });

      if (result) {
        toast.success(t("tasks.taskAdded"));
        setNewTaskTitle("");
        setShowAddForm(false);
        addTaskButton.current?.focus();
      } else {
        setAddTaskError(t("tasks.addFailed"));
      }
    } catch {
      setAddTaskError(t("tasks.addFailed"));
    } finally {
      addingTask.current = false;
      setIsAddingTask(false);
    }
  };

  const handleSaveTaskEdit = useCallback(
    async (title: string, categoryName: string) => {
      if (!editingTask) return;

      setIsSavingEdit(true);
      const category = categories.find((c) => c.name === categoryName);
      const success = await updateTask(editingTask.id, {
        title: title.trim(),
        category_id: category?.id ?? null,
      });

      setIsSavingEdit(false);
      if (success) {
        toast.success(t("tasks.editSaved"));
        setEditingTask(null);
      } else {
        toast.error(t("tasks.editFailed"));
      }
    },
    [categories, editingTask, updateTask, t]
  );

  // Delete task from DB
  const handleDeleteTask = useCallback(
    async (taskId: string) => {
      haptic("tap");
      const success = await deleteTask(taskId);
      if (success) {
        toast.success(t("tasks.taskDeleted"));
      } else {
        toast.error(t("tasks.deleteFailed"));
      }
    },
    [deleteTask, t]
  );

  // Claim an unassigned task
  const claimTask = useCallback(
    async (taskId: string, taskTitle: string) => {
      if (!profile?.id) {
        toast.error(t("tasks.claim.loginRequired"));
        return;
      }
      haptic("success");
      const supabase = (await import("@/lib/supabase")).createClient();
      const { error } = await supabase
        .from("tasks")
        .update({ assigned_to: profile.id })
        .eq("id", taskId);
      if (!error) {
        toast.success(t("tasks.claim.claimed").replace("{task}", taskTitle));
        await refetchTasks();
      } else {
        toast.error(t("tasks.operationFailed"));
      }
    },
    [profile, refetchTasks, t]
  );

  // Unclaim a task (remove assignment)
  const unclaimTask = useCallback(
    async (taskId: string) => {
      if (!profile?.id) return;
      haptic("tap");
      const supabase = (await import("@/lib/supabase")).createClient();
      const { error } = await supabase
        .from("tasks")
        .update({ assigned_to: null })
        .eq("id", taskId);
      if (!error) {
        toast.success(t("tasks.claim.unclaimed"));
        await refetchTasks();
      } else {
        toast.error(t("tasks.operationFailed"));
      }
    },
    [profile, refetchTasks, t]
  );

  // Add tasks from a template
  const handleAddFromTemplate = useCallback(
    async (template: TaskTemplate) => {
      if (!profile) throw new Error("not logged in");
      const todayStr = ilToday();

      for (const templateTask of template.tasks) {
        const categoryName = CATEGORY_KEY_TO_NAME[templateTask.category] ?? templateTask.category;
        const category = categories.find((c) => c.name === categoryName);
        await createTask({
          title: templateTask.title,
          category_id: category?.id ?? null,
          assigned_to: profile.id,
          status: "pending",
          due_date: todayStr,
          points: 10,
          recurring: templateTask.recurring,
        });
      }
      await refetchTasks();
    },
    [profile, categories, createTask, refetchTasks]
  );

  // Resolve display label/color/icon for a categoryKey that may be either a
  // legacy string key ("kitchen") or a dynamic UUID from task_categories.
  const resolveCategoryDisplay = useCallback(
    (key: string) => {
      // Check if it matches a dynamic task category by id
      const dynamicCat = taskCategories.find((tc) => tc.id === key);
      if (dynamicCat) {
        return {
          label: dynamicCat.name,
          color: dynamicCat.color,
          icon: dynamicCat.icon,
        };
      }
      // Fall back to hardcoded helpers
      return {
        label: getCategoryLabel(key),
        color: getCategoryColor(key),
        icon: null,
      };
    },
    [taskCategories]
  );

  const reorderSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const pendingTaskIds = useMemo(() => pendingDbTasks.map((task) => task.id), [pendingDbTasks]);

  const handleTaskDragEnd = useCallback(
    async ({ active, over }: DragEndEvent) => {
      if (!over || active.id === over.id) return;

      const oldIndex = pendingTaskIds.indexOf(String(active.id));
      const newIndex = pendingTaskIds.indexOf(String(over.id));
      if (oldIndex === -1 || newIndex === -1) return;

      const visibleReordered = arrayMove(pendingDbTasks, oldIndex, newIndex);
      const visibleIds = new Set(pendingTaskIds);
      let visibleIndex = 0;
      const reorderedPending = allPendingDbTasks.map((task) => {
        if (!visibleIds.has(task.id)) return task;
        const nextTask = visibleReordered[visibleIndex];
        visibleIndex += 1;
        return nextTask ?? task;
      });

      haptic("tap");
      const updates = reorderedPending
        .map((task, index) => ({ task, position: index }))
        .filter(({ task, position }) => task.position !== position);

      if (updates.length === 0) return;

      const results = await Promise.all(
        updates.map(({ task, position }) => updateTask(task.id, { position }))
      );

      if (results.every(Boolean)) {
        toast.success(t("tasks.reordered"));
      } else {
        toast.error(t("tasks.reorderFailed"));
        await refetchTasks();
      }
    },
    [allPendingDbTasks, pendingDbTasks, pendingTaskIds, refetchTasks, updateTask, t]
  );

  // Virtualizer for pending tasks (enabled when >= 15 items)
  const VIRTUALIZE_THRESHOLD = 15;
  const TASK_ROW_HEIGHT = 80; // px estimate per task card
  const pendingVirtualizer = useVirtualizer({
    count: pendingDbTasks.length,
    getScrollElement: () => pendingListRef.current,
    estimateSize: () => TASK_ROW_HEIGHT,
    overscan: 4,
    enabled: pendingDbTasks.length >= VIRTUALIZE_THRESHOLD,
  });
  const completedVirtualizer = useVirtualizer({
    count: completedDbTasks.length,
    getScrollElement: () => completedListRef.current,
    estimateSize: () => TASK_ROW_HEIGHT,
    overscan: 3,
    enabled: completedDbTasks.length >= VIRTUALIZE_THRESHOLD && showCompleted,
  });

  const usePendingVirtual = false; // Pending rows stay fully mounted so sortable keyboard/pointer DnD is reliable.
  const useCompletedVirtual = completedDbTasks.length >= VIRTUALIZE_THRESHOLD && showCompleted;

  return (
    <div className="space-y-4 pb-[calc(7rem+env(safe-area-inset-bottom,0px))] lg:pb-12" dir="rtl">
      <JoyCompletion confirmation={joyConfirmation} />
      {/* Calm header and primary action */}
      <div className="px-4 pt-6 pb-3">
        <div className="flex items-center justify-between relative z-10">
          <div>
            <h1 className="text-[28px] leading-tight font-bold text-foreground tracking-tight">{t("tasks.title")}</h1>
            {hasDbTasks && !tasksLoading && !tasksError && (
              <p className="text-sm text-muted mt-1">
                {filteredDbTasks.filter(ft => ft.isCompleted).length}/{filteredDbTasks.length} {t("tasks.weDid")}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <button
                type="button"
                ref={addTaskButton}
                disabled={!hasDbTasks && (profileLoading || tasksLoading)}
                aria-disabled={isAddingTask || undefined}
                aria-expanded={showAddForm}
                aria-controls={showAddForm ? "new-task-form" : undefined}
                onClick={() => {
                  if (addingTask.current) return;
                  dismissTasksTip();
                  // A household can add its first task; demo visitors are prompted to sign in.
                  if (hasDbTasks) {
                    setShowAddForm((prev) => !prev);
                  } else if (!profile) {
                    toast(t("tasks.loginToAdd"));
                  } else {
                    toast(locale === "he" ? "יש להגדיר בית לפני הוספת משימות" : "Set up a household before adding tasks");
                  }
                }}
                className="flex min-h-11 items-center gap-1.5 px-4 rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
                aria-label={t("tasks.addTask")}
              >
                <Plus className="w-4 h-4" />
                <span>{t("tasks.addTaskShort")}</span>
              </button>
            </div>

          </div>
        </div>
        {showTasksTip && !tasksLoading && !tasksError && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-primary/10 px-4 py-2 text-sm text-foreground">
            <p>{locale === "en" ? "Use Add to create a new task." : "אפשר להוסיף כאן משימה חדשה."}</p>
            <button type="button" onClick={dismissTasksTip} className="min-h-11 shrink-0 font-semibold text-primary">{locale === "en" ? "Got it" : "הבנתי"}</button>
          </div>
        )}
      </div>

      <div className="px-4 space-y-4">
      <details className="group rounded-2xl border border-border bg-surface px-4">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
          <span>{t("tasks.filterByCategory")} / {t("templates.title")}</span>
          <ChevronDown aria-hidden className="size-4 shrink-0 text-muted group-open:rotate-180" />
        </summary>
        <div className="flex flex-wrap items-center gap-2 pb-4">
            {hasDbTasks && (
              <button
                onClick={() => setShowTemplatePicker(true)}
                className="min-h-11 flex items-center justify-center gap-2 rounded-xl bg-surface px-3 text-sm hover:bg-primary/10 text-foreground border border-border"
                aria-label={t("templates.title")}
                title={t("templates.title")}
              >
                <LayoutTemplate className="w-4 h-4" />
                {t("templates.title")}
              </button>
            )}
            <Link
              href="/tasks/print"
              className="min-h-11 flex items-center justify-center gap-2 rounded-xl bg-surface px-3 text-sm hover:bg-primary/10 text-foreground border border-border"
              aria-label={locale === "he" ? "הדפסת משימות" : "Print tasks"}
            >
              <Printer className="w-4 h-4" />
              {locale === "he" ? "הדפסה" : "Print"}
            </Link>
            <button
              onClick={() => setShowFilters((prev) => !prev)}
              className="relative min-h-11 flex items-center justify-center gap-2 rounded-xl bg-surface px-3 text-sm hover:bg-primary/10 text-foreground border border-border"
              aria-label={t("tasks.filterByCategory")}
              aria-expanded={showFilters}
            >
              <Filter className="w-4 h-4" />
              {t("tasks.filterByCategory")}
              {activeCategory !== "all" && (
                <span className="absolute top-1.5 start-1.5 w-2 h-2 rounded-full bg-amber-400" />
              )}
            </button>
        </div>
      </details>

      {/* Mock mode: login prompt banner */}
      {!hasDbTasks && !profile && !tasksLoading && (
        <div className="rounded-xl overflow-hidden border-2 border-amber-300/70 dark:border-amber-700/50 shadow-md shadow-amber-100/50 dark:shadow-amber-950/20">
          <div className="bg-amber-50 dark:bg-amber-950/30 p-4 text-center">
            <p className="text-base font-bold text-amber-900 dark:text-amber-100">👀 {t("common.peekMode")}</p>
            <p className="text-sm text-amber-700 dark:text-amber-300 mt-1">
              {t("tasks.peekDescription")}
            </p>
            <a
              href="/login"
              className="inline-block mt-3 px-6 py-2 rounded-xl gradient-primary text-white text-sm font-semibold shadow-md shadow-primary/25 active:scale-95 transition-transform"
            >
              {t("common.letsGo")}
            </a>
          </div>
        </div>
      )}

      {profile && !profile.household_id && !hasDbTasks && !tasksLoading && (
        <div className="rounded-2xl border border-border bg-surface p-5 text-foreground">
          <p className="font-semibold">{t("tasks.title")}</p>
          <p className="mt-2 text-sm text-muted">{locale === "he" ? "כדי להוסיף משימות, צריך קודם להגדיר את הבית." : "Set up your household before adding tasks."}</p>
          <Link href="/dashboard" className="mt-3 inline-flex min-h-11 items-center font-semibold text-primary">{locale === "he" ? "להגדרת הבית" : "Set up household"} ←</Link>
        </div>
      )}
      {/* Add Task Form (DB mode only) */}
      {showAddForm && hasDbTasks && (
        <form
          id="new-task-form"
          onSubmit={handleAddTask}
          aria-labelledby="new-task-title-label"
          className="card-elevated space-y-3 p-4"
        >
          <fieldset disabled={isAddingTask} className="min-w-0 space-y-3">
            <label id="new-task-title-label" htmlFor="new-task-title" className="block font-semibold text-foreground">
              {t("tasks.whatToDo")}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="new-task-title"
                ref={newTaskInput}
                type="text"
                value={newTaskTitle}
                onChange={(e) => {
                  setNewTaskTitle(e.target.value);
                  if (titleError) setTitleError(null);
                }}
                placeholder={locale === "he" ? "למשל, להשקות את העציצים" : "For example, water the plants"}
                aria-invalid={titleError ? true : undefined}
                aria-describedby={titleError ? "new-task-title-error" : undefined}
                className={`min-h-11 min-w-0 flex-1 px-3 py-2 rounded-lg bg-background border text-base text-foreground placeholder:text-muted focus:outline-none focus:ring-2 ${
                  titleError
                    ? "border-red-500 focus:ring-red-500"
                    : "border-border focus:ring-primary"
                }`}
                dir="auto"
              />
              <VoiceInputButton
                onTranscript={handleNewTaskTranscript}
                ariaLabel={t("tasks.addByVoice")}
                className="size-11 shrink-0 [&>button]:min-h-11 [&>button]:min-w-11"
              />
            </div>
            {titleError && (
              <p
                id="new-task-title-error"
                role="alert"
                className="text-xs text-red-600 font-medium"
              >
                {titleError}
              </p>
            )}
            <div className="flex gap-2 flex-wrap">
              {taskCategories.map((tc) => (
                <button
                  type="button"
                  key={tc.id}
                  onClick={() => setNewTaskCategory(tc.name)}
                  aria-pressed={newTaskCategory === tc.name}
                  className={`min-h-11 px-3 rounded-xl text-sm font-medium transition-colors ${
                    newTaskCategory === tc.name
                      ? "text-white"
                      : "bg-background text-muted border border-border"
                  }`}
                  style={
                    newTaskCategory === tc.name
                      ? { backgroundColor: tc.color }
                      : undefined
                  }
                >
                  {tc.icon} {tc.name}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                className="min-h-11 flex-1 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark disabled:opacity-70"
              >
                {isAddingTask
                  ? (locale === "he" ? "המשימה נשמרת…" : "Saving task…")
                  : t("tasks.addTask")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddForm(false);
                  setNewTaskTitle("");
                  setTitleError(null);
                  setAddTaskError(null);
                  addTaskButton.current?.focus();
                }}
                className="min-h-11 px-4 rounded-xl border border-border text-muted text-sm hover:bg-background"
              >
                {t("common.cancel")}
              </button>
            </div>
          </fieldset>
          <p role="status" className="sr-only">
            {isAddingTask ? (locale === "he" ? "המשימה נשמרת" : "Saving task") : ""}
          </p>
          {addTaskError && <p role="alert" className="text-sm font-medium text-danger">{addTaskError}</p>}
        </form>
      )}

      {/* Category Filter Cards — hidden by default, toggled via Filter button in header */}
      <AnimatePresence>
        {showFilters && (
          <motion.div
            key="category-filters"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeInOut" }}
            className="overflow-hidden"
          >
            <div className="flex items-center gap-2 pt-1">
              <div className="flex gap-2.5 overflow-x-auto pb-2 -mx-0 flex-1 scrollbar-none">
                {/* "All" card */}
                <CategoryCard
                  categoryKey="all"
                  label={t("tasks.allCategories")}
                  icon="📋"
                  isActive={activeCategory === "all"}
                  onClick={() => setActiveCategory("all")}
                  size="sm"
                />
                {/* Dynamic task categories */}
                {taskCategories.map((tc) => {
                  const staticKey = CATEGORY_NAME_TO_KEY[tc.name];
                  return (
                    <CategoryCard
                      key={tc.id}
                      categoryKey={tc.id}
                      label={tc.name}
                      icon={tc.icon}
                      illustration={staticKey ? CATEGORY_ILLUSTRATIONS[staticKey] : undefined}
                      isActive={activeCategory === tc.id}
                      onClick={() => setActiveCategory(tc.id)}
                      size="sm"
                    />
                  );
                })}
              </div>
              {/* Manage categories button — only visible when filter panel is open */}
              {hasDbTasks && (
                <button
                  onClick={() => setShowCategoryManager(true)}
                  className="flex-shrink-0 p-2 rounded-xl bg-surface border border-border text-muted hover:text-foreground hover:bg-surface-hover transition-colors mb-2"
                  aria-label={t("tasks.manageCategories")}
                >
                  <Settings className="w-4 h-4" />
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Task List */}
      <div className="space-y-2">
        {/* Loading skeleton — prevents flash of mock data while DB loads */}
        {tasksLoading && !sawDbTasks.current && (
          <TaskListSkeleton count={6} />
        )}

        {tasksError && (
          <div role="alert" className="rounded-2xl border border-border bg-surface p-5">
            <p className="font-semibold text-foreground">{locale === "he" ? "לא הצלחנו לטעון את המשימות" : "Could not load tasks"}</p>
            <p className="mt-1 text-sm text-muted">{locale === "he" ? "כדאי לבדוק את החיבור ולנסות שוב." : "Check your connection and try again."}</p>
            <button type="button" onClick={() => void refetchTasks()} className="mt-3 min-h-11 rounded-xl bg-primary px-4 font-semibold text-white">{locale === "he" ? "ניסיון נוסף" : "Try again"}</button>
          </div>
        )}
        {/* Empty state for DB tasks */}
        {!tasksLoading && !tasksError && hasDbTasks && filteredDbTasks.length === 0 && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bb-joy p-8 text-center"
          >
            <Image
              src={activeCategory === "all" && dbTasks.length > 0 ? "/illustrations/tasks-done.jpg" : "/illustrations/empty-tasks.jpg"}
              alt=""
              width={192}
              height={192}
              sizes="192px"
              className="w-48 h-48 mx-auto object-cover rounded-2xl mb-3"
            />
            <p className="font-medium text-foreground">
              {activeCategory === "all" && dbTasks.length === 0
                ? (locale === "he" ? "עוד לא הוספתם משימות לבית" : "No tasks have been added yet")
                : activeCategory === "all"
                ? t("tasks.allDone")
                : t("tasks.noCategoryTasks")}
            </p>
            <p className="text-sm text-muted mt-1">
              {activeCategory === "all"
                ? t("tasks.wantToAdd")
                : t("tasks.tryOtherCategory")}
            </p>
            {activeCategory === "all" && (
              <button
                onClick={() => setShowAddForm(true)}
                className="mt-4 inline-flex items-center gap-2 px-6 py-2.5 rounded-xl gradient-primary text-white text-sm font-semibold shadow-md shadow-primary/25 active:scale-95 transition-transform"
              >
                <Plus className="w-4 h-4" />
                {t("tasks.addFirstTask")}
              </button>
            )}
          </motion.div>
        )}

        {/* ---- Pending Tasks ---- */}
        {tasksLoading && !sawDbTasks.current || tasksError ? null : hasDbTasks ? (
          <DndContext
            sensors={reorderSensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragEnd={handleTaskDragEnd}
          >
            <SortableContext items={pendingTaskIds} strategy={verticalListSortingStrategy}>
          {usePendingVirtual ? (
            /* Virtual list for large pending task sets */
            <div
              ref={pendingListRef}
              style={{ height: "calc(100dvh - 320px)", overflowY: "auto" }}
              className="scrollbar-none"
            >
              <div
                style={{ height: `${pendingVirtualizer.getTotalSize()}px`, position: "relative" }}
              >
                {pendingVirtualizer.getVirtualItems().map((virtualRow) => {
                  const task = pendingDbTasks[virtualRow.index];
                  const display = resolveCategoryDisplay(task.categoryKey);
                  return (
                    <div
                      key={task.id}
                      data-index={virtualRow.index}
                      ref={pendingVirtualizer.measureElement}
                      style={{
                        position: "absolute",
                        top: 0,
                        transform: `translateY(${virtualRow.start}px)`,
                        width: "100%",
                        paddingBottom: "8px",
                      }}
                    >
                      <div
                        className={`card-elevated p-4 flex flex-wrap items-start gap-2 relative overflow-hidden transition-opacity duration-150 ${
                          task.isOverdue ? "ring-1 ring-red-500/20" : ""
                        }`}
                        style={{
                          borderInlineStart: `3px solid ${task.isOverdue ? "#EF4444" : display.color}`,
                        }}
                      >
                        {task.isOverdue && (
                          <div className="absolute top-2 start-2 bg-red-500 text-white text-[9px] px-1.5 py-0.5 rounded-full font-bold">
                            ⏰ {t("common.overdue")}
                          </div>
                        )}
                        <motion.button
                          onClick={() => toggleDbTask(task.id)}
                          aria-label={`${t("tasks.markComplete")}: ${task.title}`}
                          aria-pressed={false}
                          whileTap={{ scale: 1.3 }}
                          transition={{ type: "spring", stiffness: 600, damping: 15, mass: 0.5 }}
                          className={`relative mt-0.5 min-w-11 min-h-11 rounded-xl border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                            celebratingId === task.id
                              ? "bg-success border-success"
                              : task.isOverdue
                                ? "border-red-400 hover:border-red-500 hover:bg-red-50 dark:hover:bg-red-950/20"
                                : "border-border hover:border-primary hover:bg-primary/5"
                          }`}
                        >
                          <TaskCompleteMark active={celebratingId === task.id} />
                        </motion.button>
                        <Image data-joy-restore="category" src={CATEGORY_ILLUSTRATIONS[CATEGORY_NAME_TO_KEY[display.label] ?? task.categoryKey] ?? CATEGORY_ILLUSTRATIONS.general} alt="" width={44} height={44} className="h-11 w-11 shrink-0 rounded-xl object-cover" />
                        <div className="flex-1 min-w-[120px]">
                          <p className={`text-base font-semibold leading-snug ${
                            task.isOverdue ? "text-red-700 dark:text-red-400" : "text-foreground"
                          }`}>
                            {task.title}
                          </p>
                          <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                            <span
                              data-category={CATEGORY_NAME_TO_KEY[display.label] ?? task.categoryKey}
                              className="joy-category-label text-xs px-2 py-0.5 rounded-md font-medium"
                            >
                              {display.icon ? `${display.icon} ` : ""}{display.label}
                            </span>
                            <span className="text-[10px] text-muted px-2 py-0.5 rounded-md bg-background border border-border/50">
                              {task.recurrenceLabel}
                            </span>
                            <span className="text-[10px] text-muted flex items-center gap-0.5">
                              <Clock className="w-3 h-3" />
                              {task.estimated_minutes} {t("common.minutes")}
                            </span>
                            {task.points > 0 && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-700/40">
                                ⭐ {task.points} נק&apos;
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {/* Claim button (unassigned tasks only) */}
                          {!task.assigned_to && profile?.id && (
                            <motion.button
                              onClick={() => claimTask(task.id, task.title)}
                              whileTap={{ scale: 0.88 }}
                              transition={{ type: "spring", stiffness: 600, damping: 15, mass: 0.5 }}
                              className="min-h-11 text-xs px-3 py-1 rounded-full bg-primary/10 border border-primary/30 text-primary font-bold hover:bg-primary hover:text-white transition-colors"
                              aria-label={t("tasks.claim.button")}
                            >
                              {t("tasks.claim.button")}
                            </motion.button>
                          )}
                          {/* Unclaim button */}
                          {task.assigned_to && task.assigned_to === profile?.id && (
                            <motion.button
                              onClick={() => unclaimTask(task.id)}
                              whileTap={{ scale: 0.88 }}
                              transition={{ type: "spring", stiffness: 600, damping: 15, mass: 0.5 }}
                              className="min-h-11 text-xs px-3 py-1 rounded-full bg-primary/15 border border-primary/40 text-primary font-medium hover:bg-red-50 hover:border-red-300 hover:text-red-500 dark:hover:bg-red-950/30 transition-colors"
                              aria-label={t("tasks.claim.unclaim")}
                            >
                              ✓ {t("tasks.claim.unclaim")}
                            </motion.button>
                          )}

                        </div>
                    <TaskRowOptions
                      task={task}
                      photoOpen={photoTaskId === task.id}
                      photoAttached={!!pendingPhotoUrl[task.id]}
                      onEdit={() => setEditingTask(task)}
                      onDelete={() => handleDeleteTask(task.id)}
                      onTogglePhoto={() => setPhotoTaskId((prev) => prev === task.id ? null : task.id)}
                      onPhotoSelected={async (file) => {
                        const url = await uploadPhoto(file, task.id);
                        if (url) {
                          setPendingPhotoUrl((prev) => ({ ...prev, [task.id]: url }));
                          toast.success(t("tasks.photo.ready"));
                        } else {
                          toast.error(t("tasks.photo.uploadFailed"));
                        }
                        setPhotoTaskId(null);
                      }}
                      onCancelPhoto={() => setPhotoTaskId(null)}
                    />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* Normal animated list for small pending task sets */
            <AnimatePresence mode="popLayout">
              {pendingDbTasks.map((task) => {
                const display = resolveCategoryDisplay(task.categoryKey);
                const taskIsRecurring = task.recurrenceLabel === t("common.recurring");
                const skipped = taskIsRecurring && isSkippedToday(task.id);
                return (
                  <SortableTaskRow
                    key={task.id}
                    id={task.id}
                    className={`card-elevated p-4 flex flex-wrap items-start gap-2 relative overflow-hidden hover:shadow-md transition-shadow duration-150 ${
                      task.isOverdue ? "ring-1 ring-red-500/20" : ""
                    } ${skipped ? "opacity-50" : ""}`}
                    style={{
                      borderInlineStart: `3px solid ${task.isOverdue ? "#EF4444" : display.color}`,
                    }}
                  >
                    {({ attributes, listeners, setActivatorNodeRef, disabled }) => (
                      <>
                    {task.isOverdue && (
                      <div className="absolute top-2 start-2 bg-red-500 text-white text-[9px] px-1.5 py-0.5 rounded-full font-bold">
                        ⏰ {t("common.overdue")}
                      </div>
                    )}
                    <button
                      ref={setActivatorNodeRef}
                      {...attributes}
                      {...listeners}
                      type="button"
                      disabled={disabled}
                      className="mt-0.5 min-w-11 min-h-11 flex items-center justify-center rounded-lg touch-none cursor-grab active:cursor-grabbing text-muted/40 hover:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-30"
                      aria-label={`${t("tasks.dragHandle")}: ${task.title}`}
                      title={t("tasks.dragHandle")}
                    >
                      <GripVertical className="w-4 h-4" />
                    </button>
                    <motion.button
                      onClick={() => toggleDbTask(task.id)}
                      aria-label={`${t("tasks.markComplete")}: ${task.title}`}
                      aria-pressed={false}
                      whileTap={{ scale: 1.3 }}
                      transition={{ type: "spring", stiffness: 600, damping: 15, mass: 0.5 }}
                      className={`relative mt-0.5 min-w-11 min-h-11 rounded-xl border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                        celebratingId === task.id
                          ? "bg-success border-success"
                          : task.isOverdue
                            ? "border-red-400 hover:border-red-500 hover:bg-red-50 dark:hover:bg-red-950/20"
                            : "border-border hover:border-primary hover:bg-primary/5"
                      }`}
                    >
                      <TaskCompleteMark active={celebratingId === task.id} />
                    </motion.button>
                    <Image data-joy-restore="category" src={CATEGORY_ILLUSTRATIONS[CATEGORY_NAME_TO_KEY[display.label] ?? task.categoryKey] ?? CATEGORY_ILLUSTRATIONS.general} alt="" width={44} height={44} className="h-11 w-11 shrink-0 rounded-xl object-cover" />
                        <div className="flex-1 min-w-[120px]">
                      <p className={`text-base font-semibold leading-snug ${
                        task.isOverdue ? "text-red-700 dark:text-red-400" : "text-foreground"
                      }`}>
                        {task.title}
                      </p>
                      <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                        <span
                          data-category={CATEGORY_NAME_TO_KEY[display.label] ?? task.categoryKey}
                              className="joy-category-label text-xs px-2 py-0.5 rounded-md font-medium"
                        >
                          {display.icon ? `${display.icon} ` : ""}{display.label}
                        </span>
                        <span className="text-[10px] text-muted px-2 py-0.5 rounded-md bg-background border border-border/50">
                          {task.recurrenceLabel}
                        </span>
                        <span className="text-[10px] text-muted flex items-center gap-0.5">
                          <Clock className="w-3 h-3" />
                          {task.estimated_minutes} {t("common.minutes")}
                        </span>
                        {/* Points badge */}
                        {task.points > 0 && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-700/40">
                            ⭐ {task.points} נק&apos;
                          </span>
                        )}
                        {/* Streak badge for recurring tasks */}
                        {taskIsRecurring && (() => {
                          const streak = getStreak(task.id);
                          return streak >= 2 ? (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-orange-50 dark:bg-orange-950/30 text-orange-600 dark:text-orange-400 font-semibold border border-orange-200/50 dark:border-orange-700/30">
                              🔥{streak}
                            </span>
                          ) : null;
                        })()}
                        {/* Skipped badge */}
                        {skipped && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-muted/20 text-muted font-medium line-through border border-border/50">
                            {t("tasks.skip.skipped")}
                          </span>
                        )}
                      </div>

                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      {/* Claim button (unassigned tasks only) */}
                      {!task.assigned_to && profile?.id && (
                        <motion.button
                          onClick={() => claimTask(task.id, task.title)}
                          whileTap={{ scale: 0.88 }}
                          transition={{ type: "spring", stiffness: 600, damping: 15, mass: 0.5 }}
                          className="min-h-11 text-xs px-3 py-1 rounded-full bg-primary/10 border border-primary/30 text-primary font-bold hover:bg-primary hover:text-white transition-colors"
                          aria-label={t("tasks.claim.button")}
                          title={t("tasks.claim.button")}
                        >
                          {t("tasks.claim.button")}
                        </motion.button>
                      )}
                      {/* Unclaim button (tasks claimed by current user) */}
                      {task.assigned_to && task.assigned_to === profile?.id && (
                        <motion.button
                          onClick={() => unclaimTask(task.id)}
                          whileTap={{ scale: 0.88 }}
                          transition={{ type: "spring", stiffness: 600, damping: 15, mass: 0.5 }}
                          className="min-h-11 text-xs px-3 py-1 rounded-full bg-primary/15 border border-primary/40 text-primary font-medium hover:bg-red-50 hover:border-red-300 hover:text-red-500 dark:hover:bg-red-950/30 transition-colors"
                          aria-label={t("tasks.claim.unclaim")}
                          title={t("tasks.claim.unclaim")}
                        >
                          ✓ {t("tasks.claim.unclaim")}
                        </motion.button>
                      )}
                      {/* Skip button (recurring only) */}
                      {taskIsRecurring && (
                        <button
                          onClick={() => {
                            toggleSkip(task.id);
                            haptic("tap");
                          }}
                          className={`min-w-11 min-h-11 inline-flex items-center justify-center rounded-lg transition-colors text-[10px] font-medium ${
                            skipped
                              ? "text-muted bg-muted/10 hover:bg-muted/20"
                              : "text-muted/50 hover:text-muted hover:bg-muted/10"
                          }`}
                          aria-label={skipped ? t("tasks.skip.unskip") : t("tasks.skip.skip")}
                          title={skipped ? t("tasks.skip.unskip") : t("tasks.skip.skip")}
                        >
                          ⏭
                        </button>
                      )}

                    </div>
                    <TaskRowOptions
                      task={task}
                      photoOpen={photoTaskId === task.id}
                      photoAttached={!!pendingPhotoUrl[task.id]}
                      onEdit={() => setEditingTask(task)}
                      onDelete={() => handleDeleteTask(task.id)}
                      onTogglePhoto={() => setPhotoTaskId((prev) => prev === task.id ? null : task.id)}
                      onPhotoSelected={async (file) => {
                        const url = await uploadPhoto(file, task.id);
                        if (url) {
                          setPendingPhotoUrl((prev) => ({ ...prev, [task.id]: url }));
                          toast.success(t("tasks.photo.ready"));
                        } else {
                          toast.error(t("tasks.photo.uploadFailed"));
                        }
                        setPhotoTaskId(null);
                      }}
                      onCancelPhoto={() => setPhotoTaskId(null)}
                    />
                      </>
                    )}
                  </SortableTaskRow>
                );
              })}
            </AnimatePresence>
          )}
            </SortableContext>
          </DndContext>
        ) : !profile ? (
          /* ---- Mock Tasks (fallback) ---- */
          <AnimatePresence mode="popLayout">
            {filteredMockTasks.map((task, i) => {
              const isCompleted = completedIds.has(`task-${i}`);
              return (
                <motion.div
                  key={`${task.title}-${i}`}
                  layout
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  whileTap={{ scale: 0.99 }}
                  className={`card-elevated p-4 flex items-start gap-3 relative overflow-hidden hover:shadow-md transition-shadow duration-150 ${
                    isCompleted ? "opacity-60" : ""
                  }`}
                >
                  <motion.button
                    onClick={() => toggleMockTask(i)}
                    aria-label={isCompleted ? `${t("tasks.undoComplete")}: ${task.title}` : `${t("tasks.markComplete")}: ${task.title}`}
                    aria-pressed={isCompleted}
                    whileTap={{ scale: 1.3 }}
                    transition={{ type: "spring", stiffness: 600, damping: 15, mass: 0.5 }}
                    className={`mt-0.5 min-w-11 min-h-11 rounded-full border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
                      isCompleted
                        ? "bg-success border-success"
                        : "border-border hover:border-primary"
                    }`}
                  >
                    {isCompleted && (
                      <motion.div
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        transition={{ type: "spring", stiffness: 500, damping: 20 }}
                      >
                        <Check className="w-3.5 h-3.5 text-white" strokeWidth={3} />
                      </motion.div>
                    )}
                  </motion.button>
                  <Image data-joy-restore="category" src={CATEGORY_ILLUSTRATIONS[task.category] ?? CATEGORY_ILLUSTRATIONS.general} alt="" width={44} height={44} className="h-11 w-11 shrink-0 rounded-xl object-cover" />
                        <div className="flex-1 min-w-[120px]">
                    <p
                      className={`text-base font-semibold ${
                        isCompleted
                          ? "line-through text-muted"
                          : "text-foreground"
                      }`}
                    >
                      {task.title}
                    </p>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded-full text-white font-medium"
                        style={{
                          backgroundColor: getCategoryColor(task.category),
                        }}
                      >
                        {getCategoryLabel(task.category)}
                      </span>
                      <span className="text-[10px] text-muted px-1.5 py-0.5 rounded-full bg-background">
                        {getRecurrenceLabel(task.recurrence_type)}
                      </span>
                      <span className="text-[10px] text-muted flex items-center gap-0.5">
                        <Clock className="w-3 h-3" />
                        {task.estimated_minutes} {t("common.minutes")}
                      </span>
                      {task.is_emergency && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 font-medium">
                          {t("emergency.title")}
                        </span>
                      )}
                    </div>
                    {task.tips.length > 0 && (
                      <p className="text-[11px] text-muted mt-1">
                        💡 {task.tips[0]}
                      </p>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        ) : null}

        {/* ---- Completed Tasks Section ---- */}
        {!tasksError && hasDbTasks && completedDbTasks.length > 0 && (
          <div className="mt-4">
            <button
              onClick={() => setShowCompleted((prev) => !prev)}
              className="flex items-center gap-2 text-sm text-muted hover:text-foreground transition-all duration-100 active:scale-[0.97] w-full"
            >
              <div className="h-px flex-1 bg-border" />
              <span className="font-medium px-2">
                {showCompleted ? "▾" : "▸"} ✅ {t("tasks.completedSection")} ({completedDbTasks.length})
              </span>
              <div className="h-px flex-1 bg-border" />
            </button>
            {showCompleted && (
              useCompletedVirtual ? (
                /* Virtual list for large completed task sets */
                <div
                  ref={completedListRef}
                  style={{ height: "240px", overflowY: "auto" }}
                  className="mt-2 scrollbar-none"
                >
                  <div
                    style={{ height: `${completedVirtualizer.getTotalSize()}px`, position: "relative" }}
                  >
                    {completedVirtualizer.getVirtualItems().map((virtualRow) => {
                      const task = completedDbTasks[virtualRow.index];
                      const display = resolveCategoryDisplay(task.categoryKey);
                      return (
                        <div
                          key={task.id}
                          data-index={virtualRow.index}
                          ref={completedVirtualizer.measureElement}
                          style={{
                            position: "absolute",
                            top: 0,
                            transform: `translateY(${virtualRow.start}px)`,
                            width: "100%",
                            paddingBottom: "8px",
                          }}
                        >
                          <div
                            className="card-elevated p-3 flex items-start gap-3 opacity-50"
                            style={{ borderInlineStart: "3px solid var(--color-success, #10B981)" }}
                          >
                            <button
                              onClick={() => toggleDbTask(task.id)}
                              aria-label={`${t("tasks.undoComplete")}: ${task.title}`}
                              aria-pressed={true}
                              className="mt-0.5 w-6 h-6 rounded-lg border-2 bg-success border-success flex items-center justify-center flex-shrink-0"
                            >
                              <Check className="w-3.5 h-3.5 text-white" strokeWidth={3} />
                            </button>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium line-through text-muted">{task.title}</p>
                              <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                <span
                                  className="text-[10px] px-2 py-0.5 rounded-md text-white/80 font-medium"
                                  style={{ backgroundColor: display.color }}
                                >
                                  {display.icon ? `${display.icon} ` : ""}{display.label}
                                </span>
                                <span className="text-[10px] text-muted px-2 py-0.5 rounded-md bg-background border border-border/50">
                                  {task.recurrenceLabel}
                                </span>
                                {task.points > 0 && (
                                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-700/40">
                                    ⭐ {task.points} נק&apos;
                                  </span>
                                )}
                              </div>
                            </div>
                            <button
                              onClick={() => setEditingTask(task)}
                              className="min-w-11 min-h-11 inline-flex items-center justify-center rounded-lg text-muted/60 hover:text-primary hover:bg-primary/5 transition-colors"
                              aria-label={`${t("tasks.editTask")}: ${task.title}`}
                              title={t("tasks.editTask")}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                /* Normal list for small completed task sets */
                <div className="space-y-2 mt-2">
                  {completedDbTasks.map((task) => {
                    const display = resolveCategoryDisplay(task.categoryKey);
                    return (
                      <motion.div
                        key={task.id}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        className="card-elevated p-3 flex items-start gap-3 opacity-50"
                        style={{ borderInlineStart: "3px solid var(--color-success, #10B981)" }}
                      >
                        <button
                          onClick={() => toggleDbTask(task.id)}
                          aria-label={`${t("tasks.undoComplete")}: ${task.title}`}
                          aria-pressed={true}
                          className="mt-0.5 w-6 h-6 rounded-lg border-2 bg-success border-success flex items-center justify-center flex-shrink-0"
                        >
                          <Check className="w-3.5 h-3.5 text-white" strokeWidth={3} />
                        </button>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium line-through text-muted">{task.title}</p>
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                            <span
                              className="text-[10px] px-2 py-0.5 rounded-md text-white/80 font-medium"
                              style={{ backgroundColor: display.color }}
                            >
                              {display.icon ? `${display.icon} ` : ""}{display.label}
                            </span>
                            <span className="text-[10px] text-muted px-2 py-0.5 rounded-md bg-background border border-border/50">
                              {task.recurrenceLabel}
                            </span>
                            {task.points > 0 && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-700/40">
                                ⭐ {task.points} נק&apos;
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          onClick={() => setEditingTask(task)}
                          className="min-w-11 min-h-11 inline-flex items-center justify-center rounded-lg text-muted/60 hover:text-primary hover:bg-primary/5 transition-colors"
                          aria-label={`${t("tasks.editTask")}: ${task.title}`}
                          title={t("tasks.editTask")}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </motion.div>
                    );
                  })}
                </div>
              )
            )}
          </div>
        )}

        {/* ---- Needs-Review Section ----
            Tasks the nightly planner found overdue by more than 14 days.
            It never moves these on its own (see src/lib/auto-scheduler.ts)
            -- they stay right where they are, with their real due_date, so
            it's obvious how long they've actually been waiting. This is
            the "משימות ישנות לבדיקה" visibility Elad asked for. */}
        {!tasksError && hasDbTasks && needsReviewDbTasks.length > 0 && (
          <div className="mt-4">
            <button
              onClick={() => setShowNeedsReview((prev) => !prev)}
              className="flex items-center gap-2 text-sm text-muted hover:text-foreground transition-all duration-100 active:scale-[0.97] w-full"
              aria-expanded={showNeedsReview}
            >
              <div className="h-px flex-1 bg-border" />
              <span className="font-medium px-2">
                {showNeedsReview ? "▾" : "▸"} 🗂️ {t("tasks.needsReviewTitle")} ({needsReviewDbTasks.length})
              </span>
              <div className="h-px flex-1 bg-border" />
            </button>
            {showNeedsReview && (
              <div className="space-y-2 mt-2">
                <p className="text-xs text-muted px-1">{t("tasks.needsReviewExplain")}</p>
                {needsReviewDbTasks.map((task) => {
                  const display = resolveCategoryDisplay(task.categoryKey);
                  return (
                    <motion.div
                      key={task.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="card-elevated p-3 flex items-start gap-3"
                      style={{ borderInlineStart: "3px solid var(--color-warning, #F59E0B)" }}
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium">{task.title}</p>
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <span
                            className="text-[10px] px-2 py-0.5 rounded-md text-white/80 font-medium"
                            style={{ backgroundColor: display.color }}
                          >
                            {display.icon ? `${display.icon} ` : ""}{display.label}
                          </span>
                          {task.dueDate && (
                            <span className="text-[10px] text-muted px-2 py-0.5 rounded-md bg-background border border-border/50">
                              {task.dueDate}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        onClick={() => bringBackToToday(task.id)}
                        className="text-xs px-2.5 py-1.5 rounded-lg bg-primary/10 text-primary font-medium hover:bg-primary/20 transition-colors flex-shrink-0"
                      >
                        {t("tasks.bringBackToToday")}
                      </button>
                    </motion.div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
      </div>

      {/* Task Category Manager modal */}
      <AnimatePresence>
        {showCategoryManager && (
          <TaskCategoryManager
            categories={taskCategories}
            onAdd={addTaskCategory}
            onUpdate={updateTaskCategory}
            onDelete={deleteTaskCategory}
            onReorder={reorderTaskCategories}
            onClose={() => setShowCategoryManager(false)}
          />
        )}
      </AnimatePresence>

      {/* Task Template Picker */}
      <TaskTemplatePicker
        open={showTemplatePicker}
        onClose={() => setShowTemplatePicker(false)}
        onAddTasks={handleAddFromTemplate}
      />

      <AnimatePresence>
        {editingTask && (
          <EditTaskModal
            key={editingTask.id}
            task={editingTask}
            taskCategories={taskCategories}
            categoryMap={categoryMap}
            saving={isSavingEdit}
            onClose={() => {
              if (!isSavingEdit) setEditingTask(null);
            }}
            onSave={handleSaveTaskEdit}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

type SortableTaskRowRenderProps = {
  attributes: ReturnType<typeof useSortable>["attributes"];
  listeners: ReturnType<typeof useSortable>["listeners"];
  setActivatorNodeRef: ReturnType<typeof useSortable>["setActivatorNodeRef"];
  disabled: boolean;
};

function SortableTaskRow({
  id,
  className,
  style,
  children,
}: {
  id: string;
  className: string;
  style?: CSSProperties;
  children: (props: SortableTaskRowRenderProps) => ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  return (
    <motion.div
      ref={setNodeRef}
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      whileTap={{ scale: 0.99 }}
      className={`${className} ${isDragging ? "opacity-40 z-10" : ""}`}
      style={{
        ...style,
        transform: CSS.Transform.toString(transform),
        transition,
      }}
    >
      {children({ attributes, listeners, setActivatorNodeRef, disabled: false })}
    </motion.div>
  );
}

function TaskRowOptions({ task, photoOpen, photoAttached, onEdit, onDelete, onTogglePhoto, onPhotoSelected, onCancelPhoto }: {
  task: DbTaskView;
  photoOpen: boolean;
  photoAttached: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onTogglePhoto: () => void;
  onPhotoSelected: (file: File) => Promise<void>;
  onCancelPhoto: () => void;
}) {
  const { t, locale } = useTranslation();
  return (
    <details className="group w-full border-t border-border/60">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden" aria-label={`${locale === "he" ? "אפשרויות" : "Options"}: ${task.title}`}>
        {locale === "he" ? "אפשרויות" : "Options"}
        <ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
      </summary>
      <div className="flex flex-wrap gap-2 pb-2">
        <button type="button" onClick={onEdit} aria-label={`${t("tasks.editTask")}: ${task.title}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm text-foreground hover:bg-background"><Pencil className="h-4 w-4" />{t("tasks.editTask")}</button>
        <button type="button" onClick={onTogglePhoto} aria-label={`${t("tasks.photo.addPhoto")}: ${task.title}`} aria-pressed={photoOpen} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm text-foreground hover:bg-background"><Camera className="h-4 w-4" />{t("tasks.photo.addPhoto")}</button>
        <button type="button" onClick={onDelete} aria-label={`${t("tasks.deleteTask")}: ${task.title}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm text-foreground hover:bg-background"><Trash2 className="h-4 w-4" />{t("tasks.deleteTask")}</button>
      </div>
      {photoOpen && <TaskPhotoCapture onPhotoSelected={onPhotoSelected} onCancel={onCancelPhoto} />}
      {photoAttached && !photoOpen && <p className="pb-2 text-sm text-primary">{t("tasks.photo.attached")}</p>}
    </details>
  );
}

function resolveTaskCategoryName({
  task,
  taskCategories,
  categoryMap,
}: {
  task: DbTaskView;
  taskCategories: TaskCategoryRow[];
  categoryMap: Record<string, string>;
}) {
  const fromCategoryId = task.category_id ? categoryMap[task.category_id] : null;
  if (fromCategoryId) return fromCategoryId;

  const dynamicCategory = taskCategories.find((category) => category.id === task.categoryKey);
  if (dynamicCategory) return dynamicCategory.name;

  return CATEGORY_KEY_TO_NAME[task.categoryKey] ?? taskCategories[0]?.name ?? "";
}

function EditTaskModal({
  task,
  taskCategories,
  categoryMap,
  saving,
  onClose,
  onSave,
}: {
  task: DbTaskView;
  taskCategories: TaskCategoryRow[];
  categoryMap: Record<string, string>;
  saving: boolean;
  onClose: () => void;
  onSave: (title: string, categoryName: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(task.title);
  const [categoryName, setCategoryName] = useState(() =>
    resolveTaskCategoryName({ task, taskCategories, categoryMap })
  );
  const focusRef = useFocusTrap<HTMLFormElement>(true, onClose);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim() || saving) return;
    await onSave(title, categoryName);
  };

  return (
    <>
      <motion.div
        key="edit-task-backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm"
        onClick={saving ? undefined : onClose}
      />
      <motion.form
        key="edit-task-modal"
        ref={focusRef}
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-task-title"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 24 }}
        transition={{ duration: 0.18, ease: "easeOut" }}
        className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-lg rounded-2xl border border-border bg-background p-4 shadow-2xl"
        dir="rtl"
      >
        <div className="mb-4">
          <h2 id="edit-task-title" className="text-base font-bold text-foreground">
            {t("tasks.editTask")}
          </h2>
          <p className="mt-0.5 text-xs text-muted">{t("tasks.editTaskSubtitle")}</p>
        </div>

        <label className="block text-xs font-medium text-muted" htmlFor="edit-task-title-input">
          {t("tasks.editTitleLabel")}
        </label>
        <input
          id="edit-task-title-input"
          type="text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary"
          placeholder={t("tasks.editTitlePlaceholder")}
          dir="rtl"
          disabled={saving}
          autoFocus
        />

        <div className="mt-4">
          <p className="mb-2 text-xs font-medium text-muted">{t("tasks.editCategoryLabel")}</p>
          <div role="radiogroup" aria-label={t("tasks.editCategoryLabel")} className="flex flex-wrap gap-2">
            {taskCategories.map((category) => {
              const selected = categoryName === category.name;
              return (
                <button
                  key={category.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setCategoryName(category.name)}
                  disabled={saving}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    selected
                      ? "text-white"
                      : "border border-border bg-background text-muted hover:bg-surface-hover"
                  }`}
                  style={selected ? { backgroundColor: category.color } : undefined}
                >
                  {category.icon} {category.name}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-5 flex gap-2">
          <button
            type="submit"
            disabled={!title.trim() || saving}
            className="flex flex-1 items-center justify-center gap-2 rounded-2xl gradient-primary py-3 text-sm font-semibold text-white shadow-md shadow-primary/20 transition-transform duration-100 active:scale-[0.97] disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("common.save")}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-xl border border-border px-4 py-3 text-sm text-muted transition-transform duration-100 active:scale-[0.95] disabled:opacity-50"
          >
            {t("common.cancel")}
          </button>
        </div>
      </motion.form>
    </>
  );
}

export default function TasksPage() {
  const newUi = useNewUi();
  return newUi ? <TasksV2 /> : <TasksPageV1 />;
}
