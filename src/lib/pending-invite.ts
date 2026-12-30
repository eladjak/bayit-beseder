export const PENDING_INVITE_KEY = "bayit-pending-invite";

export function getPendingInvitePath(): string | null {
  try {
    const code = window.localStorage.getItem(PENDING_INVITE_KEY);
    return code && /^[A-Za-z0-9_-]{1,128}$/.test(code) ? `/invite/${code}` : null;
  } catch {
    return null;
  }
}
