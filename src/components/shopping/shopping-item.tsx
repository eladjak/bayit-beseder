"use client";

import { memo, useState, useRef, useEffect, useCallback, useId } from "react";
import { motion } from "framer-motion";
import { Check, Trash2, Pencil, Minus, Plus, ArrowRightLeft, Package, Milk, Lightbulb, Droplets, Apple, MoreHorizontal } from "lucide-react";
import type { ShoppingItem as ShoppingItemType } from "@/hooks/useShoppingList";
import { CATEGORY_COLORS, SHOPPING_CATEGORY_ICONS } from "@/hooks/useShoppingList";
import { resolveItemIcon } from "@/lib/shopping-taxonomy";

interface ShoppingItemProps {
  item: ShoppingItemType;
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  onEdit?: (id: string, updates: { title?: string; quantity?: number; category?: string }) => void;
  onMoveCategory?: (id: string) => void;
  categoryColor?: string;
  categoryIcon?: string;
  itemEmoji?: string;
}

const ACTION_BUTTON = "flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-primary/10 hover:text-primary focus-visible:outline-2 focus-visible:outline-primary";

export const ShoppingItemCard = memo(function ShoppingItemCard({
  item, onToggle, onRemove, onEdit, onMoveCategory, categoryColor, categoryIcon, itemEmoji,
}: ShoppingItemProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [editTitle, setEditTitle] = useState(item.title);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleButton = useRef<HTMLButtonElement>(null);
  const restoreEditFocus = useRef(false);
  const actionPanelId = useId();
  const borderColor = item.checked ? "var(--color-success)" : (categoryColor ?? CATEGORY_COLORS[item.category] ?? "#6B7280");
  const icon = itemEmoji && itemEmoji !== "🛒" ? itemEmoji : resolveItemIcon(item.title, categoryIcon ?? SHOPPING_CATEGORY_ICONS[item.category]);
  const Icon = icon === "🥛" ? Milk : icon === "💡" ? Lightbulb : icon === "🧴" ? Droplets : icon === "🍅" ? Apple : Package;

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (restoreEditFocus.current) {
      restoreEditFocus.current = false;
      titleButton.current?.focus();
    }
  }, [isEditing]);

  const handleSaveEdit = useCallback(() => {
    const trimmed = editTitle.trim();
    if (trimmed && trimmed !== item.title && onEdit) onEdit(item.id, { title: trimmed });
    setIsEditing(false);
  }, [editTitle, item.id, item.title, onEdit]);

  const startEdit = () => {
    setEditTitle(item.title);
    setIsEditing(true);
  };
  const handleQuantityChange = (delta: number) => onEdit?.(item.id, { quantity: Math.max(1, (item.quantity ?? 1) + delta) });

  return (
    <motion.div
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
            <input
              ref={inputRef}
              type="text"
              aria-label={`שם הפריט: ${item.title}`}
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              onBlur={() => {
                if (!restoreEditFocus.current) handleSaveEdit();
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  restoreEditFocus.current = true;
                  handleSaveEdit();
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  restoreEditFocus.current = true;
                  setIsEditing(false);
                }
              }}
              className="w-full min-h-11 text-base font-medium bg-transparent border-b-2 border-primary outline-none text-foreground"
              dir="auto"
            />
          ) : onEdit && !item.checked ? (
            <button
              type="button"
              ref={titleButton}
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
