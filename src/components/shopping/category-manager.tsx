"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Plus, Pencil, Trash2, ArrowUp, ArrowDown, Check } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/hooks/useTranslation";
import { useAsyncDraft } from "@/hooks/useAsyncDraft";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import type { ShoppingCategoryRow } from "@/hooks/useShoppingCategories";

const COLOR_OPTIONS = [
  "#22C55E", "#3B82F6", "#F97316", "#8B5CF6",
  "#EC4899", "#EF4444", "#06B6D4", "#F59E0B",
  "#84CC16", "#6B7280",
];

const ICON_OPTIONS = [
  "🛒", "🧹", "🐾", "🏠", "📦", "💄", "💊",
  "🍎", "🧴", "🔧", "🎁", "🧸", "📚", "🎨",
  "🧊", "🥤", "🍰", "🌿",
];

interface CategoryManagerProps {
  categories: ShoppingCategoryRow[];
  onAdd: (name: string, icon: string, color: string) => Promise<boolean>;
  onUpdate: (id: string, updates: { name?: string; icon?: string; color?: string }) => Promise<boolean>;
  onDelete: (id: string) => Promise<void>;
  onReorder: (orderedIds: string[]) => Promise<void>;
  onClose: () => void;
}

export function CategoryManager({
  categories,
  onAdd,
  onUpdate,
  onDelete,
  onReorder,
  onClose,
}: CategoryManagerProps) {
  const { t } = useTranslation();
  const editButtons = useRef<Record<string, HTMLButtonElement | null>>({});
  const editInput = useRef<HTMLInputElement>(null);
  const addInput = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const edits = useAsyncDraft<{ name: string; icon: string; color: string }>();
  const newDraft = edits.drafts.new;
  const pendingRef = useRef(false);
  useEffect(() => {
    pendingRef.current = Object.values(edits.drafts).some((entry) => entry.pending);
  }, [edits.drafts]);
  const closeManager = useCallback(() => {
    if (!pendingRef.current) onClose();
  }, [onClose]);
  const focusRef = useFocusTrap<HTMLDivElement>(true, closeManager);
  const restoreFocus = (id: string) => requestAnimationFrame(() => editButtons.current[id]?.focus());
  const draft = editingId ? edits.drafts[editingId] : undefined;
  const editName = draft?.value.name ?? "";
  const editIcon = draft?.value.icon ?? "";
  const editColor = draft?.value.color ?? "";
  const changeEdit = (updates: Partial<{ name: string; icon: string; color: string }>) => {
    if (editingId && draft) edits.change(editingId, { ...draft.value, ...updates });
  };
  const changeNew = (updates: Partial<{ name: string; icon: string; color: string }>) => {
    if (newDraft) edits.change("new", { ...newDraft.value, ...updates });
  };

  const startEdit = (cat: ShoppingCategoryRow) => {
    if (editingId && editingId !== cat.id) return;
    edits.start(cat.id, { name: cat.name, icon: cat.icon, color: cat.color });
    setEditingId(cat.id);
  };

  const saveEdit = async () => {
    if (!editingId || draft?.pending || !editName.trim()) return;
    const saved = await edits.save(editingId, (value) => onUpdate(editingId, { ...value, name: value.name.trim() }));
    if (saved) {
      setEditingId(null);
      restoreFocus(editingId);
      toast.success("הקטגוריה עודכנה");
    } else {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) editInput.current?.focus();
      });
    }
  };

  const handleAdd = async () => {
    if (!newDraft?.value.name.trim() || newDraft.pending) return;
    if (await edits.save("new", (value) => onAdd(value.name.trim(), value.icon, value.color))) {
      requestAnimationFrame(() => addButton.current?.focus());
      toast.success("קטגוריה חדשה נוספה");
    } else {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) addInput.current?.focus();
      });
    }
  };

  const cancelAdd = () => {
    if (newDraft?.pending) return;
    edits.cancel("new");
    requestAnimationFrame(() => addButton.current?.focus());
  };

  const handleDelete = async (id: string, name: string) => {
    await onDelete(id);
    toast.success(`הקטגוריה "${name}" נמחקה`);
  };

  const moveUp = async (index: number) => {
    if (index === 0) return;
    const ids = categories.map((c) => c.id);
    [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
    await onReorder(ids);
  };

  const moveDown = async (index: number) => {
    if (index === categories.length - 1) return;
    const ids = categories.map((c) => c.id);
    [ids[index], ids[index + 1]] = [ids[index + 1], ids[index]];
    await onReorder(ids);
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeManager();
      }}
    >
      <motion.div
        ref={focusRef}
        role="dialog"
        aria-modal="true"
        aria-label="ניהול קטגוריות קניות"
        initial={{ y: "100%" }}
        animate={{ y: 0 }}
        exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 25, stiffness: 300 }}
        className="w-full max-w-lg bg-surface rounded-t-2xl p-4 pb-8 max-h-[80vh] overflow-y-auto"
        dir="rtl"
      >
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-bold text-base text-foreground">ניהול קטגוריות</h2>
          <button
            onClick={closeManager}
            className="p-2 rounded-lg hover:bg-surface-hover text-muted"
            aria-label="סגירה"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Category list */}
        <div className="space-y-2">
          <AnimatePresence mode="popLayout">
            {categories.map((cat, index) => (
              <motion.div
                key={cat.id}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, x: -50 }}
                className="bg-background rounded-xl border border-border p-3"
              >
                {editingId === cat.id ? (
                  /* Edit mode */
                  <div className="space-y-3">
                    <input
                      ref={editInput}
                      type="text"
                      value={editName}
                      onChange={(e) => changeEdit({ name: e.target.value })}
                      onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") void saveEdit(); if (e.key === "Escape") { e.stopPropagation(); if (!draft?.pending && editingId) { edits.cancel(editingId); setEditingId(null); restoreFocus(editingId); } } }}
                      readOnly={draft?.pending}
                      aria-label="שם הקטגוריה"
                      aria-invalid={draft?.error || undefined}
                      className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                      autoFocus
                    />
                    {/* Icon picker */}
                    <div className="flex flex-wrap gap-1.5">
                      {ICON_OPTIONS.map((icon) => (
                        <button
                          key={icon}
                          disabled={draft?.pending}
                          onClick={() => changeEdit({ icon })}
                          aria-pressed={editIcon === icon}
                          className={`w-8 h-8 rounded-lg text-lg flex items-center justify-center transition-colors ${
                            editIcon === icon ? "bg-primary/10 ring-2 ring-primary" : "bg-surface hover:bg-surface-hover"
                          }`}
                        >
                          {icon}
                        </button>
                      ))}
                    </div>
                    {/* Color picker */}
                    <div className="flex flex-wrap gap-1.5">
                      {COLOR_OPTIONS.map((color) => (
                        <button
                          key={color}
                          disabled={draft?.pending}
                          onClick={() => changeEdit({ color })}
                          className={`w-7 h-7 rounded-full transition-transform ${
                            editColor === color ? "ring-2 ring-offset-2 ring-offset-surface dark:ring-offset-surface ring-primary scale-110" : ""
                          }`}
                          style={{ backgroundColor: color }}
                          aria-pressed={editColor === color}
                          aria-label={`בחר צבע ${color}`}
                        />
                      ))}
                    </div>
                    {draft?.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{t("shopping.itemUpdateFailed")}</p>}
                    <div className="flex gap-2">
                      <button
                        disabled={draft?.pending || !editName.trim()}
                        onClick={saveEdit}
                        className="flex-1 min-h-11 rounded-xl gradient-primary text-white text-sm font-semibold disabled:opacity-50"
                      >
                        <Check className="w-4 h-4 inline ms-1" />
                        שמור
                      </button>
                      <button
                        disabled={draft?.pending}
                        onClick={() => { if (editingId) { edits.cancel(editingId); restoreFocus(editingId); } setEditingId(null); }}
                        className="min-h-11 px-4 rounded-xl border border-border text-muted text-sm disabled:opacity-50"
                      >
                        ביטול
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Display mode */
                  <div className="flex items-center gap-3">
                    <span
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-lg flex-shrink-0"
                      style={{ backgroundColor: `color-mix(in srgb, ${cat.color} 15%, var(--color-surface, #fff))` }}
                    >
                      {cat.icon}
                    </span>
                    <span className="flex-1 text-sm font-medium text-foreground">{cat.name}</span>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => moveUp(index)}
                        disabled={index === 0}
                        className="p-2 rounded-lg hover:bg-surface-hover text-muted disabled:opacity-30 min-w-[36px] min-h-[36px] flex items-center justify-center"
                        aria-label="הזז למעלה"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => moveDown(index)}
                        disabled={index === categories.length - 1}
                        className="p-2 rounded-lg hover:bg-surface-hover text-muted disabled:opacity-30 min-w-[36px] min-h-[36px] flex items-center justify-center"
                        aria-label="הזז למטה"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        ref={(node) => { editButtons.current[cat.id] = node; }}
                        disabled={Boolean(editingId && editingId !== cat.id)}
                        onClick={() => startEdit(cat)}
                        className="p-2 rounded-lg hover:bg-surface-hover text-muted min-w-[36px] min-h-[36px] flex items-center justify-center"
                        aria-label="ערוך קטגוריה"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDelete(cat.id, cat.name)}
                        className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-muted hover:text-red-500"
                        aria-label="מחק קטגוריה"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </motion.div>
            ))}
          </AnimatePresence>
        </div>

        {/* Add new category */}
        {newDraft ? (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mt-3 bg-background rounded-xl border border-border p-3 space-y-3"
          >
            <input
              ref={addInput}
              type="text"
              value={newDraft.value.name}
              readOnly={newDraft.pending}
              aria-label="שם הקטגוריה"
              aria-invalid={newDraft.error || undefined}
              onChange={(e) => changeNew({ name: e.target.value })}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") void handleAdd();
                if (e.key === "Escape") {
                  e.stopPropagation();
                  cancelAdd();
                }
              }}
              placeholder="שם הקטגוריה..."
              className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary"
              autoFocus
            />
            {/* Icon picker */}
            <div className="flex flex-wrap gap-1.5">
              {ICON_OPTIONS.map((icon) => (
                <button
                  key={icon}
                  disabled={newDraft.pending}
                  onClick={() => changeNew({ icon })}
                  aria-pressed={newDraft.value.icon === icon}
                  className={`w-8 h-8 rounded-lg text-lg flex items-center justify-center transition-colors ${
                    newDraft.value.icon === icon ? "bg-primary/10 ring-2 ring-primary" : "bg-surface hover:bg-surface-hover"
                  }`}
                >
                  {icon}
                </button>
              ))}
            </div>
            {/* Color picker */}
            <div className="flex flex-wrap gap-1.5">
              {COLOR_OPTIONS.map((color) => (
                <button
                  key={color}
                  disabled={newDraft.pending}
                  onClick={() => changeNew({ color })}
                  aria-pressed={newDraft.value.color === color}
                  className={`w-7 h-7 rounded-full transition-transform ${
                    newDraft.value.color === color ? "ring-2 ring-offset-2 ring-offset-surface dark:ring-offset-surface ring-primary scale-110" : ""
                  }`}
                  style={{ backgroundColor: color }}
                  aria-label={`בחר צבע ${color}`}
                />
              ))}
            </div>
            {newDraft.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{t("shopping.itemUpdateFailed")}</p>}
            <div className="flex gap-2">
              <button
                onClick={handleAdd}
                disabled={!newDraft.value.name.trim() || newDraft.pending}
                className="flex-1 py-2 rounded-xl gradient-primary text-white text-sm font-semibold disabled:opacity-50"
              >
                <Plus className="w-4 h-4 inline ms-1" />
                הוסף
              </button>
              <button
                disabled={newDraft.pending}
                onClick={cancelAdd}
                className="min-h-11 px-4 rounded-xl border border-border text-muted text-sm disabled:opacity-50"
              >
                ביטול
              </button>
            </div>
          </motion.div>
        ) : (
          <button
            ref={addButton}
            onClick={() => edits.start("new", { name: "", icon: "🛒", color: "#6366f1" })}
            className="mt-3 w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 border-dashed border-border text-muted text-sm font-medium hover:border-primary hover:text-primary transition-colors"
          >
            <Plus className="w-4 h-4" />
            הוסף קטגוריה חדשה
          </button>
        )}
      </motion.div>
    </motion.div>
  );
}
