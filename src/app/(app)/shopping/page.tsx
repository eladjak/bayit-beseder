"use client";

import { Fragment, useState, useMemo, useRef } from "react";
import { useNewUi } from "@/hooks/useNewUi";
import ShoppingV2 from "@/screens/shopping/ShoppingV2";
import dynamic from "next/dynamic";
import Image from "next/image";
import { motion, AnimatePresence } from "framer-motion";
import { Plus, X, ChevronDown, ChevronUp, Trash2, Settings, Share2, ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useShoppingList } from "@/hooks/useShoppingList";
import type { ShoppingCategory, ShoppingItem } from "@/hooks/useShoppingList";
import { useShoppingCategories } from "@/hooks/useShoppingCategories";
import { ShoppingItemCard } from "@/components/shopping/shopping-item";
import { CategoryManager } from "@/components/shopping/category-manager";
import { ShoppingShareSheet } from "@/components/shopping/shopping-share-sheet";
import { PurchasedSection } from "@/components/shopping/purchased-section";
import { searchSuggestions, getEmojiForItem } from "@/lib/shopping-autocomplete";
import { buildCategoryModel, classifyItem, toStoredCategory } from "@/lib/shopping-taxonomy";
import { haptic } from "@/lib/haptics";
import { useSeasonalMode } from "@/hooks/useSeasonalMode";
import { useProfile } from "@/hooks/useProfile";
import { useTranslation } from "@/hooks/useTranslation";
import { Loader2, Printer } from "lucide-react";
import { useFirstVisit } from "@/hooks/useFirstVisit";
import { PricesEntryLink } from "@/components/prices/prices-entry-link";

const VIRTUALIZE_THRESHOLD = 10;
const ITEM_HEIGHT = 52; // px — estimated height of each ShoppingItemCard + gap
const ITEM_GAP = 6; // px — space-y-1.5 = 6px
const OVERSCAN = 3;

interface VirtualizedItemsProps {
  items: ShoppingItem[];
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  onEdit?: (id: string, updates: { title?: string; quantity?: number; category?: string }) => void;
  onMoveCategory?: (id: string) => void;
  categoryColor: string;
  categoryIcon: string;
}

function VirtualizedCategoryItems({
  items,
  onToggle,
  onRemove,
  onEdit,
  onMoveCategory,
  categoryColor,
  categoryIcon,
}: VirtualizedItemsProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  const rowVirtualizer = useVirtualizer({
    count: items.length,
    getItemKey: (index) => items[index].id,
    getScrollElement: () => containerRef.current,
    estimateSize: () => ITEM_HEIGHT + ITEM_GAP,
    overscan: OVERSCAN,
  });

  const totalHeight = rowVirtualizer.getTotalSize();

  return (
    <div
      ref={containerRef}
      // Cap visible area so the container becomes scrollable when item count is large
      style={{ maxHeight: Math.min(totalHeight, 8 * (ITEM_HEIGHT + ITEM_GAP)), overflowY: "auto" }}
      className="p-2"
      aria-label={`${items.length} פריטים`}
    >
      {/* Spacer that sets the full virtual height */}
      <div style={{ height: totalHeight, position: "relative" }}>
        {rowVirtualizer.getVirtualItems().map((virtualRow) => {
          const item = items[virtualRow.index];
          return (
            <div
              key={item.id}
              data-index={virtualRow.index}
              ref={rowVirtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                left: 0,
                transform: `translateY(${virtualRow.start}px)`,
                paddingBottom: ITEM_GAP,
              }}
            >
              <ShoppingItemCard
                item={item}
                onToggle={onToggle}
                onRemove={onRemove}
                onEdit={onEdit}
                onMoveCategory={onMoveCategory}
                categoryColor={categoryColor}
                categoryIcon={categoryIcon}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

const VoiceInputButton = dynamic(
  () => import("@/components/voice-input-button").then((m) => m.VoiceInputButton),
  { ssr: false }
);

const COPY = {
  he: { device: "הרשימה נשמרת כרגע רק בטלפון הזה ולא תגיע לשאר בני הבית.", retry: "נסו שוב", saved: (n: number) => n === 1 ? "יש פריט אחד שנשמר רק בטלפון הזה" : `יש ${n} פריטים שנשמרו רק בטלפון הזה` },
  en: { device: "This list is currently saved only on this phone and will not reach the rest of your household.", retry: "Try again", saved: (n: number) => n === 1 ? "One item is saved only on this phone" : `${n} items are saved only on this phone` },
};

export default function ShoppingPage() {
  const newUi = useNewUi();
  return newUi ? <ShoppingV2 /> : <ShoppingPageV1 />;
}

function ShoppingPageV1() {
  const { isFirstVisit: showShoppingTip, dismiss: dismissShoppingTip } = useFirstVisit("shopping");
  const { items, loading, storage, deviceItems, retrying, retry, addItem, toggleItem, removeItem, editItem, moveItemToCategory, clearChecked } =
    useShoppingList();
  const {
    categories: dynamicCategories,
    addCategory,
    updateCategory,
    deleteCategory,
    reorderCategories,
  } = useShoppingCategories();
  const seasonalMode = useSeasonalMode();
  const { profile } = useProfile();
  const { t, locale } = useTranslation();
  const [addingSeasonalShopping, setAddingSeasonalShopping] = useState(false);

  // Add-item form state
  const [showForm, setShowForm] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newCategory, setNewCategory] = useState<ShoppingCategory>("שונות");
  // Which category section triggered the add form (pre-selects category)
  const [formPresetCategory, setFormPresetCategory] = useState<string | null>(null);
  // True once the user picked a category chip themselves (otherwise we auto-classify by name)
  const [categoryTouched, setCategoryTouched] = useState(false);

  // Collapsed state per category name (persisted in localStorage)
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set<string>();
    try {
      const saved = localStorage.getItem("bayit-shopping-collapsed");
      return saved ? new Set(JSON.parse(saved) as string[]) : new Set<string>();
    } catch { return new Set<string>(); }
  });

  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [showShareSheet, setShowShareSheet] = useState(false);

  // Category model: the household's own rows + the finer built-in categories,
  // in store-walk order. Items are filed under it at render time (no data rewrite).
  const categoryModel = useMemo(() => buildCategoryModel(dynamicCategories), [dynamicCategories]);

  const categoryIconMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const name of categoryModel.orderedNames) map[name] = categoryModel.iconOf(name);
    return map;
  }, [categoryModel]);

  const categoryColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const name of categoryModel.orderedNames) map[name] = categoryModel.colorOf(name);
    return map;
  }, [categoryModel]);

  const orderedCategoryNames = categoryModel.orderedNames;

  // Separate purchased items from active items
  const purchasedItems = useMemo(
    () => items.filter((i) => i.checked).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
    [items]
  );

  const activeItems = useMemo(
    () => items.filter((i) => !i.checked),
    [items]
  );

  // Group ACTIVE items by category (purchased go to separate section).
  // An item stored under a generic category ("שונות" etc.) is filed by its name.
  const groupedItems = useMemo(() => {
    const byCategory = new Map<string, ShoppingItem[]>();
    for (const item of activeItems) {
      const name = categoryModel.resolveCategory(item.title, item.category);
      const list = byCategory.get(name);
      if (list) list.push(item);
      else byCategory.set(name, [item]);
    }

    const groups: { categoryName: string; items: ShoppingItem[] }[] = [];
    const placed = new Set<string>();
    for (const catName of orderedCategoryNames) {
      if (placed.has(catName)) continue;
      const catItems = byCategory.get(catName);
      if (!catItems) continue;
      placed.add(catName);
      groups.push({
        categoryName: catName,
        items: [...catItems].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
      });
    }
    // Anything under a category name we do not know about goes to "שונות"
    const leftovers = [...byCategory.entries()].filter(([n]) => !placed.has(n)).flatMap(([, list]) => list);
    if (leftovers.length > 0) {
      const existing = groups.find((g) => g.categoryName === "שונות");
      if (existing) existing.items.push(...leftovers);
      else groups.push({ categoryName: "שונות", items: leftovers });
    }
    return groups;
  }, [activeItems, orderedCategoryNames, categoryModel]);

  // Autocomplete suggestions
  const suggestions = useMemo(
    () => newTitle.length >= 2 ? searchSuggestions(newTitle, 6) : [],
    [newTitle]
  );

  // What we would file the typed title under (shown as a hint, overridable by tapping a chip)
  const autoGuess = useMemo(
    () => (newTitle.trim().length >= 2 ? classifyItem(newTitle) : null),
    [newTitle]
  );
  const effectiveFormCategory = categoryTouched
    ? newCategory
    : autoGuess
      ? categoryModel.displayNameFor(autoGuess.categoryId)
      : newCategory;

  // Move category modal state
  const [movingItemId, setMovingItemId] = useState<string | null>(null);

  const totalCount = items.length;
  const checkedCount = items.filter((i) => i.checked).length;

  function toggleCollapse(categoryName: string) {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(categoryName)) {
        next.delete(categoryName);
      } else {
        next.add(categoryName);
      }
      try { localStorage.setItem("bayit-shopping-collapsed", JSON.stringify([...next])); } catch {}
      return next;
    });
  }

  function openAddForm(presetCategory?: string) {
    haptic("tap");
    const cat = presetCategory ?? orderedCategoryNames[orderedCategoryNames.length - 1] ?? "שונות";
    setNewCategory(cat);
    setCategoryTouched(Boolean(presetCategory));
    setFormPresetCategory(presetCategory ?? null);
    setShowForm(true);
  }

  async function handleAdd() {
    if (!newTitle.trim()) return;
    const title = newTitle.trim();
    const category = categoryTouched ? toStoredCategory(newCategory) : categoryModel.resolveCategory(title, newCategory);
    const result = await addItem(title, category);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    haptic("success");
    toast.success(t("shopping.itemAdded"));
    setNewTitle("");
    setShowForm(false);
    setFormPresetCategory(null);
  }

  async function handleEdit(id: string, updates: { title?: string; quantity?: number; category?: string }) {
    const saved = await editItem(id, updates);
    if (saved === true) {
      toast.success(t("shopping.itemUpdated"));
    } else if (saved === false) {
      toast.error(t("shopping.itemUpdateFailed"));
    }
  }

  function handleToggle(id: string) {
    haptic("tap");
    toggleItem(id);
  }

  function handleRemove(id: string) {
    haptic("tap");
    removeItem(id);
    toast.info(t("shopping.itemRemoved"));
  }

  function handleClearChecked() {
    const count = items.filter((i) => i.checked).length;
    if (count === 0) return;
    haptic("success");
    clearChecked();
    toast.success(`${count} ${t("shopping.itemsCleared")}`);
  }

  if (loading) {
    return (
      <div className="px-4 py-6 space-y-3" dir="rtl">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="bg-surface rounded-xl p-3 h-12 shimmer" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-28" dir="rtl">
      {(storage === "device" || deviceItems.length > 0) && <div role="status" className="mx-4 mt-4 rounded-xl border border-border bg-surface p-4 text-sm">
        {storage === "device" ? <><p>{COPY[locale].device}</p><button type="button" onClick={() => void retry()} disabled={retrying} className="min-h-11 font-semibold text-primary disabled:opacity-50">{retrying ? (locale === "he" ? "מנסים להתחבר..." : "Connecting...") : COPY[locale].retry}</button></> : <><p>{COPY[locale].saved(deviceItems.length)}</p><ul className="list-disc ps-5">{deviceItems.map(item => <li key={item.id}>{item.title}</li>)}</ul></>}
      </div>}
      <div className="px-4 pt-6">
        <div className="rounded-3xl border border-border bg-surface p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">{t("shopping.titleShort")}</h1>
              <p className="mt-1 text-sm text-muted" aria-live="polite">
                {totalCount > 0 ? `${checkedCount} מתוך ${totalCount} פריטים בסל` : (storage === "device" ? (locale === "he" ? "רשימת הקניות בטלפון הזה." : "Your shopping list on this phone.") : "כל מה שחסר בבית, ברשימה משותפת אחת.")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => { dismissShoppingTip(); openAddForm(); }}
                className="hidden min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary lg:inline-flex"
              >
                <Plus className="size-4" aria-hidden="true" />
                {t("shopping.addItem")}
              </button>
              <details className="relative">
                <summary className="flex min-h-11 cursor-pointer items-center rounded-xl border border-border px-3 text-sm font-semibold">אפשרויות</summary>
                <div className="absolute end-0 z-20 mt-2 w-52 rounded-2xl border border-border bg-surface p-2 shadow-lg">
                  <button onClick={() => { haptic("tap"); setShowShareSheet(true); }} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-right text-sm hover:bg-background"><Share2 className="size-4" />{t("shopping.share.title")}</button>
                  <button onClick={() => setShowCategoryManager(true)} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-right text-sm hover:bg-background"><Settings className="size-4" />{t("shopping.manageCategories")}</button>
                  {checkedCount > 0 && <button onClick={handleClearChecked} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-right text-sm hover:bg-background"><Trash2 className="size-4" />{t("shopping.clearChecked")}</button>}
                  <div className="px-3 py-2"><PricesEntryLink /></div>
                </div>
              </details>
            </div>
          </div>
        </div>
      </div>

      <div className="px-4 space-y-3">
        {showShoppingTip && <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-2 text-sm"><p>כדי להוסיף פריט, לחצו על כפתור הפלוס.</p><button type="button" onClick={dismissShoppingTip} className="min-h-11 shrink-0 font-semibold text-primary">הבנתי</button></div>}
        {/* ---- Pesach shopping button ---- */}
        {seasonalMode.activation && !seasonalMode.activation.shoppingAdded && profile?.household_id && (
          <motion.button
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            onClick={async () => {
              if (!profile?.household_id || !profile?.id) return;
              setAddingSeasonalShopping(true);
              const result = await seasonalMode.addShoppingItems(profile.household_id, profile.id);
              setAddingSeasonalShopping(false);
              if (result.added > 0) {
                toast.success(`${result.added} ${t("shopping.pesachItemsAdded")}`);
              } else if (result.errors.length > 0) {
                toast.error(t("shopping.pesachAddError"));
              }
            }}
            disabled={addingSeasonalShopping}
            className="w-full py-3 rounded-xl text-white font-semibold text-sm shadow-lg disabled:opacity-60 transition-opacity"
            style={{ background: "linear-gradient(135deg, #7C3AED, #DB2777)" }}
          >
            {addingSeasonalShopping ? (
              <Loader2 className="w-4 h-4 animate-spin mx-auto" />
            ) : (
              t("shopping.pesachShopping")
            )}
          </motion.button>
        )}

        {/* ---- Empty state ---- */}
        {items.length === 0 && (
          <motion.div
            className="bb-joy p-8 text-center"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: "spring", stiffness: 300, damping: 25 }}
          >
            <Image
              src="/illustrations/empty-shopping.jpg"
              alt="רשימת קניות ריקה"
              width={192}
              height={192}
              sizes="192px"
              className="w-48 h-48 mx-auto object-cover rounded-2xl mb-3"
            />
            <p className="font-medium text-foreground">{storage === "device" ? (locale === "he" ? "אין פריטים שמורים בטלפון הזה" : "No items saved on this phone") : t("shopping.emptyTitle")}</p>
            <p className="text-sm text-muted mt-1">{storage === "device" ? (locale === "he" ? "אפשר להוסיף פריטים לטלפון הזה או לנסות להתחבר שוב." : "Add items on this phone or try connecting again.") : t("shopping.emptySubtitle")}</p>
            <button
              onClick={() => openAddForm()}
              className="mt-4 inline-flex items-center gap-2 px-6 py-2.5 rounded-xl gradient-primary text-white text-sm font-semibold shadow-md shadow-primary/25 active:scale-95 transition-transform"
            >
              <Plus className="w-4 h-4" />
              {t("shopping.addFirstItem")}
            </button>
          </motion.div>
        )}

        {/* ---- Grouped category sections ---- */}
        <AnimatePresence initial={false}>
          {groupedItems.map(({ categoryName, items: catItems }) => {
            const isCollapsed = collapsedCategories.has(categoryName);
            const color = categoryColorMap[categoryName] ?? "#6B7280";
            const icon = categoryIconMap[categoryName] ?? "📦";

            const checkedInCat = catItems.filter((i) => i.checked).length;
            const totalInCat = catItems.length;

            return (
              <motion.div
                key={categoryName}
                layout
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ type: "spring", stiffness: 350, damping: 28 }}
                className="card-elevated overflow-hidden"
              >
                {/* Category header */}
                <div
                  className="flex items-center gap-3 px-3 py-2.5 cursor-pointer select-none hover:bg-surface-hover transition-colors duration-150 active:bg-border/20"
                  onClick={() => toggleCollapse(categoryName)}
                  role="button"
                  aria-expanded={!isCollapsed}
                  aria-label={`${categoryName} - ${totalInCat} ${t("shopping.items")}`}
                >
                  {/* Color dot + icon */}
                  <span
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-base flex-shrink-0"
                    style={{ backgroundColor: `color-mix(in srgb, ${color} 18%, var(--color-surface, #fafaf9))` }}
                    aria-hidden
                  >
                    <ShoppingCart className="size-4" />
                  </span>

                  {/* Category name */}
                  <span className="flex-1 text-sm font-semibold text-foreground">
                    {categoryName}
                  </span>

                  {/* Item count badge */}
                  <span className="text-xs font-medium px-2 py-0.5 rounded-full" style={{ backgroundColor: `color-mix(in srgb, ${color} 18%, var(--color-surface, #fafaf9))`, color: `color-mix(in srgb, ${color} 70%, var(--color-foreground, #1a1a1a))` }}>
                    {checkedInCat > 0 ? `${checkedInCat}/${totalInCat}` : totalInCat}
                  </span>

                  {/* Add to this category button */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      openAddForm(categoryName);
                    }}
                    aria-label={`${t("shopping.addToCategory")}${categoryName}`}
                    className="p-1.5 rounded-lg text-muted hover:text-foreground hover:bg-surface-hover transition-all duration-100 active:scale-[0.85]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>

                  {/* Collapse chevron */}
                  <span className="text-muted" aria-hidden>
                    {isCollapsed ? (
                      <ChevronDown className="w-4 h-4" />
                    ) : (
                      <ChevronUp className="w-4 h-4" />
                    )}
                  </span>
                </div>

                {/* Colored divider line */}
                <div className="h-px mx-3" style={{ backgroundColor: `color-mix(in srgb, ${color} 30%, var(--color-surface, #fafaf9))` }} />

                {/* Items list */}
                <AnimatePresence initial={false}>
                  {!isCollapsed && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ type: "tween", duration: 0.18, ease: "easeInOut" }}
                      className="overflow-hidden"
                    >
                      {catItems.length >= VIRTUALIZE_THRESHOLD ? (
                        // Large category: virtualize items to keep rendering fast
                        <VirtualizedCategoryItems
                          items={catItems}
                          onToggle={handleToggle}
                          onRemove={handleRemove}
                          onEdit={handleEdit}
                          onMoveCategory={(id) => setMovingItemId(id)}
                          categoryColor={color}
                          categoryIcon={icon}
                        />
                      ) : (
                        // Small category: normal animated rendering
                        <div className="p-2 space-y-1.5">
                          <AnimatePresence mode="popLayout">
                            {catItems.map((item) => (
                              <ShoppingItemCard
                                key={item.id}
                                item={item}
                                onToggle={handleToggle}
                                onRemove={handleRemove}
                                onEdit={handleEdit}
                                onMoveCategory={(id) => setMovingItemId(id)}
                                categoryColor={color}
                                categoryIcon={icon}
                                itemEmoji={getEmojiForItem(item.title, icon)}
                              />
                            ))}
                          </AnimatePresence>
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            );
          })}
        </AnimatePresence>

        {/* Purchased items section (at bottom) */}
        {purchasedItems.length > 0 && (
          <PurchasedSection
            items={purchasedItems.map((i) => ({
              ...i,
              emoji: getEmojiForItem(i.title, categoryIconMap[categoryModel.resolveCategory(i.title, i.category)]),
              category: categoryModel.resolveCategory(i.title, i.category),
            }))}
            onUncheck={(id) => toggleItem(id)}
            onClearAll={clearChecked}
            categoryIcons={categoryIconMap}
          />
        )}

        {/* Print */}
        <div className="flex gap-2">
          <a
            href="/tasks/print"
            className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border-2 border-dashed border-border text-muted text-sm font-medium hover:border-primary hover:text-primary transition-all duration-100 active:scale-[0.98]"
          >
            <Printer className="w-4 h-4" />
          </a>
        </div>
      </div>

      {/* Move category modal */}
      <AnimatePresence>
        {movingItemId && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm"
              onClick={() => setMovingItemId(null)}
            />
            <motion.div
              initial={{ y: "100%", opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: "100%", opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="fixed bottom-0 left-0 right-0 z-50 bg-surface rounded-t-2xl px-4 pt-4 pb-10 shadow-xl max-w-lg mx-auto"
              dir="rtl"
            >
              <h3 className="font-semibold text-foreground text-sm mb-3">{t("shopping.selectCategory")}</h3>
              <div className="grid grid-cols-3 gap-2 max-h-[50vh] overflow-y-auto">
                {orderedCategoryNames.map((catName, idx) => {
                  const section = categoryModel.sectionOf(catName);
                  const showHeading = idx === 0 || categoryModel.sectionOf(orderedCategoryNames[idx - 1]) !== section;
                  return (
                    <Fragment key={catName}>
                      {showHeading && (
                        <div className="col-span-3 text-[11px] font-semibold text-muted pt-1">{section}</div>
                      )}
                      <button
                        onClick={async () => {
                          const saved = await moveItemToCategory(movingItemId, toStoredCategory(catName));
                          if (saved === true) {
                            toast.success(t("shopping.itemMoved"));
                            setMovingItemId(null);
                          } else if (saved === false) {
                            toast.error(t("shopping.itemUpdateFailed"));
                          }
                        }}
                        className="flex flex-col items-center gap-1 p-3 rounded-xl border border-border hover:border-primary hover:bg-primary/5 transition-all active:scale-95"
                      >
                        <span className="text-xl">{categoryIconMap[catName] ?? "📦"}</span>
                        <span className="text-[11px] text-foreground font-medium truncate w-full text-center">{catName}</span>
                      </button>
                    </Fragment>
                  );
                })}
              </div>
              <button
                onClick={() => setMovingItemId(null)}
                className="w-full mt-3 py-2.5 text-sm text-muted rounded-xl border border-border"
              >
                {t("setupWizard.back")}
              </button>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ---- Add item form (bottom sheet style) ---- */}
      <AnimatePresence>
        {showForm && (
          <>
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-30 bg-black/30 backdrop-blur-sm"
              onClick={() => setShowForm(false)}
            />
            {/* Sheet */}
            <motion.div
              initial={{ y: "100%", opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: "100%", opacity: 0 }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className="fixed bottom-0 left-0 right-0 z-40 bg-surface rounded-t-2xl px-4 pt-4 pb-10 shadow-xl max-w-lg mx-auto max-h-[85dvh] overflow-y-auto"
              dir="rtl"
            >
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-semibold text-foreground text-sm">
                  {formPresetCategory ? `➕ ${t("shopping.addToCategory")}${formPresetCategory}` : t("shopping.whatsMissing")}
                </h3>
                <button
                  onClick={() => setShowForm(false)}
                  aria-label={t("shopping.closeForm")}
                  className="p-1 rounded-lg text-muted hover:text-foreground"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-2 mb-3">
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleAdd();
                  }}
                  placeholder={t("shopping.whatToBuy")}
                  className="flex-1 bg-background border border-border rounded-xl px-3 py-2.5 text-sm text-foreground placeholder:text-muted focus:outline-none focus:border-primary transition-colors"
                  autoFocus
                />
                <VoiceInputButton
                  onTranscript={(text) => setNewTitle(text)}
                  ariaLabel={t("shopping.addByVoice")}
                  className="flex-shrink-0 w-8 h-8"
                />
              </div>

              {autoGuess && !categoryTouched && (
                <p className="mb-2 text-xs text-muted" aria-live="polite">
                  זוהה אוטומטית: {effectiveFormCategory} (אפשר לבחור קטגוריה אחרת למטה)
                </p>
              )}

              {/* Autocomplete suggestions */}
              {suggestions.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {suggestions.map((s) => (
                    <button
                      key={`${s.name}-${s.category}`}
                      onClick={async () => {
                        const category = categoryTouched
                          ? newCategory
                          : categoryModel.resolveCategory(s.name, newCategory);
                        const result = await addItem(s.name, category);
                        if (!result.ok) {
                          toast.error(result.error);
                          return;
                        }
                        haptic("success");
                        toast.success(t("shopping.itemAdded"));
                        setNewTitle("");
                        setShowForm(false);
                        setFormPresetCategory(null);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary/10 text-primary text-xs font-medium hover:bg-primary/20 transition-colors active:scale-95"
                    >

                      <span>{s.name}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Category selector */}
              <div className="flex flex-wrap gap-1.5 mb-3 max-h-36 overflow-y-auto">
                {orderedCategoryNames.map((cat) => {
                  const catColor = categoryColorMap[cat] ?? "#6B7280";
                  const isSelected = effectiveFormCategory === cat;
                  return (
                    <button
                      key={cat}
                      onClick={() => { setNewCategory(cat); setCategoryTouched(true); }}
                      className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        isSelected ? "text-white" : "bg-surface-hover text-muted"
                      }`}
                      style={isSelected ? { backgroundColor: catColor } : undefined}
                    >
                      <ShoppingCart aria-hidden="true" className="size-4" />
                      <span>{cat}</span>
                    </button>
                  );
                })}
              </div>

              <button
                onClick={handleAdd}
                disabled={!newTitle.trim()}
                className="w-full py-2.5 rounded-2xl gradient-primary text-white font-semibold text-sm disabled:opacity-40 transition-all duration-100 active:scale-[0.97] shadow-md shadow-primary/20"
              >
                {t("shopping.addToList")}
              </button>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Floating add button */}
      {!showForm && (
        <div className="fixed bottom-24 start-4 z-20 lg:hidden">
          <motion.button
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            whileTap={{ scale: 0.9 }}
            onClick={() => { dismissShoppingTip(); openAddForm(); }}
            aria-label={t("shopping.addItem")}
            className="w-14 h-14 rounded-2xl gradient-primary text-white shadow-xl shadow-primary/40 flex items-center justify-center border border-white/20"
          >
            <Plus className="w-7 h-7" />
          </motion.button>
        </div>
      )}

      {/* Category Manager Modal */}
      <AnimatePresence>
        {showCategoryManager && (
          <CategoryManager
            categories={dynamicCategories}
            onAdd={addCategory}
            onUpdate={updateCategory}
            onDelete={deleteCategory}
            onReorder={reorderCategories}
            onClose={() => setShowCategoryManager(false)}
          />
        )}
      </AnimatePresence>

      {/* Share Sheet */}
      <ShoppingShareSheet
        open={showShareSheet}
        onClose={() => setShowShareSheet(false)}
        items={items}
      />
    </div>
  );
}
