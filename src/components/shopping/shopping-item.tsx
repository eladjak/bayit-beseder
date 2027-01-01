"use client";

import { memo, useState, useRef, useEffect, useId } from "react";
import { motion, useIsPresent } from "framer-motion";
import { Check, Trash2, Pencil, Minus, Plus, ArrowRightLeft, Package, Milk, Lightbulb, Droplets, Apple, MoreHorizontal } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { useAsyncDraft } from "@/hooks/useAsyncDraft";
import type { ShoppingItem as ShoppingItemType } from "@/hooks/useShoppingList";
import { CATEGORY_COLORS, SHOPPING_CATEGORY_ICONS } from "@/hooks/useShoppingList";
import { resolveItemIcon } from "@/lib/shopping-taxonomy";

interface ShoppingItemProps {
  item: ShoppingItemType;
  itemDrafts?: ReturnType<typeof useAsyncDraft<string>>;
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  onEdit?: (id: string, updates: { title?: string; quantity?: number; category?: string }) => Promise<true | false | "pending">;
  onMoveCategory?: (id: string) => void;
  categoryColor?: string;
  categoryIcon?: string;
  itemEmoji?: string;
}

const ACTION_BUTTON = "flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-primary/10 hover:text-primary focus-visible:outline-2 focus-visible:outline-primary";

export const ShoppingItemCard = memo(function ShoppingItemCard({
  item, itemDrafts: providedDrafts, onToggle, onRemove, onEdit, onMoveCategory, categoryColor, categoryIcon, itemEmoji,
}: ShoppingItemProps) {
  const localDrafts = useAsyncDraft<string>();
  const itemDrafts = providedDrafts ?? localDrafts;
  const { t } = useTranslation();
  const draft = itemDrafts.drafts[item.id];
  const isEditing = Boolean(draft);
  const [actionsOpen, setActionsOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleButton = useRef<HTMLButtonElement>(null);
  const restoreEditFocus = useRef(false);
  const actionPanelId = useId();
  const errorId = useId();
  const isPresent = useIsPresent();
  const borderColor = item.checked ? "var(--color-success)" : (categoryColor ?? CATEGORY_COLORS[item.category] ?? "#6B7280");
  const icon = itemEmoji && itemEmoji !== "🛒" ? itemEmoji : resolveItemIcon(item.title, categoryIcon ?? SHOPPING_CATEGORY_ICONS[item.category]);
  const Icon = icon === "🥛" ? Milk : icon === "💡" ? Lightbulb : icon === "🧴" ? Droplets : icon === "🍅" ? Apple : Package;

  useEffect(() => {
    if (!isPresent) return;
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (restoreEditFocus.current) {
      restoreEditFocus.current = false;
      titleButton.current?.focus();
    }
  }, [isEditing, isPresent]);

  const handleSaveEdit = async () => {
    if (!draft || draft.pending || !onEdit || !draft.value.trim()) return;
    const saved = await itemDrafts.save(item.id, async (value) => {
      const title = value.trim();
      return title === item.title ? true : onEdit(item.id, { title });
    });
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      if (saved) {
        const title = document.querySelector<HTMLButtonElement>(
          `[data-shopping-title="${CSS.escape(item.id)}"]:not([inert] *)`,
        );
        title?.focus();
      } else {
        inputRef.current?.focus();
      }
    });
  };

  const cancelEdit = () => {
    if (draft?.pending) return;
    restoreEditFocus.current = true;
    itemDrafts.cancel(item.id);
  };
  const startEdit = () => itemDrafts.start(item.id, item.title);
  const handleQuantityChange = (delta: number) => onEdit?.(item.id, { quantity: Math.max(1, (item.quantity ?? 1) + delta) });

  return (
    <motion.div
      inert={!isPresent}
      layout
      initial={{ opacity: 0, y: 12, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9, height: 0, marginBottom: 0 }}
      transition={{ type: "spring", stiffness: 400, damping: 25 }}
      className={`card-elevated px-2 relative hover:shadow-md transition-shadow duration-150 ${item.checked ? "opacity-70" : ""}`}
      style={{ borderInlineStart: `3px solid ${borderColor}` }}
    >
      <div className="flex items-center gap-1 min-w-0">
        <button
          type="button"
          onClick={() => onToggle(item.id)}
          aria-label={item.checked ? `בטל סימון: ${item.title}` : `סמן כנרכש: ${item.title}`}
          aria-pressed={item.checked}
          className="w-11 h-11 flex items-center justify-center flex-shrink-0 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <span className="w-6 h-6 rounded-md border-2 flex items-center justify-center" style={{ borderColor: item.checked ? "var(--color-success)" : "var(--color-border)", backgroundColor: item.checked ? "var(--color-success)" : "transparent" }}>
            {item.checked && <Check className="w-3.5 h-3.5 text-white" strokeWidth={3} />}
          </span>
        </button>
        <span className="flex-shrink-0 text-muted" aria-hidden data-icon={icon}><Icon className="size-4" /></span>
        <div className="flex-1 min-w-0 px-1">
          {isEditing ? (
            <div>
              <input
                ref={inputRef}
                type="text"
                aria-label={`שם הפריט: ${item.title}`}
                aria-invalid={draft?.error || undefined}
                aria-describedby={draft?.error ? errorId : undefined}
                value={draft?.value ?? ""}
                readOnly={draft?.pending}
                onChange={(e) => itemDrafts.change(item.id, e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Enter") { e.preventDefault(); void handleSaveEdit(); }
                  if (e.key === "Escape") { e.preventDefault(); cancelEdit(); }
                }}
                className="w-full min-h-11 text-base font-medium bg-transparent border-b-2 border-primary outline-none text-foreground"
                dir="auto"
              />
              {draft?.error && <p id={errorId} role="alert" className="text-sm text-red-700 dark:text-red-300">{t("shopping.itemUpdateFailed")}</p>}
              <div className="flex gap-2">
                <button type="button" disabled={draft?.pending || !draft?.value.trim()} onClick={() => void handleSaveEdit()} className="min-h-11 px-3 text-primary disabled:opacity-50">{t("common.save")}</button>
                <button type="button" disabled={draft?.pending} onClick={cancelEdit} className="min-h-11 px-3 text-muted disabled:opacity-50">{t("common.cancel")}</button>
              </div>
            </div>
          ) : onEdit && !item.checked ? (
            <button
              type="button"
              ref={titleButton}
              data-shopping-title={item.id}
              onClick={startEdit}
              aria-label={`ערוך שם פריט: ${item.title}`}
              className="block min-h-11 w-full rounded-md text-start text-sm font-medium wrap-anywhere text-foreground focus-visible:outline-2 focus-visible:outline-primary"
            >
              <bdi>{item.title}</bdi>
            </button>
          ) : (
            <span className={`block text-sm font-medium wrap-anywhere ${item.checked ? "text-muted line-through" : "text-foreground"}`}>
              <bdi>{item.title}</bdi>
            </span>
          )}
        </div>
        <span className="text-xs font-semibold text-muted shrink-0 max-w-16 truncate" dir="auto">{item.quantity ?? 1}{item.unit ? ` ${item.unit}` : ""}</span>
        <button
          type="button"
          aria-label={`פעולות עבור ${item.title}`}
          aria-expanded={actionsOpen}
          aria-controls={actionsOpen ? actionPanelId : undefined}
          onClick={() => setActionsOpen((open) => !open)}
          className={ACTION_BUTTON}
        >
          <MoreHorizontal className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>
      {actionsOpen && (
        <div id={actionPanelId} className="flex flex-wrap items-center gap-1 border-t border-border py-1">
          {!item.checked && onEdit && (
            <div className="me-auto flex items-center gap-1" role="group" aria-label={`כמות: ${item.title}`}>
              <button
                type="button"
                onClick={() => handleQuantityChange(-1)}
                disabled={(item.quantity ?? 1) <= 1}
                className={`${ACTION_BUTTON} disabled:opacity-30`}
                aria-label={`הפחת כמות: ${item.title}`}
              >
                <Minus className="size-4" />
              </button>
              <span className="min-w-6 text-center text-sm font-semibold text-muted" dir="auto">{item.quantity ?? 1}</span>
              <button
                type="button"
                onClick={() => handleQuantityChange(1)}
                className={ACTION_BUTTON}
                aria-label={`הוסף כמות: ${item.title}`}
              >
                <Plus className="size-4" />
              </button>
            </div>
          )}
          {onMoveCategory && !item.checked && (
            <button type="button" onClick={() => onMoveCategory(item.id)} aria-label={`העבר לקטגוריה אחרת: ${item.title}`} className={ACTION_BUTTON}>
              <ArrowRightLeft className="size-4" />
            </button>
          )}
          {onEdit && !item.checked && !isEditing && (
            <button type="button" onClick={startEdit} aria-label={`ערוך פריט: ${item.title}`} className={ACTION_BUTTON}>
              <Pencil className="size-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => onRemove(item.id)}
            aria-label={`מחיקת פריט: ${item.title}`}
            className={`${ACTION_BUTTON} hover:bg-danger/10 hover:text-danger`}
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      )}
    </motion.div>
  );
});
