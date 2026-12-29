/**
 * Extracts only the first word of a display name for compact greetings.
 * Returns an empty string for empty, whitespace-only, or missing names.
 */
export function getFirstName(displayName?: string | null): string {
  const trimmed = displayName?.trim();
  if (!trimmed) return "";
  return trimmed.split(/\s+/)[0] ?? "";
}

/**
 * Formats a greeting with the user's first name only.
 * Omits the comma and name cleanly when no display name is available.
 */
export function formatGreetingWithName(
  baseGreeting: string,
  displayName?: string | null,
  punctuation = "",
): string {
  const firstName = getFirstName(displayName);
  if (!firstName) return `${baseGreeting}${punctuation}`;
  return `${baseGreeting}, ${firstName}${punctuation}`;
}
