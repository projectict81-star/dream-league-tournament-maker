import type {
  MatchResultStatus,
  MatchStatus,
  TimestampLike,
  TournamentFormat,
  TournamentStatus,
} from '../types';

export const HERO_STADIUM_IMAGE = `${import.meta.env.BASE_URL}src/assets/images/dls_arena_hero_stadium_1797913988971.jpg`;
export const TROPHY_BANNER_IMAGE = `${import.meta.env.BASE_URL}src/assets/images/dls_arena_trophy_banner_1797913989993.jpg`;
export const MATCH_PITCH_IMAGE = `${import.meta.env.BASE_URL}src/assets/images/dls_arena_match_pitch_1797913989151.jpg`;

export const COUNTRIES: string[] = [
  'Uganda',
  'Kenya',
  'Tanzania',
  'Rwanda',
  'Burundi',
  'South Sudan',
  'Nigeria',
  'Ghana',
  'South Africa',
  'Egypt',
  'Morocco',
  'United Kingdom',
  'United States',
  'Canada',
  'India',
  'Brazil',
  'Germany',
  'France',
  'Spain',
  'International',
];

export const TOURNAMENT_FORMATS: TournamentFormat[] = [
  'Knockout',
  'League',
  'Group Stage',
  'Group Stage followed by Knockout',
];

export const TOURNAMENT_STATUSES: TournamentStatus[] = [
  'Registration Open',
  'Registration Closed',
  'Upcoming',
  'Ongoing',
  'Completed',
];

export const MATCH_STATUSES: MatchStatus[] = [
  'Upcoming',
  'In Progress',
  'Awaiting Verification',
  'Completed',
  'Disputed',
];

export const RESULT_STATUSES: MatchResultStatus[] = [
  'Awaiting Results',
  'Awaiting Opponent Confirmation',
  'Matched – Pending Verification',
  'Disputed',
  'Awaiting Player Response',
  'Under Organizer Review',
  'Verified',
  'Rejected',
];

export function generatePlayerId(country = 'Uganda'): string {
  const codeMap: Record<string, string> = {
    Uganda: 'UG',
    Kenya: 'KE',
    Tanzania: 'TZ',
    Rwanda: 'RW',
    Burundi: 'BI',
    'South Sudan': 'SS',
    Nigeria: 'NG',
    Ghana: 'GH',
    'South Africa': 'ZA',
    Egypt: 'EG',
    Morocco: 'MA',
    'United Kingdom': 'UK',
    'United States': 'US',
    Canada: 'CA',
    India: 'IN',
    Brazil: 'BR',
    Germany: 'DE',
    France: 'FR',
    Spain: 'ES',
    International: 'GL',
  };
  const code = codeMap[country] || country.slice(0, 2).toUpperCase();
  const num = Math.floor(1000 + Math.random() * 9000);
  return `DLS-${code}-${num}`;
}

export function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function generateDlsMatchCode(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let out = '';
  for (let i = 0; i < 5; i += 1) {
    out += letters[Math.floor(Math.random() * letters.length)];
  }
  return out;
}

function parseDate(val: TimestampLike): Date | null {
  if (!val) return null;
  if (typeof val === 'object' && 'toDate' in val && typeof val.toDate === 'function') {
    const d = val.toDate();
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof val === 'object' && 'seconds' in val && typeof val.seconds === 'number') {
    return new Date(val.seconds * 1000);
  }
  const d = new Date(val as string | number);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDate(val: TimestampLike): string {
  const date = parseDate(val);
  if (!date) return 'TBD';
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(val: TimestampLike): string {
  const date = parseDate(val);
  if (!date) return 'Just now';
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getTimestampSeconds(val: TimestampLike): number {
  if (!val) return 0;
  if (typeof val === 'object' && 'seconds' in val && typeof val.seconds === 'number') {
    return val.seconds;
  }
  const d = parseDate(val);
  return d ? Math.floor(d.getTime() / 1000) : 0;
}
