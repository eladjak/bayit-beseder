import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  getValidAccessToken,
  listEvents,
  createEvent,
  taskToCalendarEvent,
  type GoogleTokens,
} from "@/lib/google-calendar";
import { clearCalendarTokens, getCalendarTokens, saveCalendarTokens } from "@/lib/calendar-tokens";
import { ilDay } from "@/lib/il-date";
import { requireConsent } from "@/lib/privacy/consent-server";

/**
 * POST /api/calendar/sync
 *
 * Syncs the authenticated user's tasks to Google Calendar.
 * - Fetches tasks that are due this week and not yet linked to a calendar event
 * - Creates calendar events for each unlinked task
 * - Stores the resulting Google event ID back in the task row
 *
 * Only tasks from the `tasks` table with a pending/in_progress status are synced.
 */
export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  {
    const consentGuard = await requireConsent(supabase, user);
    if (consentGuard) return consentGuard;
  }

  // Load tokens from the server-only store
  const { tokens: rawTokens, calendarId: storedCalendarId } = await getCalendarTokens(user.id);
  if (!rawTokens) {
    return NextResponse.json(
      { error: "Google Calendar not connected" },
      { status: 400 }
    );
  }

  let tokens = rawTokens;

  // Validate / refresh access token
  let accessToken: string;
  let updatedTokens: GoogleTokens;
  try {
    ({ accessToken, updatedTokens } = await getValidAccessToken(tokens));
  } catch (err) {
    console.error("[calendar/sync] Token refresh failed:", err);

    // Clear invalid tokens so the UI shows disconnected state
    await clearCalendarTokens(user.id);

    return NextResponse.json(
      { error: "הרשאות Google Calendar פגו. יש להתחבר מחדש." },
      { status: 401 }
    );
  }

  tokens = updatedTokens;

  // If token was refreshed, persist updated tokens
  if (updatedTokens.access_token !== rawTokens.access_token) {
    await saveCalendarTokens(user.id, tokens);
  }

  // Use "primary" alias — works with calendar.events scope, no calendarList permission needed
  const calendarId = storedCalendarId ?? "primary";

  // Date range: today → 7 days from now (in ISO format, Israel timezone)
  const now = new Date();
  const weekFromNow = new Date(now);
  weekFromNow.setDate(weekFromNow.getDate() + 7);

  const timeMin = now.toISOString();
  const timeMax = weekFromNow.toISOString();
  const todayStr = ilDay(now);
  const weekStr = ilDay(weekFromNow);

  // Fetch existing calendar events so we can avoid duplicates.
  // We match by a [bayit:TASK_ID] tag embedded in the event description.
  let existingEvents: Array<{ id?: string; summary?: string; description?: string }> = [];
  try {
    existingEvents = await listEvents(accessToken, calendarId, timeMin, timeMax);
  } catch (err) {
    console.warn("[calendar/sync] Could not list existing events:", err);
  }

  // Build a set of task IDs already synced to calendar (from description tag)
  const syncedTaskIds = new Set<string>();
  for (const ev of existingEvents) {
    const match = ev.description?.match(/\[bayit:([^\]]+)\]/);
    if (match) {
      syncedTaskIds.add(match[1]);
    }
  }
  // Fallback: also check by exact title match for events created before the tag system
  const existingTitles = new Set(existingEvents.map((e) => e.summary ?? ""));

  // Fetch tasks that are pending/in_progress with a due_date in the next 7 days
  const { data: tasks, error: tasksError } = await supabase
    .from("tasks")
    .select("id, title, description, due_date, status")
    .eq("assigned_to", user.id)
    .in("status", ["pending", "in_progress"])
    .gte("due_date", todayStr)
    .lte("due_date", weekStr);

  if (tasksError) {
    console.error("[calendar/sync] Failed to fetch tasks:", tasksError);
    return NextResponse.json(
      { error: "Failed to fetch tasks" },
      { status: 500 }
    );
  }

  const taskList = tasks ?? [];
  let created = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const task of taskList) {
    // Skip if already synced (by task ID tag or legacy title match)
    if (syncedTaskIds.has(task.id) || existingTitles.has(task.title)) {
      skipped++;
      continue;
    }

    try {
      const eventBody = taskToCalendarEvent({
        id: task.id,
        title: task.title,
        description: task.description ?? undefined,
        due_date: task.due_date ?? undefined,
      });

      // Embed task ID in description for reliable dedup on future syncs
      const descParts = [eventBody.description, `[bayit:${task.id}]`].filter(Boolean);
      eventBody.description = descParts.join("\n");

      await createEvent(accessToken, calendarId, eventBody);

      syncedTaskIds.add(task.id);
      existingTitles.add(task.title);
      created++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`"${task.title}": ${message}`);
    }
  }

  const lastSync = new Date().toISOString();

  return NextResponse.json({
    success: true,
    created,
    skipped,
    errors,
    lastSync,
    totalTasks: taskList.length,
  });
}

/**
 * GET /api/calendar/sync
 *
 * Returns the current connection status and last sync metadata.
 * Also validates that the stored tokens are still usable.
 */
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  {
    const consentGuard = await requireConsent(supabase, user);
    if (consentGuard) return consentGuard;
  }

  const { tokens, calendarId } = await getCalendarTokens(user.id);
  if (!tokens) {
    return NextResponse.json({ connected: false, calendarId: null });
  }

  // Validate that the tokens can still be refreshed
  try {
    await getValidAccessToken(tokens);
  } catch {
    // Tokens are dead -- clear them and report disconnected
    await clearCalendarTokens(user.id);

    return NextResponse.json({ connected: false, calendarId: null });
  }

  return NextResponse.json({ connected: true, calendarId });
}
