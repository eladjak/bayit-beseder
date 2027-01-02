"use client";

// SQL Migration (run in Supabase SQL Editor):
// ---------------------------------------------------------
// CREATE TABLE shopping_items (
//   id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
//   household_id UUID REFERENCES households(id) NOT NULL,
//   title TEXT NOT NULL,
//   quantity SMALLINT DEFAULT 1,
//   unit TEXT,
//   category TEXT DEFAULT 'אחר',
//   checked BOOLEAN DEFAULT FALSE,
//   added_by UUID REFERENCES profiles(id),
//   created_at TIMESTAMPTZ DEFAULT NOW()
// );
// ALTER TABLE shopping_items ENABLE ROW LEVEL SECURITY;
// CREATE POLICY "Users can manage shopping items in their household"
//   ON shopping_items FOR ALL
//   USING (household_id IN (SELECT household_id FROM profiles WHERE id = auth.uid()));
// ---------------------------------------------------------

import { useState, useEffect, useCallback, useRef } from "react";
import { createClient, isSupabaseConfigured } from "@/lib/supabase";
import { trackEvent } from "@/lib/analytics";

// ShoppingCategory is now an open string type to support custom categories
export type ShoppingCategory = string;

export interface ShoppingItem {
  id: string;
  title: string;
  quantity?: number;
  unit?: string;
  category: ShoppingCategory;
  checked: boolean;
  added_by: string;
  created_at: string;
}

export type ShoppingAddItemResult =
  | { ok: true }
  | {
      ok: false;
      reason: "not_authenticated" | "no_household" | "insert_failed" | "unexpected";
      error: string;
    };

// Fallback color/icon maps for categories that don't have dynamic data yet
export const CATEGORY_COLORS: Record<string, string> = {
  "מזון": "#22C55E",
  "ניקיון": "#3B82F6",
  "חיות": "#F97316",
  "בית": "#8B5CF6",
  "אחר": "#6B7280",
  "טיפוח": "#EC4899",
  "תרופות": "#EF4444",
};

export const SHOPPING_CATEGORY_ICONS: Record<string, string> = {
  "מזון": "🛒",
  "ניקיון": "🧹",
  "חיות": "🐾",
  "בית": "🏠",
  "אחר": "📦",
  "טיפוח": "💄",
  "תרופות": "💊",
};

export const SHOPPING_CATEGORY_ILLUSTRATIONS: Record<string, string> = {
  "מזון": "/illustrations/shopping-food.jpg",
  "ניקיון": "/illustrations/shopping-cleaning.jpg",
  "חיות": "/illustrations/shopping-pets.jpg",
  "בית": "/illustrations/shopping-home.jpg",
  "אחר": "/illustrations/empty-shopping.jpg",
  "טיפוח": "/illustrations/shopping-beauty.jpg",
  "תרופות": "/illustrations/shopping-pharmacy.jpg",
};

const DEFAULT_MOCK_ITEMS: ShoppingItem[] = [
  { id: "s1", title: "חלב", category: "חלב", checked: false, added_by: "אני", created_at: "2026-02-19T08:00:00Z" },
  { id: "s2", title: "לחם", category: "מאפים ודגנים", checked: false, added_by: "אני", created_at: "2026-02-19T08:01:00Z" },
  { id: "s3", title: "ביצים", quantity: 12, unit: "יח׳", category: "בשר, ביצים ודגים", checked: false, added_by: "השותף/ה", created_at: "2026-02-19T08:02:00Z" },
  { id: "s4", title: "גבינה צהובה", category: "מוצרי חלב", checked: true, added_by: "השותף/ה", created_at: "2026-02-19T07:00:00Z" },
  { id: "s5", title: "סבון כלים", category: "ניקיון וכביסה", checked: false, added_by: "אני", created_at: "2026-02-19T09:00:00Z" },
  { id: "s6", title: "אקונומיקה", category: "ניקיון וכביסה", checked: false, added_by: "השותף/ה", created_at: "2026-02-19T09:01:00Z" },
  { id: "s7", title: "אוכל לחיות", quantity: 2, unit: "ק״ג", category: "חיות מחמד", checked: false, added_by: "אני", created_at: "2026-02-19T10:00:00Z" },
  { id: "s8", title: "חול לארגז", category: "חיות מחמד", checked: false, added_by: "השותף/ה", created_at: "2026-02-19T10:01:00Z" },
  { id: "s9", title: "נורות", quantity: 4, unit: "יח׳", category: "שונות", checked: false, added_by: "אני", created_at: "2026-02-19T11:00:00Z" },
];

const STORAGE_KEY = "bayit-beseder-shopping-list";

type ShoppingEdit = Partial<Pick<ShoppingItem, "title" | "quantity" | "unit" | "category">>;
type ShoppingEditResult = true | false | "pending";

interface UseShoppingListReturn {
  items: ShoppingItem[];
  storage: "server" | "device";
  loadError: string | null;
  retrying: boolean;
  deviceItems: ShoppingItem[];
  retry: () => Promise<void>;
  loading: boolean;
  addItem: (
    title: string,
    category: ShoppingCategory,
    quantity?: number,
    unit?: string
  ) => Promise<ShoppingAddItemResult>;
  toggleItem: (id: string) => void;
  removeItem: (id: string) => void;
  editItem: (itemId: string, updates: ShoppingEdit) => Promise<ShoppingEditResult>;
  moveItemToCategory: (itemId: string, newCategory: string) => Promise<ShoppingEditResult>;
  clearChecked: () => void;
}

/** Map a Supabase row to the ShoppingItem interface used by the UI */
function toShoppingItem(row: {
  id: string;
  title: string;
  quantity: number;
  unit: string | null;
  category: string;
  checked: boolean;
  added_by: string | null;
  created_at: string;
}): ShoppingItem {
  return {
    id: row.id,
    title: row.title,
    quantity: row.quantity === 1 ? undefined : row.quantity,
    unit: row.unit ?? undefined,
    category: row.category,
    checked: row.checked,
    added_by: row.added_by ?? "unknown",
    created_at: row.created_at,
  };
}

export function useShoppingList(): UseShoppingListReturn {
  const [items, setItems] = useState<ShoppingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [storage, setStorage] = useState<"server" | "device">("server");
  const [retrying, setRetrying] = useState(false);
  const retryingRef = useRef(false);
  const toggleSavedRef = useRef<Map<string, boolean>>(new Map());
  const toggleQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const toggleSeqRef = useRef<Map<string, number>>(new Map());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deviceItems, setDeviceItems] = useState<ShoppingItem[]>([]);
  const usingMockRef = useRef(false);
  // Keep a ref that always reflects the latest items so async callbacks
  // (e.g. toggleItem) never capture a stale closure value.
  const itemsRef = useRef<ShoppingItem[]>([]);
  const editsInFlight = useRef(new Set<string>());

  // ---- Load from localStorage or use defaults ----
  const loadFromLocalStorage = useCallback((defaults = true): ShoppingItem[] => {
    if (typeof window === "undefined") return defaults ? DEFAULT_MOCK_ITEMS : [];
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        return Array.isArray(parsed) ? (defaults ? parsed : parsed.filter((item: ShoppingItem) => !DEFAULT_MOCK_ITEMS.some((demo) => demo.id === item.id && demo.created_at === item.created_at))) : (defaults ? DEFAULT_MOCK_ITEMS : []);
      }
    } catch {
      // Invalid JSON in storage
    }
    return defaults ? DEFAULT_MOCK_ITEMS : [];
  }, []);

  // ---- Save to localStorage ----
  const saveToLocalStorage = useCallback((items: ShoppingItem[]) => {
    if (typeof window === "undefined") return false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
      return true;
    } catch {
      return false;
    }
  }, []);

  // ---- Fetch items from Supabase (or fall back to localStorage mock) ----
  const fetchItems = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      usingMockRef.current = true;
      setStorage("device");
      setLoadError("Unable to load the shared shopping list.");
      const localItems = loadFromLocalStorage();
      setItems(localItems);
      setLoading(false);
      return;
    }

    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("shopping_items")
        .select("*")
        .order("created_at", { ascending: false });

      if (error) {
        // Table may not exist yet -- fall back to localStorage mock
        usingMockRef.current = true;
        setStorage("device");
        setLoadError("Unable to load the shared shopping list.");
        const localItems = loadFromLocalStorage(false);
        setItems(localItems);
      } else {
        usingMockRef.current = false;
        setStorage("server");
        setLoadError(null);
        setDeviceItems(loadFromLocalStorage(false));
        setItems((data ?? []).map(toShoppingItem));
      }
    } catch {
      // Supabase not reachable
      usingMockRef.current = true;
      setStorage("device");
      setLoadError("Unable to load the shared shopping list.");
      const localItems = loadFromLocalStorage(false);
      setItems(localItems);
    } finally {
      setLoading(false);
    }
  }, [loadFromLocalStorage]);

  const retry = useCallback(async () => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    setRetrying(true);
    try { await fetchItems(); } finally { retryingRef.current = false; setRetrying(false); }
  }, [fetchItems]);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  // ---- Realtime subscription ----
  useEffect(() => {
    if (!isSupabaseConfigured()) return;

    try {
      const supabase = createClient();
      const channel = supabase
        .channel("shopping-items-realtime")
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "shopping_items" },
          (payload) => {
            if (usingMockRef.current) return;
            if (payload.eventType === "INSERT") {
              const newItem = toShoppingItem(payload.new as {
                id: string;
                title: string;
                quantity: number;
                unit: string | null;
                category: string;
                checked: boolean;
                added_by: string | null;
                created_at: string;
              });
              // Dedupe: the adder already inserted this item optimistically
              // (see addItem). Only append if it isn't already present.
              setItems((prev) =>
                prev.some((item) => item.id === newItem.id)
                  ? prev
                  : [newItem, ...prev]
              );
            } else if (payload.eventType === "UPDATE") {
              const updated = toShoppingItem(payload.new as {
                id: string;
                title: string;
                quantity: number;
                unit: string | null;
                category: string;
                checked: boolean;
                added_by: string | null;
                created_at: string;
              });
              setItems((prev) =>
                prev.map((item) => (item.id === updated.id ? updated : item))
              );
            } else if (payload.eventType === "DELETE") {
              const deleted = payload.old as { id: string };
              setItems((prev) => prev.filter((item) => item.id !== deleted.id));
            }
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    } catch {
      // Realtime not available -- silently ignore
    }
  }, []);

  // ---- CRUD operations ----

  const addItem = useCallback(
    async (
      title: string,
      category: ShoppingCategory,
      quantity?: number,
      unit?: string
    ): Promise<ShoppingAddItemResult> => {
      if (usingMockRef.current) {
        const newItem: ShoppingItem = {
          id: `s${Date.now()}`,
          title,
          quantity,
          unit,
          category,
          checked: false,
          added_by: "אני",
          created_at: new Date().toISOString(),
        };
        setItems((prev) => {
          const updated = [newItem, ...prev];
          saveToLocalStorage(updated);
          return updated;
        });
        trackEvent("shopping_add");
        return { ok: true };
      }

      try {
        const supabase = createClient();

        // Get current user's household_id
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError || !user) {
          return {
            ok: false,
            reason: "not_authenticated",
            error: "צריך להתחבר כדי להוסיף פריטים לרשימה.",
          };
        }

        const { data: profile } = await supabase
          .from("profiles")
          .select("household_id")
          .eq("id", user.id)
          .single();

        let householdId = profile?.household_id as string | null;

        // Auto-create household if user doesn't have one yet
        if (!householdId) {
          const res = await fetch("/api/invite", { method: "POST" });
          if (res.ok) {
            const invite = await res.json();
            householdId = invite.householdId as string;
          }
        }

        if (!householdId) {
          return {
            ok: false,
            reason: "no_household",
            error: "לא נמצא בית פעיל להוספת הפריט.",
          };
        }

        const { data: inserted, error } = await supabase
          .from("shopping_items")
          .insert({
            household_id: householdId,
            title,
            category,
            quantity: quantity ?? 1,
            unit: unit ?? null,
            added_by: user.id,
          })
          .select()
          .single();
        if (error) {
          return {
            ok: false,
            reason: "insert_failed",
            error: "לא הצלחנו להוסיף את הפריט. נסו שוב.",
          };
        }
        trackEvent("shopping_add");
        // Optimistically add the new row to local state immediately.
        // Realtime INSERT events are not always delivered in time (or at all),
        // so we do not rely on them for the adder's own item — the realtime
        // handler dedupes by id to avoid a double when the event does arrive.
        if (inserted) {
          const newItem = toShoppingItem(inserted);
          setItems((prev) =>
            prev.some((item) => item.id === newItem.id)
              ? prev
              : [newItem, ...prev]
          );
        }
        return { ok: true };
      } catch {
        return {
          ok: false,
          reason: "unexpected",
          error: "לא הצלחנו להוסיף את הפריט. נסו שוב.",
        };
      }
    },
    [saveToLocalStorage]
  );

  const toggleItem = useCallback(async (id: string) => {
    if (usingMockRef.current) {
      setItems((prev) => {
        const updated = prev.map((item) =>
          item.id === id ? { ...item, checked: !item.checked } : item
        );
        saveToLocalStorage(updated);
        return updated;
      });
      return;
    }

    const current = itemsRef.current.find((item) => item.id === id);
    if (!current) return;
    const nextChecked = !current.checked;
    // With no write on its way, what is on the screen is what the database holds.
    if (!toggleQueueRef.current.has(id)) toggleSavedRef.current.set(id, current.checked);
    const seq = (toggleSeqRef.current.get(id) ?? 0) + 1;
    toggleSeqRef.current.set(id, seq);

    // Optimistic update (sync ref immediately so rapid double-taps see the new state)
    itemsRef.current = itemsRef.current.map((item) =>
      item.id === id ? { ...item, checked: nextChecked } : item
    );
    setItems((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, checked: nextChecked } : item
      )
    );

    const revertToggle = () => {
      // Never roll back a newer toggle choice if this request was superseded.
      if (toggleSeqRef.current.get(id) !== seq) return;
      // Go back to the last value the database confirmed, not to an earlier tap that also failed.
      const savedChecked = toggleSavedRef.current.get(id) ?? !nextChecked;
      itemsRef.current = itemsRef.current.map((item) =>
        item.id === id ? { ...item, checked: savedChecked } : item
      );
      setItems((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, checked: savedChecked } : item
        )
      );
    };

    // Serialize DB writes per item so an older toggle can never arrive last and overwrite a newer one.
    const prevRun = toggleQueueRef.current.get(id) ?? Promise.resolve();
    const run = prevRun
      .catch(() => {})
      .then(async () => {
        try {
          const supabase = createClient();
          const { error } = await supabase
            .from("shopping_items")
            .update({ checked: nextChecked })
            .eq("id", id);

          if (error) {
            revertToggle();
          } else {
            toggleSavedRef.current.set(id, nextChecked);
          }
        } catch {
          revertToggle();
        }
      })
      .finally(() => {
        if (toggleQueueRef.current.get(id) === run) {
          toggleQueueRef.current.delete(id);
        }
      });
    toggleQueueRef.current.set(id, run);
    await run;
  }, [saveToLocalStorage]);

  const removeItem = useCallback(async (id: string) => {
    if (usingMockRef.current) {
      setItems((prev) => {
        const updated = prev.filter((item) => item.id !== id);
        saveToLocalStorage(updated);
        return updated;
      });
      return;
    }

    // Optimistic update — restore only the removed item on failure so concurrent Realtime additions survive
    const removedItem = itemsRef.current.find((item) => item.id === id);
    itemsRef.current = itemsRef.current.filter((item) => item.id !== id);
    setItems((prev) => prev.filter((item) => item.id !== id));

    const restoreRemoved = () => {
      if (!removedItem) return;
      setItems((prev) => (prev.some((i) => i.id === removedItem.id) ? prev : [removedItem, ...prev]));
    };

    try {
      const supabase = createClient();
      const { error } = await supabase
        .from("shopping_items")
        .delete()
        .eq("id", id);

      if (error) {
        restoreRemoved();
      }
    } catch {
      restoreRemoved();
    }
  }, [saveToLocalStorage]);

  const editItem = useCallback(async (itemId: string, updates: ShoppingEdit): Promise<ShoppingEditResult> => {
    if (editsInFlight.current.has(itemId)) return "pending";
    if (!itemsRef.current.some((item) => item.id === itemId)) return false;
    const apply = (items: ShoppingItem[]) => items.map((item) =>
      item.id === itemId ? { ...item, ...updates } : item
    );

    if (usingMockRef.current) {
      const updated = apply(itemsRef.current);
      if (!saveToLocalStorage(updated)) return false;
      itemsRef.current = updated;
      setItems(apply);
      return true;
    }

    editsInFlight.current.add(itemId);
    try {
      const supabase = createClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user) return false;

      const { data: edited, error } = await supabase
        .from("shopping_items")
        .update(updates)
        .eq("id", itemId)
        .select("id")
        .maybeSingle();
      if (error || edited?.id !== itemId) return false;
      setItems(apply);
      return true;
    } catch {
      return false;
    } finally {
      editsInFlight.current.delete(itemId);
    }
  }, [saveToLocalStorage]);

  const moveItemToCategory = useCallback((itemId: string, newCategory: string) =>
    editItem(itemId, { category: newCategory }), [editItem]);

  const clearChecked = useCallback(async () => {
    if (usingMockRef.current) {
      setItems((prev) => {
        const updated = prev.filter((item) => !item.checked);
        saveToLocalStorage(updated);
        return updated;
      });
      return;
    }

    // Optimistic update — restore only removed checked items on failure
    const removedChecked = itemsRef.current.filter((item) => item.checked);
    itemsRef.current = itemsRef.current.filter((item) => !item.checked);
    setItems((prev) => prev.filter((item) => !item.checked));

    const restoreChecked = () => {
      if (removedChecked.length === 0) return;
      setItems((prev) => {
        const existingIds = new Set(prev.map((i) => i.id));
        const missing = removedChecked.filter((i) => !existingIds.has(i.id));
        return missing.length ? [...prev, ...missing] : prev;
      });
    };

    try {
      const supabase = createClient();

      // Get current user's household_id
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        restoreChecked();
        return;
      }

      const { data: profile } = await supabase
        .from("profiles")
        .select("household_id")
        .eq("id", user.id)
        .single();

      if (!profile?.household_id) {
        restoreChecked();
        return;
      }

      const { error } = await supabase
        .from("shopping_items")
        .delete()
        .eq("household_id", profile.household_id)
        .eq("checked", true);

      if (error) {
        restoreChecked();
      }
    } catch {
      restoreChecked();
    }
  }, [items, saveToLocalStorage]);

  // Keep ref in sync with state so async callbacks read the latest value
  itemsRef.current = items;

  return { items, loading, storage, loadError, deviceItems, retrying, retry, addItem, toggleItem, removeItem, editItem, moveItemToCategory, clearChecked };
}
