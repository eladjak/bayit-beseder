export function remainingTasksLabel(count: number, locale: string): string {
  if (locale === "en") return count === 1 ? "1 task remaining" : `${count} tasks remaining`;
  return count === 1 ? "נותרה משימה אחת" : `${count} משימות נותרו`;
}
