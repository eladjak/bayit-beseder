'use client';
import { useCopy } from '@/hooks/useCopy';
import copy from '@/lib/i18n/fragments/today';
export function PartnerTrace({ name, task, completedAt }: { name?: string; task?: string; completedAt?: string }) {
  const { c } = useCopy(copy);
  if (!name || !task || !completedAt) return null;
  const minutes = Math.max(0, Math.floor((new Date().getTime() - new Date(completedAt).getTime()) / 60000));
  const hours = Math.floor(minutes / 60), days = Math.floor(minutes / 1440);
  const time = minutes < 1 ? c('now') : minutes === 1 ? c('minuteOne') : minutes < 60 ? c('minutes', { count: minutes }) : hours === 1 ? c('hourOne') : days < 1 ? c('hours', { count: hours }) : days === 1 ? c('dayOne') : c('days', { count: days });
  return <p className="text-sm text-bb-ink-2">{c('partner', { name, task, time })}</p>;
}
