import {
  AlertOctagon,
  BellRing,
  CalendarClock,
  Megaphone,
  Scale,
  Swords,
  Trophy,
  UserPlus,
} from 'lucide-react';
import type React from 'react';
import type { Announcement, AnnouncementCategory } from '../types';
import { getTimestampSeconds } from './constants';

export interface CategoryMeta {
  value: AnnouncementCategory;
  icon: React.ComponentType<{ className?: string }>;
  textColor: string;
  borderColor: string;
  bgTint: string;
}

export const ANNOUNCEMENT_CATEGORIES: CategoryMeta[] = [
  {
    value: 'General News',
    icon: Megaphone,
    textColor: 'text-[#22d3ee]',
    borderColor: 'border-[#22d3ee]/40',
    bgTint: 'bg-[#22d3ee]/10',
  },
  {
    value: 'Tournament Schedule',
    icon: CalendarClock,
    textColor: 'text-sky-300',
    borderColor: 'border-sky-400/40',
    bgTint: 'bg-sky-400/10',
  },
  {
    value: 'Match Updates',
    icon: Swords,
    textColor: 'text-[#22c55e]',
    borderColor: 'border-[#22c55e]/40',
    bgTint: 'bg-[#22c55e]/10',
  },
  {
    value: 'Registration Updates',
    icon: UserPlus,
    textColor: 'text-indigo-300',
    borderColor: 'border-indigo-400/40',
    bgTint: 'bg-indigo-400/10',
  },
  {
    value: 'Rule Changes',
    icon: Scale,
    textColor: 'text-[#a78bfa]',
    borderColor: 'border-[#a78bfa]/40',
    bgTint: 'bg-[#a78bfa]/10',
  },
  {
    value: 'Emergency Notices',
    icon: AlertOctagon,
    textColor: 'text-red-400',
    borderColor: 'border-red-500/50',
    bgTint: 'bg-red-500/12',
  },
  {
    value: 'Results and Standings',
    icon: Trophy,
    textColor: 'text-[#f5c542]',
    borderColor: 'border-[#f5c542]/45',
    bgTint: 'bg-[#f5c542]/10',
  },
  {
    value: 'Important Reminders',
    icon: BellRing,
    textColor: 'text-amber-300',
    borderColor: 'border-amber-400/45',
    bgTint: 'bg-amber-400/10',
  },
];

export function getCategoryMeta(category: string): CategoryMeta {
  return (
    ANNOUNCEMENT_CATEGORIES.find((c) => c.value === category) || ANNOUNCEMENT_CATEGORIES[0]
  );
}

export function isValidHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function detectAttachmentType(url: string): '' | 'image' | 'document' {
  const clean = url.trim().toLowerCase().split('?')[0];
  if (!clean) return '';
  if (/\.(png|jpe?g|webp|gif|bmp|avif)$/.test(clean)) return 'image';
  return 'document';
}

export function isAnnouncementScheduledFuture(a: Announcement): boolean {
  if (!a.scheduledAt) return false;
  const ms = Date.parse(a.scheduledAt);
  return Number.isFinite(ms) && ms > Date.now();
}

export function isAnnouncementExpired(a: Announcement): boolean {
  if (!a.expiresAt) return false;
  const ms = Date.parse(a.expiresAt);
  return Number.isFinite(ms) && ms <= Date.now();
}

export function isAnnouncementNew(a: Announcement): boolean {
  const pubSeconds = a.scheduledAt ? Math.floor(Date.parse(a.scheduledAt) / 1000) : getTimestampSeconds(a.createdAt);
  if (!pubSeconds || Number.isNaN(pubSeconds)) return false;
  const ageHours = (Date.now() / 1000 - pubSeconds) / 3600;
  return ageHours >= -1 && ageHours <= 48;
}

export function isAnnouncementImportant(a: Announcement): boolean {
  return (
    a.isPinned ||
    a.category === 'Emergency Notices' ||
    a.category === 'Important Reminders'
  );
}

export function formatScheduleLabel(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
