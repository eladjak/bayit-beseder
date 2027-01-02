"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useSupabase } from "@/components/SupabaseProvider";
import { trackEvent } from "@/lib/analytics";
import type {
  TaskCompletionRow,
} from "@/lib/types/database";

const JERUSALEM_DAY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jerusalem",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function getJerusalemDayKey(value: Date): string {
  return JERUSALEM_DAY_FORMATTER.format(value);
}

interface UseCompletionsOptions {
  /** Filter by task id */
  taskId?: string;
  /** Filter by user id (completed_by or legacy user_id) */
  userId?: string;
  /** Maximum number of completions to fetch */
  limit?: number;
}

interface LeaderboardEntry {
  userId: string;
  completionCount: number;
}

interface UseCompletionsReturn {
  completions: TaskCompletionRow[];
  loading: boolean;
  error: string | null;
  /** Only a failed load. `error` also carries a failed complete or undo. */
  loadError: string | null;
  markComplete: (params: {
    taskId: string;
    userId: string;
    householdId?: string;
    photoUrl?: string;
    notes?: string;
    recurring?: boolean;
  }) => Promise<TaskCompletionRow | null>;
  undoComplete: (taskId: string) => Promise<boolean>;
  getHistory: (taskId: string) => Promise<TaskCompletionRow[]>;
  /** Leaderboard data: completion count per user, sorted descending */
  leaderboard: LeaderboardEntry[];
  /** Set of task IDs that were completed today */
  todayCompletionIds: Set<string>;
  /** Check if a specific task was completed today */
  isCompletedToday: (taskId: string) => boolean;
  refetch: () => Promise<void>;
}

/**
 * Hook for task completion operations with leaderboard data.
 * Returns empty array (no error) when Supabase is not connected or table doesn't exist.
 * Falls back gracefully - both completed_by (new) and user_id (legacy) columns are supported.
 */
export function useCompletions(
  options: UseCompletionsOptions = {}
): UseCompletionsReturn {
  const supabase = useSupabase();
  const [completions, setCompletions] = useState<TaskCompletionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchCompletions = useCallback(async () => {
    setLoading(true);
    setError(null);
    setLoadError(null);

    try {
      let query = supabase
        .from("task_completions")
        .select("*")
        .order("completed_at", { ascending: false });

      if (options.taskId) {
        query = query.eq("task_id", options.taskId);
      }
      if (options.userId) {
        query = query.eq("user_id", options.userId);
      }
      if (options.limit) {
        query = query.limit(options.limit);
      }

      const { data, error: fetchError } = await query;

      if (fetchError) {
        setError(fetchError.message);
        setLoadError(fetchError.message);
        setCompletions([]);
      } else {
        setCompletions(data ?? []);
      }
    } catch {
      // Keep previously loaded completions and expose the failed read when offline.
      setError("Unable to load completions");
      setLoadError("Unable to load completions");
    } finally {
      setLoading(false);
    }
  }, [supabase, options.taskId, options.userId, options.limit]);

  useEffect(() => {
    fetchCompletions();
  }, [fetchCompletions]);

  // Track the current Asia/Jerusalem calendar day so a screen left open across
  // midnight automatically stops marking yesterday's recurring tasks complete.
  const [todayKey, setTodayKey] = useState<string>(() => getJerusalemDayKey(new Date()));

  useEffect(() => {
    const syncDay = () => {
      const next = getJerusalemDayKey(new Date());
      setTodayKey((prev) => (prev === next ? prev : next));
    };
    const interval = setInterval(syncDay, 60_000);
    const handleVisibility = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        syncDay();
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("focus", syncDay);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibility);
    }
    return () => {
      clearInterval(interval);
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", syncDay);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibility);
      }
    };
  }, []);

  // Compute today's completion IDs (task IDs completed today)
  const todayCompletionIds = useMemo((): Set<string> => {
    const ids = new Set<string>();
    for (const c of completions) {
      if (getJerusalemDayKey(new Date(c.completed_at)) === todayKey) {
        ids.add(c.task_id);
      }
    }
    return ids;
  }, [completions, todayKey]);

  const isCompletedToday = useCallback(
    (taskId: string): boolean => todayCompletionIds.has(taskId),
    [todayCompletionIds]
  );

  // Compute leaderboard from completions
  const leaderboard = useMemo((): LeaderboardEntry[] => {
    const counts: Record<string, number> = {};
    for (const c of completions) {
      const uid = c.user_id;
      counts[uid] = (counts[uid] ?? 0) + 1;
    }
    return Object.entries(counts)
      .map(([userId, completionCount]) => ({ userId, completionCount }))
      .sort((a, b) => b.completionCount - a.completionCount);
  }, [completions]);

  const markComplete = useCallback(
    async (params: {
      taskId: string;
      userId: string;
      householdId?: string;
      photoUrl?: string;
      notes?: string;
      /** If true, don't permanently change the task status (for recurring tasks) */
      recurring?: boolean;
    }): Promise<TaskCompletionRow | null> => {
      try {
        const { data, error: rpcError } = await supabase.rpc("transition_task_completion", {
          p_task_id: params.taskId,
          p_action: "complete",
          p_completion_id: crypto.randomUUID(),
          p_photo_url: params.photoUrl ?? null,
          p_notes: params.notes ?? null,
        }).single();
        if (rpcError || !data) {
          setError("לא ניתן להשלים את המשימה");
          return null;
        }
        setError(null);
        setCompletions((prev) => [data, ...prev.filter((row) => row.id !== data.id)]);
        trackEvent("task_complete");
        return data;
      } catch {
        setError("לא ניתן להשלים את המשימה. יש לנסות שוב כשהחיבור יחזור.");
        return null;
      }
    },
    [supabase]
  );

  const undoComplete = useCallback(async (taskId: string): Promise<boolean> => {
    try {
      const { data, error: rpcError } = await supabase.rpc("transition_task_completion", {
        p_task_id: taskId,
        p_action: "undo",
      }).single();
      if (rpcError || !data) {
        setError("לא ניתן לבטל את השלמת המשימה");
        return false;
      }
      setError(null);
      setCompletions((prev) => prev.filter((row) => row.id !== data.id));
      return true;
    } catch {
      setError("לא ניתן לבטל את השלמת המשימה. יש לנסות שוב כשהחיבור יחזור.");
      return false;
    }
  }, [supabase]);

  const getHistory = useCallback(
    async (taskId: string): Promise<TaskCompletionRow[]> => {
      try {
        const { data, error: fetchError } = await supabase
          .from("task_completions")
          .select("*")
          .eq("task_id", taskId)
          .order("completed_at", { ascending: false });

        if (fetchError) {
          setError(fetchError.message);
          return [];
        }

        return data ?? [];
      } catch {
        return [];
      }
    },
    [supabase]
  );

  return {
    completions,
    loading,
    error,
    loadError,
    markComplete,
    undoComplete,
    getHistory,
    leaderboard,
    todayCompletionIds,
    isCompletedToday,
    refetch: fetchCompletions,
  };
}
