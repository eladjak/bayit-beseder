'use client';
import { Check } from '@/components/v2/index-a';
import { AvatarChip, RoomMark } from '@/components/v2/index-b';
import { CATEGORY_NAME_TO_KEY, type CategoryKey } from '@/lib/categories';
import type { TaskRow } from '@/lib/types/database';
import { useCopy } from '@/hooks/useCopy';
import { useTranslation } from '@/hooks/useTranslation';
import copy from '@/lib/i18n/fragments/today';
import { daysUntil } from './useTodayModel';

export function NextStep({ task, today, name, room, pending, checked, failed, onComplete }: { task: TaskRow; today: string; name?: string; room?: string; pending: boolean; checked: boolean; failed: boolean; onComplete: () => void }) {
  const { c } = useCopy(copy);
  const { locale } = useTranslation();
  const days = task.due_date ? daysUntil(task.due_date, today) : null;
  const late = days !== null && days < 0;
  const when = days === null ? c('noDate') : days === 0 ? c('today') : days === 1 ? c('tomorrow') : days === -1 ? c('lateOne') : days < 0 ? c('late', { count: -days }) : new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'he-IL', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${task.due_date!.slice(0, 10)}T12:00:00Z`));
  return <div className="flex items-start gap-3 border-b border-bb-line py-3 last:border-b-0"><Check checked={checked} pending={pending && !checked} failed={failed} label={task.title} onToggle={onComplete}/><div className="min-w-0 flex-1"><p className="font-bold">{task.title}</p><div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-bb-ink-2"><AvatarChip id={task.assigned_to ?? 'shared'} name={name ?? c('shared')} shared={!task.assigned_to} sharedLabel={c('shared')}/><span className={late ? 'rounded-bb-sm bg-bb-warning-50 px-2 font-semibold text-bb-warning-ink' : undefined}>{when}</span><RoomMark room={(CATEGORY_NAME_TO_KEY[room ?? ''] ?? 'general') as CategoryKey} name={room ?? c('room')}/></div>{failed && <p role="alert" className="text-bb-danger-ink">{c('failed')} <button type="button" onClick={onComplete} className="min-h-11 underline focus-visible:outline-2">{c('retry')}</button></p>}</div></div>;
}
