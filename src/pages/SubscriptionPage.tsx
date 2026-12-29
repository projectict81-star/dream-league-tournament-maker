import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { Check, CheckCircle2, Clock, Lock, Send, Smartphone, XCircle } from 'lucide-react';
import { db, formatFirebaseError } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { PaidPlanId, SubscriptionPayment } from '../types';
import {
  activateFreeTrial,
  requestMtnPaymentInstructions,
  submitSubscriptionPayment,
} from '../services/dbService';
import { requestTrialVerificationReview } from '../services/securityService';
import { formatDateTime, getTimestampSeconds } from '../utils/constants';
import {
  formatUgx,
  getOrganizerAccessExpiry,
  getPlanName,
  getSubscriptionStateLabel,
  getTrialCountdown,
  hasActiveOrganizerTrial,
  PAID_PLANS,
  parseSubscriptionDate,
  SUBSCRIPTION_PLANS,
} from '../utils/subscription';
import { Modal, Spinner } from '../components/UI';

export default function SubscriptionPage() {
  const {
    currentUser,
    userProfile,
    isAdmin,
    organizerTrial,
    hasActiveOrganizerAccess,
    serverTrialStatus,
    refreshTrialStatus,
    sendVerificationEmail,
  } = useAuth();
  const { addToast } = useToast();

  const [selectedPlan, setSelectedPlan] = useState<PaidPlanId>('monthly');
  const [senderPhone, setSenderPhone] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [note, setNote] = useState('');
  const [busyTrial, setBusyTrial] = useState(false);
  const [trialFeedback, setTrialFeedback] = useState<{
    kind: 'success' | 'error';
    title: string;
    message: string;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [requestingDetails, setRequestingDetails] = useState(false);
  const [detailsRequested, setDetailsRequested] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewReason, setReviewReason] = useState('');
  const [sendingReview, setSendingReview] = useState(false);
  const [resendingVerify, setResendingVerify] = useState(false);

  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [loadingPayments, setLoadingPayments] = useState(true);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    setLoadingPayments(true);
    setPaymentsError(null);
    const q = query(
      collection(db, 'subscriptionPayments'),
      where('userId', '==', currentUser.uid),
      limit(25)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionPayment, 'id'>) }))
          .sort((a, b) => getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt));
        setPayments(list);
        setPaymentsError(null);
        setLoadingPayments(false);
      },
      (err) => {
        const code = (err as { code?: string })?.code || '';
        const isPerm =
          code === 'permission-denied' ||
          err.message.toLowerCase().includes('missing or insufficient permissions');
        if (isPerm) {
          console.warn(
            'subscriptionPayments listener blocked by Firestore rules. Republish firestore.rules if needed.'
          );
          setPaymentsError(
            'Payment history is temporarily unavailable until the latest Firestore security rules are deployed.'
          );
        } else {
          console.warn('Payments listener warning:', err.message);
          setPaymentsError(formatFirebaseError(err, 'Could not load payment history.'));
        }
        setLoadingPayments(false);
      }
    );
    return () => unsub();
  }, [currentUser, retryKey]);

  const firestoreTrialActive = hasActiveOrganizerTrial(organizerTrial, nowMs);
  const serverTrialActive =
    serverTrialStatus?.status === 'active' &&
    Boolean(serverTrialStatus.expiresAt && Date.parse(serverTrialStatus.expiresAt) > nowMs);
  const isActive = hasActiveOrganizerAccess || firestoreTrialActive || serverTrialActive;
  const activatedDate =
    parseSubscriptionDate(organizerTrial?.activatedAt) ||
    (serverTrialStatus?.trialActivatedAt ? new Date(serverTrialStatus.trialActivatedAt) : null);
  const expiryDate = getOrganizerAccessExpiry(userProfile, organizerTrial, serverTrialStatus);
  const countdown = getTrialCountdown(expiryDate, nowMs);
  const trialUsed =
    !isActive &&
    (Boolean(organizerTrial) ||
      Boolean(userProfile?.freeTrialUsed) ||
      serverTrialStatus?.status === 'expired' ||
      serverTrialStatus?.status === 'used_on_device');
  const trialPendingReview = serverTrialStatus?.status === 'pending_review';
  const trialNeedsVerification =
    !isActive && !trialUsed && serverTrialStatus?.status === 'verification_required';
  const hasPendingPayment = payments.some((p) => p.status === 'pending');
  const emailUnverified = Boolean(
    currentUser &&
      !currentUser.emailVerified &&
      currentUser.providerData.some((p) => p.providerId === 'password') &&
      !currentUser.providerData.some((p) => p.providerId === 'phone')
  );

  useEffect(() => {
    if (currentUser) {
      void refreshTrialStatus();
    }
  }, [currentUser, refreshTrialStatus]);

  async function handleRequestDetails() {
    if (!userProfile) return;
    setRequestingDetails(true);
    try {
      await requestMtnPaymentInstructions({ userProfile, plan: selectedPlan });
      setDetailsRequested(true);
      addToast('Request sent. An admin will share the official MTN payment details privately.', 'success');
    } catch (err) {
      addToast(formatFirebaseError(err, 'Could not send request right now.'), 'error');
    } finally {
      setRequestingDetails(false);
    }
  }

  async function handleStartTrial() {
    if (!userProfile) return;
    setBusyTrial(true);
    setTrialFeedback(null);
    try {
      const result = await activateFreeTrial(userProfile);
      await refreshTrialStatus();
      setNowMs(Date.now());
      const expiryText = result.expiresAt.toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
      setTrialFeedback({
        kind: 'success',
        title: 'Free week activated successfully',
        message: `Your 7-day Organizer Starter Free Week is active until ${expiryText}. You can create tournaments immediately — no refresh needed.`,
      });
      addToast('Free week activated successfully!', 'success');
    } catch (err) {
      await refreshTrialStatus();
      const msg = formatFirebaseError(err, 'Could not activate free week.');
      setTrialFeedback({
        kind: 'error',
        title: 'Free week activation could not be completed',
        message: msg,
      });
      addToast(msg, 'error');
      if (msg.toLowerCase().includes('verify this device')) {
        setReviewOpen(true);
      }
    } finally {
      setBusyTrial(false);
    }
  }

  async function handleResendVerify() {
    setResendingVerify(true);
    try {
      await sendVerificationEmail();
      addToast('Verification email sent. Check your inbox and spam folder.', 'success');
    } catch (err) {
      addToast(formatFirebaseError(err, 'Could not send verification email right now.'), 'error');
    } finally {
      setResendingVerify(false);
    }
  }

  async function handleSubmitReview(e: React.FormEvent) {
    e.preventDefault();
    setSendingReview(true);
    try {
      const res = await requestTrialVerificationReview(reviewReason);
      if (!res.ok) {
        addToast(res.error || 'Could not submit request.', 'error');
        return;
      }
      addToast('Manual verification request submitted to the Super Admin.', 'success');
      setReviewOpen(false);
      setReviewReason('');
      await refreshTrialStatus();
    } catch (err) {
      addToast(formatFirebaseError(err, 'Could not submit request.'), 'error');
    } finally {
      setSendingReview(false);
    }
  }

  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!userProfile) return;
    setSubmitting(true);
    try {
      await submitSubscriptionPayment({
        userProfile,
        plan: selectedPlan,
        senderPhone,
        transactionId,
        note,
      });
      setTransactionId('');
      setNote('');
      addToast('Payment submitted. An admin will verify and activate your plan.', 'success');
    } catch (err) {
      addToast(formatFirebaseError(err, 'Failed to submit payment.'), 'error');
    } finally {
      setSubmitting(false);
    }
  }

  function scrollToCheckout(plan: PaidPlanId) {
    setSelectedPlan(plan);
    const el = document.getElementById('mtn-checkout');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const activePaidPlan = PAID_PLANS[selectedPlan];

  return (
    <div className="space-y-10">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/[0.14] pb-6">
        <div>
          <p className="text-xs font-semibold text-[#22d3ee] mb-1">DLS Arena Hosting Plans</p>
          <h1 className="font-display text-4xl font-bold text-white leading-tight">
            Organizer Plans &amp; MTN Payments
          </h1>
          <p className="text-sm text-slate-400 mt-1.5 max-w-2xl">
            Plans and the 7-day Starter Free Week are strictly for tournament organizers hosting competitions.{' '}
            <span className="text-slate-200 font-semibold">
              Players join tournaments completely free — no free week or pass required.
            </span>
          </p>
        </div>
        <div className="flex flex-wrap gap-3 shrink-0">
          {isActive && (
            <Link
              to="/create-tournament"
              className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg btn-glass-primary text-sm font-bold transition-colors whitespace-nowrap"
            >
              Create Tournament
            </Link>
          )}
          <Link
            to="/tournaments"
            className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg border border-white/[0.16] bg-white/[0.06] text-sm font-semibold text-white hover:border-[#22d3ee]/60 transition-colors whitespace-nowrap"
          >
            Browse Tournaments
          </Link>
        </div>
      </div>

      {/* Persistent Inline Free-Week Activation Feedback */}
      {trialFeedback && (
        <div
          className={`rounded-xl border px-5 py-4 flex items-start justify-between gap-4 ${
            trialFeedback.kind === 'success'
              ? 'border-[#22C55E]/50 bg-[#22C55E]/10 text-[#bbf7d0]'
              : 'border-red-400/50 bg-red-500/10 text-red-100'
          }`}
        >
          <div className="flex items-start gap-3">
            {trialFeedback.kind === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-[#22C55E] shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-5 h-5 text-red-300 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <p className="text-sm font-bold">{trialFeedback.title}</p>
              <p className="text-xs leading-relaxed opacity-90">{trialFeedback.message}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTrialFeedback(null)}
            className="text-xs underline opacity-80 hover:opacity-100 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Email Verification Gate Banner */}
      {emailUnverified && (
        <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 backdrop-blur-[12px] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-amber-100 leading-relaxed">
            Verify your email address to activate your one-time 7-day Organizer Free Week and protected MTN payments.
          </p>
          <button
            type="button"
            disabled={resendingVerify}
            onClick={() => void handleResendVerify()}
            className="px-3.5 py-2 rounded-lg border border-amber-300/50 text-xs font-semibold text-amber-100 hover:bg-amber-400/15 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {resendingVerify ? 'Sending...' : 'Resend Verification'}
          </button>
        </div>
      )}

      {/* Current Subscription Status Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-4 gap-px bg-[#2c3a6e] rounded-xl overflow-hidden border border-white/[0.14]">
        <div className="bg-white/[0.06] backdrop-blur-[15px] px-5 py-5">
          <p className="text-xs text-slate-400 mb-1">Organizer Plan</p>
          <p className="font-display text-xl font-bold text-white">
            {getSubscriptionStateLabel(userProfile, organizerTrial, serverTrialStatus)}
          </p>
        </div>
        <div className="bg-white/[0.06] backdrop-blur-[15px] px-5 py-5">
          <p className="text-xs text-slate-400 mb-1">Status</p>
          <p
            className={`font-display text-xl font-bold ${
              isActive ? 'text-[#22C55E]' : trialUsed ? 'text-red-300' : 'text-[#F5B82E]'
            }`}
          >
            {isAdmin
              ? 'Unlimited'
              : isActive
              ? 'Active'
              : hasPendingPayment
              ? 'Pending Review'
              : trialUsed
              ? 'Expired'
              : 'Not Activated'}
          </p>
        </div>
        <div className="bg-white/[0.06] backdrop-blur-[15px] px-5 py-5">
          <p className="text-xs text-slate-400 mb-1">Time Remaining</p>
          <p className="font-mono text-xl font-bold text-white tabular-nums">
            {isAdmin ? 'Admin' : isActive && expiryDate ? countdown.label : '0d 0h'}
          </p>
        </div>
        <div className="bg-white/[0.06] backdrop-blur-[15px] px-5 py-5">
          <p className="text-xs text-slate-400 mb-1">Trial Dates</p>
          {!isAdmin && (activatedDate || expiryDate) ? (
            <div className="text-xs text-slate-200 space-y-0.5 tabular-nums">
              {activatedDate && (
                <p>
                  Started:{' '}
                  {activatedDate.toLocaleDateString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}
                </p>
              )}
              {expiryDate && (
                <p className="text-slate-400">
                  {isActive ? 'Expires' : 'Expired'}:{' '}
                  {expiryDate.toLocaleDateString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-400">Starts only when you click Start Free Week</p>
          )}
        </div>
      </section>

      {/* Plans Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        {SUBSCRIPTION_PLANS.map((plan) => {
          const isTrial = plan.id === 'trial';
          const isSelected = !isTrial && selectedPlan === plan.id;
          const isCurrentActive = isActive && !isAdmin && userProfile?.subscriptionPlan === plan.id;

          return (
            <div
              key={plan.id}
              className={`rounded-xl border p-6 flex flex-col justify-between transition-colors ${
                plan.recommended || isSelected
                  ? 'border-[#22d3ee] bg-white/[0.06] backdrop-blur-[15px]'
                  : 'border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px]'
              }`}
            >
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-2xl font-bold text-white">{plan.name}</h2>
                    <p className="text-xs text-slate-400 mt-1">{plan.audience}</p>
                  </div>
                  {plan.recommended && (
                    <span className="text-xs font-semibold text-[#F5B82E] whitespace-nowrap shrink-0">
                      Best Value
                    </span>
                  )}
                </div>

                <div className="pb-5 border-b border-white/[0.14]">
                  <p className="font-display text-4xl font-extrabold text-white tabular-nums">
                    {formatUgx(plan.priceUgx)}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    {plan.cadenceLabel}
                    <span aria-hidden="true"> · </span>
                    {plan.durationDays} days full access
                  </p>
                </div>

                <ul className="space-y-3 text-sm text-slate-300">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#22d3ee] shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pt-6">
                {isTrial ? (
                  isAdmin ? (
                    <div className="w-full py-2.5 rounded-lg border border-white/[0.14] text-center text-xs font-semibold text-slate-400">
                      Included with Admin Role
                    </div>
                  ) : isCurrentActive || firestoreTrialActive || serverTrialActive ? (
                    <div className="space-y-1.5 text-center">
                      <div className="w-full py-2.5 rounded-lg border border-[#22C55E]/40 bg-[#22C55E]/10 text-center text-sm font-semibold text-[#22C55E]">
                        Free Week Active · {countdown.label}
                      </div>
                      <Link
                        to="/create-tournament"
                        className="block text-xs font-semibold text-[#22d3ee] hover:underline"
                      >
                        Go to Create Tournament →
                      </Link>
                    </div>
                  ) : trialPendingReview ? (
                    <div className="w-full py-2.5 rounded-lg border border-amber-400/40 text-center text-xs font-semibold text-amber-200">
                      Device Verification Pending Review
                    </div>
                  ) : trialUsed ? (
                    <div className="space-y-1.5 text-center">
                      <div className="w-full py-2.5 rounded-lg border border-white/[0.14] text-center text-sm font-semibold text-slate-400">
                        {serverTrialStatus?.status === 'used_on_device'
                          ? 'Free Week Already Used on This Device'
                          : 'Free Week Already Used'}
                      </div>
                      <p className="text-[11px] text-slate-500">
                        One 7-day organizer trial per device. Choose a pass below to keep hosting.
                      </p>
                    </div>
                  ) : trialNeedsVerification ? (
                    <button
                      type="button"
                      onClick={() => setReviewOpen(true)}
                      className="w-full py-2.5 rounded-lg border border-amber-400/50 text-amber-200 hover:bg-amber-500/10 font-semibold text-sm transition-colors"
                    >
                      Request Device Verification
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyTrial || emailUnverified}
                      onClick={() => void handleStartTrial()}
                      className="w-full py-2.5 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#050814] font-bold text-sm transition-colors disabled:opacity-50"
                    >
                      {busyTrial ? 'Activating Free Week...' : 'Start Free Week'}
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => scrollToCheckout(plan.id as PaidPlanId)}
                    className={`w-full py-2.5 rounded-lg font-bold text-sm transition-colors ${
                      isSelected
                        ? 'btn-glass-primary'
                        : 'border border-[#22d3ee]/60 text-[#22d3ee] hover:bg-[#22d3ee]/15'
                    }`}
                  >
                    {isCurrentActive
                      ? `Extend ${plan.name}`
                      : `Choose ${plan.name}`}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </section>

      {/* MTN Mobile Money Checkout & Submission */}
      <section
        id="mtn-checkout"
        className="grid grid-cols-1 lg:grid-cols-5 gap-8 rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-6 sm:p-8"
      >
        {/* Left: MTN Payment Instructions */}
        <div className="lg:col-span-2 space-y-6">
          <div>
            <div className="flex items-center gap-2 text-[#F5B82E] mb-2">
              <Smartphone className="w-4 h-4" />
              <span className="text-xs font-semibold">MTN Mobile Money (Uganda)</span>
            </div>
            <h2 className="font-display text-3xl font-bold text-white">Send Payment to MTN</h2>
            <p className="text-sm text-slate-400 mt-1.5 leading-relaxed">
              Send the exact subscription amount using MTN MoMo to the official number below, then submit the Transaction ID from your MTN confirmation SMS.
            </p>
          </div>

          <div className="rounded-xl border border-[#F5B82E]/50 bg-[#050814]/70 backdrop-blur-[15px] p-5 space-y-3">
            <div className="flex items-center gap-2 text-xs text-[#F5B82E] font-semibold">
              <Lock className="w-3.5 h-3.5" />
              <span>Protected MTN MoMo Line</span>
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              For security, the receiving MTN Mobile Money number is not shown publicly on the website. Tap below to request payment details privately from the DLS Arena admin.
            </p>
            <button
              type="button"
              disabled={requestingDetails || !userProfile}
              onClick={() => void handleRequestDetails()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#F5B82E] hover:brightness-110 text-[#050814] text-xs font-bold transition-colors disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {requestingDetails
                ? 'Sending Request...'
                : detailsRequested
                ? 'Request Sent — Send Again'
                : 'Request Payment Details'}
            </button>
            <p className="text-xs text-slate-400">
              Selected Plan: <span className="text-white font-semibold">{activePaidPlan.name}</span>
              <span aria-hidden="true"> · </span>
              Amount: <span className="font-mono text-[#22d3ee] font-semibold tabular-nums">{formatUgx(activePaidPlan.amountUgx)}</span>
            </p>
          </div>

          <ol className="space-y-2.5 text-sm text-slate-300 border-t border-white/[0.14] pt-5">
            <li className="flex gap-3">
              <span className="font-mono text-[#22d3ee] shrink-0">01.</span>
              <span>Request the official MTN Mobile Money number from the DLS Arena admin.</span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-[#22d3ee] shrink-0">02.</span>
              <span>Dial <strong className="font-mono text-white">*165#</strong> (or open MTN MoMo) and send to the number shared privately.</span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-[#22d3ee] shrink-0">03.</span>
              <span>
                Enter <strong className="font-mono text-white">{formatUgx(activePaidPlan.amountUgx)}</strong> and confirm with your MoMo PIN.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-[#22d3ee] shrink-0">04.</span>
              <span>Enter the Transaction ID from your SMS receipt in the form to notify the admin for activation.</span>
            </li>
          </ol>
        </div>

        {/* Right: Submission Form */}
        <form
          onSubmit={handleSubmitPayment}
          className="lg:col-span-3 space-y-5 lg:border-l lg:border-white/[0.14] lg:pl-8"
        >
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-300">Select Subscription Plan</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(['weekly', 'monthly'] as PaidPlanId[]).map((planKey) => {
                const def = PAID_PLANS[planKey];
                const active = selectedPlan === planKey;
                return (
                  <button
                    key={planKey}
                    type="button"
                    onClick={() => setSelectedPlan(planKey)}
                    className={`rounded-lg border px-4 py-3 text-left transition-colors ${
                      active
                        ? 'border-[#22d3ee] bg-white/[0.08] backdrop-blur-[12px] text-white'
                        : 'border-white/[0.14] bg-[#050814]/70 backdrop-blur-[15px] text-slate-300 hover:border-[#22d3ee]/60/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm">{def.name}</span>
                      <span className="font-mono text-xs text-[#22d3ee] tabular-nums">
                        {formatUgx(def.amountUgx)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">{def.durationDays} days access</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="senderPhone"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Your MTN Phone Number *
              </label>
              <input
                id="senderPhone"
                required
                type="tel"
                maxLength={16}
                value={senderPhone}
                onChange={(e) => setSenderPhone(e.target.value)}
                placeholder="07XXXXXXXX"
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-4 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="transactionId"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                MTN Transaction ID *
              </label>
              <input
                id="transactionId"
                required
                type="text"
                maxLength={40}
                value={transactionId}
                onChange={(e) => setTransactionId(e.target.value.toUpperCase())}
                placeholder="e.g. 26123456789"
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-4 py-2.5 text-sm font-mono uppercase text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="paymentNote" className="block text-xs font-medium text-slate-300 mb-1.5">
              Registered MoMo Name or Note (Optional)
            </label>
            <input
              id="paymentNote"
              type="text"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional name shown on your MTN Mobile Money SMS"
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !userProfile}
            className="w-full py-3 rounded-lg btn-glass-primary font-bold text-sm transition-colors disabled:opacity-50"
          >
            {submitting
              ? 'Submitting Payment...'
              : `Submit ${activePaidPlan.name} Payment (${formatUgx(activePaidPlan.amountUgx)})`}
          </button>

          <p className="text-xs text-slate-400 leading-relaxed">
            Payments are verified manually by the DLS Arena admin against incoming MTN Mobile Money transfers. You will receive an in-app notification as soon as your plan is activated.
          </p>
        </form>
      </section>

      {/* Payment History */}
      <section className="space-y-4">
        <h2 className="font-display text-2xl font-bold text-white">Your Payment Requests</h2>
        {loadingPayments ? (
          <Spinner text="Loading payment history..." />
        ) : paymentsError ? (
          <div className="rounded-xl border border-[#F5B82E]/40 bg-white/[0.06] backdrop-blur-[15px] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#F5B82E]">
                Firestore Rules Update Needed
              </p>
              <p className="text-xs text-slate-300 leading-relaxed max-w-2xl">
                {paymentsError}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRetryKey((k) => k + 1)}
              className="px-4 py-2 rounded-lg border border-[#F5B82E]/50 text-[#F5B82E] hover:bg-[#F5B82E]/10 text-xs font-bold whitespace-nowrap shrink-0"
            >
              Retry
            </button>
          </div>
        ) : payments.length === 0 ? (
          <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-8 text-center text-sm text-slate-400">
            No MTN Mobile Money payment requests submitted yet.
          </div>
        ) : (
          <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="border-b border-white/[0.14] text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Plan</th>
                  <th className="px-4 py-3 font-medium">Amount</th>
                  <th className="px-4 py-3 font-medium">MTN Ref / Sender</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Admin Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.12] tabular-nums">
                {payments.map((p) => (
                  <tr key={p.id} className="hover:bg-white/[0.09] backdrop-blur-[12px]">
                    <td className="px-4 py-3 text-xs text-slate-400 whitespace-nowrap">
                      {formatDateTime(p.createdAt)}
                    </td>
                    <td className="px-4 py-3 font-semibold text-white whitespace-nowrap">
                      {getPlanName(p.plan)}
                    </td>
                    <td className="px-4 py-3 font-mono text-white whitespace-nowrap">
                      {formatUgx(p.amountUgx)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-mono text-xs text-[#22d3ee]">{p.transactionId}</div>
                      <div className="font-mono text-xs text-slate-400">{p.senderPhone}</div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {p.status === 'approved' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#22C55E]">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approved
                        </span>
                      ) : p.status === 'rejected' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EF4444]">
                          <XCircle className="w-3.5 h-3.5" /> Rejected
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F5B82E]">
                          <Clock className="w-3.5 h-3.5" /> Pending
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-400">
                      {p.adminNote || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        title="Request Free-Trial Device Verification"
      >
        <form onSubmit={handleSubmitReview} className="space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed">
            Because strict browser privacy settings prevented automatic device verification, a Super Admin can manually verify your eligibility for the one-time 7-day free trial.
          </p>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Brief Explanation *
            </label>
            <textarea
              required
              minLength={10}
              maxLength={400}
              rows={3}
              value={reviewReason}
              onChange={(e) => setReviewReason(e.target.value)}
              placeholder="e.g., I am a new player on Android Chrome with privacy mode enabled."
              className="w-full rounded-lg bg-white/[0.08] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={sendingReview}
            className="w-full py-2.5 rounded-lg btn-glass-primary font-bold text-sm disabled:opacity-50"
          >
            {sendingReview ? 'Submitting...' : 'Submit Verification Request'}
          </button>
        </form>
      </Modal>
    </div>
  );
}
