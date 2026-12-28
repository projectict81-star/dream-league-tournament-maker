import type { PaidPlanId, SubscriptionPlanId, TimestampLike, UserProfile } from '../types';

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
    audience: 'For new players trying DLS Arena',
    priceUgx: 0,
    durationDays: 7,
    cadenceLabel: 'First 7 days free',
    features: [
      'Join open and private tournaments',
      'Create and host your own competitions',
      '5-letter DLS Live match codes',
      'Dual-score & screenshot score verification',
    ],
  },
  {
    id: 'weekly',
    name: 'Weekly Pass',
    audience: 'For short cups and weekend ladders',
    priceUgx: 500,
    durationDays: 7,
    cadenceLabel: 'Per 7 days',
    features: [
      'Join unlimited tournaments for 7 days',
      'Host knockout, league, or group cups',
      '5-letter DLS Live match codes',
      'Full leaderboard ranking & notifications',
    ],
  },
  {
    id: 'monthly',
    name: 'Monthly Pass',
    audience: 'For active competitors and organizers',
    priceUgx: 3000,
    durationDays: 30,
    cadenceLabel: 'Per 30 days',
    recommended: true,
    features: [
      'Full tournament creation & entry for 30 days',
      'Best value for multi-week leagues',
      '5-letter DLS Live match codes',
      'Priority MTN payment review & full stats',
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

export function getSubscriptionStateLabel(profile?: UserProfile | null): string {
  if (!profile) return 'No Plan';
  if (profile.email?.toLowerCase() === 'projectict81@gmail.com') return 'Admin Access';
  if (hasActiveSubscription(profile)) {
    return getPlanName(profile.subscriptionPlan);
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

