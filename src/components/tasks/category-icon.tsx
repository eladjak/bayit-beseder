"use client";

import {
  Bath,
  BedDouble,
  Home,
  Leaf,
  PawPrint,
  Shirt,
  Sofa,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";

const CATEGORY_LUCIDE_ICONS: Record<string, LucideIcon> = {
  kitchen: UtensilsCrossed,
  bathroom: Bath,
  living: Sofa,
  bedroom: BedDouble,
  laundry: Shirt,
  outdoor: Leaf,
  pets: PawPrint,
  general: Home,
};

const BOX_SIZE = {
  sm: "h-11 w-11 rounded-xl",
  md: "h-12 w-12 rounded-xl",
  lg: "h-14 w-14 rounded-2xl",
} as const;

const ICON_SIZE = {
  sm: "h-5 w-5",
  md: "h-6 w-6",
  lg: "h-7 w-7",
} as const;

interface CategoryIconProps {
  categoryKey: string;
  size?: keyof typeof BOX_SIZE;
  className?: string;
}

export function CategoryIcon({
  categoryKey,
  size = "sm",
  className = "",
}: CategoryIconProps) {
  const Icon = CATEGORY_LUCIDE_ICONS[categoryKey] ?? Home;
  return (
    <span
      data-category={categoryKey}
      aria-hidden="true"
      className={`joy-category-label inline-flex shrink-0 items-center justify-center ${BOX_SIZE[size]} ${className}`}
    >
      <Icon className={ICON_SIZE[size]} strokeWidth={2} aria-hidden="true" />
    </span>
  );
}
