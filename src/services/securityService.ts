import { auth } from '../firebase';
import { buildReplayHeaders, collectDeviceSignals } from '../utils/security';

export interface ServerTrialStatus {
  status:
    | 'admin'
    | 'active'
    | 'expired'
    | 'eligible'
    | 'used_on_device'
    | 'verification_required'
    | 'pending_review';
  eligible: boolean;
  trialActivatedAt?: string | null;
  expiresAt: string | null;
  trialTicket: string | null;
  deviceId: string | null;
  reason: string;
}

export interface AdminSecuritySummary {
  metrics: {
    registeredDevices: number;
    activeTrials: number;
    usedDevices: number;
    blockedDuplicateTrials: number;
    blockedDuplicateTx: number;
    loginLockouts: number;
    pendingReviews: number;
    webhookConfigured: boolean;
    deviceSecretConfigured: boolean;
  };
  suspiciousDevices: {
    deviceId: string;
    associatedAccounts: number;
    suspiciousAttempts: number;
    riskScore: number;
    trialStatus: string;
    lastSeenAt: string;
  }[];
  pendingReviews: {
    reviewId: string;
    userId: string;
    emailMasked: string;
    deviceId: string;
    reason: string;
    status: string;
    createdAt: string;
  }[];
  recentEvents: {
    eventId: string;
    type: string;
    severity: 'info' | 'warning' | 'high';
    actorUid?: string;
    deviceId?: string;
    detail: string;
    createdAt: string;
  }[];
}

async function getAuthHeaders(includeReplay = false): Promise<HeadersInit> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Please sign in to continue.');
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    ...(includeReplay ? buildReplayHeaders() : {}),
  };
}

export async function registerDeviceAttestation(): Promise<{
  verified: boolean;
  deviceId?: string;
  eligibilityStatus?: string;
}> {
  try {
    const signals = await collectDeviceSignals();
    if (!signals) return { verified: false };
    const resp = await fetch('/api/device/register', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signals }),
    });
    if (!resp.ok) return { verified: false };
    return (await resp.json()) as {
      verified: boolean;
      deviceId?: string;
      eligibilityStatus?: string;
    };
  } catch {
    return { verified: false };
  }
}

export async function fetchServerTrialStatus(): Promise<ServerTrialStatus | null> {
  try {
    const token = await auth.currentUser?.getIdToken();
    if (!token) return null;
    const signals = await collectDeviceSignals();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };
    if (signals) {
      headers['X-Device-Signal'] = JSON.stringify(signals);
    }
    const resp = await fetch('/api/trial/status', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers,
    });
    if (!resp.ok) return null;
    return (await resp.json()) as ServerTrialStatus;
  } catch {
    return null;
  }
}

export async function claimServerFreeTrial(): Promise<{
  ok: boolean;
  trialActivatedAt?: string;
  expiresAt?: string;
  trialTicket?: string;
  deviceId?: string;
  code?: string;
  error?: string;
}> {
  const signals = await collectDeviceSignals();
  const headers = await getAuthHeaders(true);
  const resp = await fetch('/api/trial/claim', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ signals }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    trialActivatedAt?: string;
    expiresAt?: string;
    trialTicket?: string;
    deviceId?: string;
    code?: string;
    error?: string;
  };
  if (!resp.ok || !data.ok) {
    return {
      ok: false,
      code: data.code,
      error: data.error || 'Could not activate free trial on this device.',
    };
  }
  return {
    ok: true,
    trialActivatedAt: data.trialActivatedAt,
    expiresAt: data.expiresAt,
    trialTicket: data.trialTicket,
    deviceId: data.deviceId,
  };
}

export async function requestTrialVerificationReview(reason: string): Promise<{
  ok: boolean;
  reviewId?: string;
  error?: string;
}> {
  const headers = await getAuthHeaders(true);
  const resp = await fetch('/api/trial/request-review', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ reason: reason.trim().slice(0, 400) }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    reviewId?: string;
    error?: string;
  };
  if (!resp.ok || !data.ok) {
    return { ok: false, error: data.error || 'Could not submit verification request.' };
  }
  return { ok: true, reviewId: data.reviewId };
}

export async function reservePaymentReference({
  transactionId,
  kind,
  amountUgx,
  idempotencyKey,
}: {
  transactionId: string;
  kind: 'subscription' | 'prize_deposit' | 'donation';
  amountUgx: number;
  idempotencyKey: string;
}): Promise<void> {
  const headers = await getAuthHeaders(true);
  const resp = await fetch('/api/payments/reserve-reference', {
    method: 'POST',
    credentials: 'include',
    headers: {
      ...headers,
      'X-Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({
      transactionId,
      kind,
      amountUgx,
      idempotencyKey,
    }),
  });
  if (!resp.ok) {
    const data = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'This payment reference could not be verified.');
  }
}

export async function releaseRejectedTxReference(transactionId: string): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    await fetch('/api/admin/payments/release-reference', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ transactionId }),
    });
  } catch {
    // Non-blocking cleanup
  }
}

export async function checkLoginAttempt(email: string): Promise<{ allowed: boolean; error?: string }> {
  try {
    const resp = await fetch('/api/auth/check-attempt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    if (resp.status === 429) {
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      return {
        allowed: false,
        error: data.error || 'Too many failed sign-in attempts. Please wait and try again.',
      };
    }
    return { allowed: true };
  } catch {
    return { allowed: true };
  }
}

export async function recordLoginFailure(email: string): Promise<{ locked: boolean; retryAfterSeconds?: number }> {
  try {
    const resp = await fetch('/api/auth/record-failure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    return (await resp.json().catch(() => ({ locked: false }))) as {
      locked: boolean;
      retryAfterSeconds?: number;
    };
  } catch {
    return { locked: false };
  }
}

export async function recordLoginSuccess(email: string): Promise<void> {
  await fetch('/api/auth/record-success', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  }).catch(() => {});
}

export async function notifyServerLogout(): Promise<void> {
  try {
    const token = await auth.currentUser?.getIdToken();
    if (!token) return;
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Non-blocking
  }
}

export async function fetchAdminSecuritySummary(): Promise<AdminSecuritySummary> {
  const headers = await getAuthHeaders();
  const resp = await fetch('/api/admin/security-summary', {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    headers,
  });
  if (!resp.ok) {
    const data = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Could not load security summary.');
  }
  return (await resp.json()) as AdminSecuritySummary;
}

export async function submitAdminTrialDecision({
  reviewId,
  decision,
  adminNote,
}: {
  reviewId: string;
  decision: 'approved' | 'rejected';
  adminNote: string;
}): Promise<void> {
  const headers = await getAuthHeaders(true);
  const resp = await fetch('/api/admin/trial-decision', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ reviewId, decision, adminNote }),
  });
  if (!resp.ok) {
    const data = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Could not save trial decision.');
  }
}
