import type {
  OrganizerTrialRecord,
  PaidPlanId,
  SubscriptionPlanId,
  TimestampLike,
  UserProfile,
} from '../types';

export const MTN_PAYMENT_CHANNEL_ID = 'MTN_MOMO_OFFICIAL';

export interface SubscriptionPlanDef {
  id: Exclude<SubscriptionPlanId, 'none'>;
  name: string;
  audience: string;
  priceUgx: number;
  durationDays: number;
  cadenceLabel: string;
  features: string[];
  recommended?: boolean;
}

export const SUBSCRIPTION_PLANS: SubscriptionPlanDef[] = [
  {
    id: 'trial',
    name: 'Starter Free Week',
    audience: 'For approved tournament organizers hosting their first cups',
    priceUgx: 0,
    durationDays: 7,
    cadenceLabel: 'First 7 days free',
    features: [
      'Create and host knockout, league, or group cups',
      'Review and approve player join requests',
      'Verify match scores & publish announcements',
      'Players join tournaments free — no pass required',
    ],
  },
  {
    id: 'weekly',
    name: 'Weekly Organizer Pass',
    audience: 'For short cups and weekend championships',
    priceUgx: 500,
    durationDays: 7,
    cadenceLabel: 'Per 7 days',
    features: [
      'Host unlimited tournaments for 7 days',
      'Manage participants, brackets, and standings',
      '5-letter DLS Live match codes & verification',
      'Instant join request & dispute notifications',
    ],
  },
  {
    id: 'monthly',
    name: 'Monthly Organizer Pass',
    audience: 'For active tournament organizers and leagues',
    priceUgx: 3000,
    durationDays: 30,
    cadenceLabel: 'Per 30 days',
    recommended: true,
    features: [
      'Full tournament creation & management for 30 days',
      'Best value for multi-week championships',
      'Priority MTN payment review & prize escrow tools',
      'Players join your tournaments completely free',
    ],
  },
];

export const PAID_PLANS: Record<PaidPlanId, { amountUgx: number; durationDays: number; name: string }> = {
  weekly: { amountUgx: 500, durationDays: 7, name: 'Weekly Pass' },
  monthly: { amountUgx: 3000, durationDays: 30, name: 'Monthly Pass' },
};

export function formatUgx(amount: number): string {
  if (amount <= 0) return 'Free';
  return `UGX ${amount.toLocaleString('en-UG')}`;
}

export function getPlanName(plan?: SubscriptionPlanId): string {
  if (plan === 'trial') return 'Starter Free Week';
  if (plan === 'weekly') return 'Weekly Pass';
  if (plan === 'monthly') return 'Monthly Pass';
  return 'No Active Plan';
}

export function parseSubscriptionDate(val: TimestampLike): Date | null {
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

export function getSubscriptionExpiryDate(profile?: UserProfile | null): Date | null {
  if (!profile) return null;
  return parseSubscriptionDate(profile.subscriptionExpiresAt);
}

export function hasActiveSubscription(profile?: UserProfile | null): boolean {
  if (!profile) return false;
  if (profile.email?.toLowerCase() === 'projectict81@gmail.com') return true;
  if (profile.subscriptionStatus !== 'active') return false;
  const expiresAt = getSubscriptionExpiryDate(profile);
  if (!expiresAt) return false;
  return expiresAt.getTime() > Date.now();
}

export function getDaysRemaining(profile?: UserProfile | null): number {
  const expiresAt = getSubscriptionExpiryDate(profile);
  if (!expiresAt) return 0;
  const diffMs = expiresAt.getTime() - Date.now();
  if (diffMs <= 0) return 0;
  return Math.ceil(diffMs / (24 * 60 * 60 * 1000));
}

export interface TrialCountdown {
  expired: boolean;
  days: number;
  hours: number;
  minutes: number;
  totalMs: number;
  label: string;
}

export function getTrialCountdown(
  expiresAt: Date | TimestampLike | null | undefined,
  nowMs: number = Date.now()
): TrialCountdown {
  const date =
    expiresAt instanceof Date
      ? expiresAt
      : parseSubscriptionDate(expiresAt as TimestampLike);
  if (!date || Number.isNaN(date.getTime())) {
    return { expired: true, days: 0, hours: 0, minutes: 0, totalMs: 0, label: 'Inactive' };
  }
  const totalMs = Math.max(0, date.getTime() - nowMs);
  if (totalMs <= 0) {
    return { expired: true, days: 0, hours: 0, minutes: 0, totalMs: 0, label: 'Expired' };
  }
  const totalMinutes = Math.floor(totalMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  const label =
    days > 0
      ? `${days}d ${hours}h remaining`
      : hours > 0
        ? `${hours}h ${minutes}m remaining`
        : `${Math.max(1, minutes)}m remaining`;
  return { expired: false, days, hours, minutes, totalMs, label };
}

export function hasActiveOrganizerTrial(
  trial?: OrganizerTrialRecord | null,
  nowMs: number = Date.now()
): boolean {
  if (!trial || trial.status !== 'active') return false;
  const expiresAt = parseSubscriptionDate(trial.expiresAt);
  if (!expiresAt) return false;
  return expiresAt.getTime() > nowMs;
}

export function hasActiveOrganizerAccess(
  profile?: UserProfile | null,
  organizerTrial?: OrganizerTrialRecord | null,
  serverTrial?: { status?: string; expiresAt?: string | null } | null,
  nowMs: number = Date.now()
): boolean {
  if (profile?.email?.toLowerCase() === 'projectict81@gmail.com') return true;
  if (hasActiveSubscription(profile)) return true;
  if (hasActiveOrganizerTrial(organizerTrial, nowMs)) return true;
  if (serverTrial?.status === 'active' && serverTrial.expiresAt) {
    const exp = Date.parse(serverTrial.expiresAt);
    if (!Number.isNaN(exp) && exp > nowMs) return true;
  }
  return false;
}

export function getOrganizerAccessExpiry(
  profile?: UserProfile | null,
  organizerTrial?: OrganizerTrialRecord | null,
  serverTrial?: { status?: string; expiresAt?: string | null } | null
): Date | null {
  const candidates: Date[] = [];
  const pExp = getSubscriptionExpiryDate(profile);
  if (pExp && profile?.subscriptionStatus === 'active') candidates.push(pExp);
  const tExp = parseSubscriptionDate(organizerTrial?.expiresAt);
  if (tExp) candidates.push(tExp);
  if (serverTrial?.expiresAt) {
    const sExp = new Date(serverTrial.expiresAt);
    if (!Number.isNaN(sExp.getTime())) candidates.push(sExp);
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.getTime() - a.getTime());
  return candidates[0];
}

export function getSubscriptionStateLabel(
  profile?: UserProfile | null,
  organizerTrial?: OrganizerTrialRecord | null,
  serverTrial?: { status?: string; expiresAt?: string | null } | null
): string {
  if (!profile) return 'No Plan';
  if (profile.email?.toLowerCase() === 'projectict81@gmail.com') return 'Admin Access';
  if (hasActiveSubscription(profile)) {
    return getPlanName(profile.subscriptionPlan);
  }
  if (hasActiveOrganizerTrial(organizerTrial)) {
    return 'Starter Free Week (Active)';
  }
  if (
    serverTrial?.status === 'active' &&
    serverTrial.expiresAt &&
    Date.parse(serverTrial.expiresAt) > Date.now()
  ) {
    return 'Starter Free Week (Active)';
  }
  if (organizerTrial || profile.freeTrialUsed || serverTrial?.status === 'expired') {
    return 'Free Week Used / Expired';
  }
  if (profile.subscriptionPlan && profile.subscriptionPlan !== 'none') {
    return 'Expired';
  }
  return 'No Active Plan';
}

export function normalizePhone(raw: string): string {
  return raw.replace(/[\s()-]+/g, '').trim();
}

export function isValidMtnPhone(phone: string): boolean {
  // Accepts local Ugandan numbers (07XXXXXXXX) or international (+2567XXXXXXXX / 2567XXXXXXXX)
  return /^(?:\+?256|0)7\d{8}$/.test(phone);
}

export function normalizeTransactionId(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase().trim();
}

export function isValidTransactionId(txId: string): boolean {
  return /^[A-Z0-9_-]{4,40}$/.test(txId);
}

// -------------------- TOURNAMENT PRIZE ESCROW --------------------
export const MIN_PRIZE_POOL_UGX = 5000;
export const MAX_PRIZE_POOL_UGX = 5000000;

export const MIN_DONATION_UGX = 500;
export const MAX_DONATION_UGX = 5000000;
export const DONATION_PRESETS = [1000, 2000, 5000, 10000, 20000];

export function formatUgxExact(amount: number): string {
  const safe = Math.max(0, Math.round(Number(amount) || 0));
  return `UGX ${safe.toLocaleString('en-UG')}`;
}

export interface PrizeTier {
  rank: 1 | 2 | 3;
  label: string;
  percent: number;
  amountUgx: number;
}

export function calculatePrizeBreakdown(
  poolUgx: number,
  split: 'winner_only' | 'top_three' = 'winner_only'
): PrizeTier[] {
  const total = Math.max(0, Math.round(Number(poolUgx) || 0));
  if (total <= 0) return [];
  if (split === 'top_three') {
    const second = Math.floor(total * 0.25);
    const third = Math.floor(total * 0.15);
    const first = total - second - third; // Remainder stays with champion so total sums to 100%
    return [
      { rank: 1, label: '1st Place (Champion)', percent: 60, amountUgx: first },
      { rank: 2, label: '2nd Place (Runner-Up)', percent: 25, amountUgx: second },
      { rank: 3, label: '3rd Place', percent: 15, amountUgx: third },
    ];
  }
  return [{ rank: 1, label: '1st Place (Champion)', percent: 100, amountUgx: total }];
}

export function isPrizeLockedStatus(status?: string): boolean {
  return status === 'funded_locked' || status === 'payout_pending' || status === 'paid_out';
}

export function getPrizeStatusLabel(status?: string): string {
  switch (status) {
    case 'awaiting_deposit':
      return 'Awaiting Organizer Deposit';
    case 'pending_verification':
      return 'Deposit Under Admin Review';
    case 'funded_locked':
      return 'Prize Funded & Locked';
    case 'payout_pending':
      return 'Payout in Progress';
    case 'paid_out':
      return 'Prize Paid Out';
    default:
      return 'No Cash Prize';
  }
}

export function maskPhone(phone?: string): string {
  const clean = normalizePhone(phone || '');
  if (clean.length < 6) return '••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-2)}`;
}

