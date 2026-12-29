'use client';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/v2/index-a';
import { Notice, Skeleton } from '@/components/v2/index-b';
import { FirstMinute } from '@/screens/first-minute/FirstMinute';
import { Illustration } from '@/components/v2/Illustration';
import { useSupabase } from '@/components/SupabaseProvider';
import { useProfile } from '@/hooks/useProfile';
import { useHousehold } from '@/hooks/useHousehold';
import { useHouseholdMembers } from '@/hooks/useHouseholdMembers';
import { useTasks } from '@/hooks/useTasks';
import { useCompletions } from '@/hooks/useCompletions';
import { useCategories } from '@/hooks/useCategories';
import { useShoppingList } from '@/hooks/useShoppingList';
import { useTranslation } from '@/hooks/useTranslation';
import { useCopy } from '@/hooks/useCopy';
import { isRecurring } from '@/lib/task-flags';
import { getFirstName } from '@/lib/greeting';
import type { TaskRow } from '@/lib/types/database';
import copy from '@/lib/i18n/fragments/today';
import { chooseNextTask, isQuietTime } from './useTodayModel';
import { TodayMeal } from './TodayMeal';
import { TodayList } from './TodayList';
import { DayDone } from './DayDone';
import { PartnerTrace } from './PartnerTrace';

function watchConnection(onChange: () => void) {
 window.addEventListener('online', onChange); window.addEventListener('offline', onChange);
 return () => { window.removeEventListener('online', onChange); window.removeEventListener('offline', onChange); };
}

export function TodayV2() {
 const online = useSyncExternalStore(watchConnection, () => navigator.onLine, () => true);
 const { c } = useCopy(copy); const { locale } = useTranslation();
 const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
 const { profile, loading: profileLoading, error: profileError, refetch: refetchProfile } = useProfile();
 const home = useHousehold(profileLoading ? undefined : profile?.household_id);
 const { members } = useHouseholdMembers(profile?.household_id, today);
 const tasks = useTasks(); const completions = useCompletions({ limit: 500 }); const { categoryMap } = useCategories(); const shopping = useShoppingList();
 const [pending, setPending] = useState<string | null>(null); const [confirmed, setConfirmed] = useState<string | null>(null); const [failed, setFailed] = useState<string | null>(null);
 const isOpen = (task: TaskRow) => task.status !== 'skipped' && (isRecurring(task.recurring) ? !completions.isCompletedToday(task.id) : task.status !== 'completed');
 const open = tasks.tasks.filter(isOpen); const due = open.filter(t => t.due_date !== null && t.due_date <= today);
 const first = chooseNextTask(open, today); const shown = first ? [first, ...due.filter(t => t.id !== first.id).sort((a,b) => (a.due_date ?? '').localeCompare(b.due_date ?? ''))] : [];
 const completedToday = tasks.tasks.some(t => t.due_date !== null && t.due_date <= today && completions.isCompletedToday(t.id));
 const done = due.length === 0 && completedToday;
 const names = Object.fromEntries(members.map(m => [m.id, m.name]));
 const partner = members.find(m => m.id !== profile?.id); const latest = partner && completions.completions.find(x => x.user_id === partner.id && tasks.tasks.some(t => t.id === x.task_id));
 const lastTask = latest && tasks.tasks.find(t => t.id === latest.task_id);
 const complete = async (task: TaskRow) => {
  if (!profile || pending) return; setPending(task.id); setFailed(null);
  const result = await completions.markComplete({ taskId: task.id, userId: profile.id, householdId: profile.household_id ?? undefined, recurring: isRecurring(task.recurring) });
  if (!result || result.id.startsWith('offline-')) { setFailed(task.id); setPending(null); return; }
  setConfirmed(task.id);
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise(resolve => setTimeout(resolve, 180));
  await tasks.refetch(); setConfirmed(null); setPending(null);
  toast.success(c('complete'), { duration: 5000, action: { label: c('undo'), onClick: async () => { const ok = await completions.undoComplete(task.id); if (ok) await tasks.refetch(); else { setFailed(task.id); toast.error(c('undoFailed')); } } } });
 };
 const retry = () => { void refetchProfile(); void home.retry(); void tasks.refetch(); void completions.refetch(); };
 const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
 const greeting = hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'noon' : hour >= 17 && hour < 22 ? 'evening' : 'night';
 const dateText = new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'he-IL', { timeZone: 'Asia/Jerusalem', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
 const base = 'mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-6 text-bb-ink';

 // A new family has no tasks yet: open the first minute once and keep it mounted while its own steps add tasks.
 // An empty list is not proof (useTasks answers with one when its own profile read failed), so the home is asked directly.
 const supabase = useSupabase();
 const [firstRun, setFirstRun] = useState(false);
 const householdId = profile?.household_id ?? null;
 const looksEmpty = online && !profileLoading && home.status === 'ready' && !tasks.loading && !tasks.error && tasks.tasks.length === 0;
 useEffect(() => {
  if (!householdId) return;
  let active = true;
  void (async () => {
   try {
    if (localStorage.getItem('bayit-beseder-onboarding-done')) { if (localStorage.getItem('bayit-first-minute-invite') && active) setFirstRun(true); return; }
    if (!looksEmpty) return;
    const { data, error } = await supabase.from('tasks').select('id').eq('household_id', householdId).limit(1);
    if (active && !error && data?.length === 0) setFirstRun(true);
   } catch { /* storage or network blocked: the empty day still explains what to do */ }
  })();
  return () => { active = false; };
 }, [householdId, looksEmpty, supabase]);

 const retryButton = <Button variant="quiet" onClick={retry}>{c('retry')}</Button>;
 const count = shopping.items.filter(item => !item.checked).length;
 function body(): ReactNode {
  if (profileLoading || home.loading || tasks.loading || completions.loading) return <div className={base} aria-busy="true"><Skeleton variant="lines" lines={2} label={c('loading')}/><Skeleton variant="card" label={c('next')}/><Skeleton variant="card" label={c('meal')}/><Skeleton variant="card" label={c('shopping')}/></div>;
  if (!online) return <div className={base}><Notice tone="error" action={retryButton}>{c('offline')}</Notice></div>;
  if (profileError || home.status === 'error' || tasks.error || completions.loadError) return <div className={base}><Notice tone="error" action={retryButton}>{c('error')}</Notice></div>;
  if (!profile?.household_id || home.status === 'no-household') return <div className={`${base} items-center text-center`}><div className="max-w-60"><Illustration id="stateNoHousehold" sizes="240px" decorative priority/></div><h1 className="text-2xl font-bold">{c('noHome')}</h1><Button href="/settings">{c('setup')}</Button></div>;
  return <div className={base}>
  <header className="flex items-center gap-4"><div className="min-w-0 flex-1"><p className="text-bb-sm font-semibold text-bb-primary">{dateText}</p><h1 className="text-3xl font-bold">{getFirstName(profile.name) ? c(greeting, { name: getFirstName(profile.name) }) : c(greeting, { name: '' }).replace(/,\s*$/, '')}</h1><p className="mt-1 text-bb-ink-2">{home.household.name}</p></div>{!done && <div className="w-24 shrink-0 sm:w-36"><Illustration id="mascotHome" sizes="(max-width: 640px) 96px, 144px" decorative priority/></div>}</header>
  {done ? <section className="grid items-center gap-5 rounded-bb-lg bg-bb-mint-50 p-5 sm:grid-cols-2"><DayDone date={today}/>{!isQuietTime(new Date()) && <div className="motion-reduce:hidden"><Illustration id="tasksDone" sizes="(max-width: 640px) 90vw, 480px" decorative priority/></div>}</section>
   : shown.length ? <TodayList tasks={shown} today={today} names={names} rooms={categoryMap} pending={pending} confirmed={confirmed} failed={failed} onComplete={complete}/>
   : <section className="flex items-center gap-4 rounded-bb-lg bg-bb-honey-50 p-5"><div className="min-w-0 flex-1"><p className="font-semibold">{c('empty')}</p><Link href="/tasks" className="inline-flex min-h-11 items-center font-semibold text-bb-primary underline focus-visible:outline-2">{c('addTask')}</Link></div><div className="w-24 shrink-0"><Illustration id="emptyTasks" sizes="96px" decorative/></div></section>}
  <div className="grid gap-5 sm:grid-cols-2"><TodayMeal householdId={profile.household_id} today={today}/><section className="flex items-start gap-4 rounded-bb-lg bg-bb-mint-50 p-5"><div className="min-w-0 flex-1"><h2 className="text-lg font-bold">{c('shopping')}</h2><p className="mt-2 text-bb-ink-2">{shopping.loading ? c('loading') : shopping.loadError || shopping.storage !== 'server' ? c('shoppingError') : count === 1 ? c('shoppingOne') : count ? c('shoppingCount', { count }) : c('shoppingEmpty')}</p><Link href="/shopping" className="inline-flex min-h-11 items-center text-bb-primary underline focus-visible:outline-2">{c('openShopping')}</Link></div><div className="w-20 shrink-0"><Illustration id="emptyShopping" sizes="80px" decorative/></div></section></div>
  <PartnerTrace name={partner?.name} task={lastTask?.title} completedAt={latest?.completed_at}/>
  </div>;
 }
 return <>{firstRun && <FirstMinute onContinue={() => { void tasks.refetch(); void completions.refetch(); }}/>}{body()}</>;
}
