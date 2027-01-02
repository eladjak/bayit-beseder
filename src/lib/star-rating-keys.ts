/**
 * Computes the next star rating (1..5) for keyboard navigation in a radiogroup.
 * ArrowUp always increases, ArrowDown always decreases; ArrowLeft/ArrowRight
 * follow reading direction (RTL: Left increases, Right decreases; LTR: vice versa).
 */
export function getNextStarRating(
  key: string,
  currentStar: number,
  isRtl: boolean
): number | null {
  const increaseKey = isRtl ? "ArrowLeft" : "ArrowRight";
  const decreaseKey = isRtl ? "ArrowRight" : "ArrowLeft";

  if (key === "ArrowUp" || key === increaseKey) {
    return Math.min(5, currentStar + 1);
  }
  if (key === "ArrowDown" || key === decreaseKey) {
    return Math.max(1, currentStar - 1);
  }
  return null;
}
