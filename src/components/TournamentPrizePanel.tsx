import React, { useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { CheckCircle2, Clock, Lock, Send, ShieldCheck, Trophy } from 'lucide-react';
import { db, formatFirebaseError } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { PrizePayout, Tournament } from '../types';
import {
  claimPrizePayout,
  requestMtnDetailsPrivate,
  submitPrizeDeposit,
} from '../services/dbService';
import {
  calculatePrizeBreakdown,
  formatUgxExact,
  getPrizeStatusLabel,
  isPrizeLockedStatus,
  maskPhone,
} from '../utils/subscription';

export default function TournamentPrizePanel({
  tournament,
  onUpdated,
}: {
  tournament: Tournament;
  onUpdated: () => Promise<void>;
}) {
  const { currentUser, userProfile, isAdmin } = useAuth();
  const { addToast } = useToast();

  const [senderPhone, setSenderPhone] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [note, setNote] = useState('');
  const [submittingDeposit, setSubmittingDeposit] = useState(false);
  const [requestingDetails, setRequestingDetails] = useState(false);
  const [detailsSent, setDetailsSent] = useState(false);

  const [myPayouts, setMyPayouts] = useState<PrizePayout[]>([]);
  const [claimPhone, setClaimPhone] = useState<Record<string, string>>({});
  const [claimName, setClaimName] = useState<Record<string, string>>({});
  const [claimingId, setClaimingId] = useState<string | null>(null);

  const pool = tournament.prizePoolUgx || 0;
  const isCreatorOrAdmin = Boolean(
    currentUser && (tournament.creatorId === currentUser.uid || isAdmin)
  );

  useEffect(() => {
    if (!currentUser || pool <= 0 || tournament.status !== 'Completed') return;
    const q = isAdmin
      ? query(collection(db, 'prizePayouts'), where('tournamentId', '==', tournament.id), limit(10))
      : query(
          collection(db, 'prizePayouts'),
          where('tournamentId', '==', tournament.id),
          where('winnerId', '==', currentUser.uid),
          limit(5)
        );
    getDocs(q)
      .then((snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<PrizePayout, 'id'>) }))
          .sort((a, b) => a.rank - b.rank);
        setMyPayouts(list);
      })
      .catch(() => {
        // Silently ignore if Firestore rules for prizePayouts are not published yet
      });
  }, [currentUser, isAdmin, pool, tournament.id, tournament.status]);

  if (pool <= 0) return null;

  const breakdown = calculatePrizeBreakdown(
    pool,
    tournament.prizeSplit === 'top_three' ? 'top_three' : 'winner_only'
  );
  const locked = isPrizeLockedStatus(tournament.prizeStatus);
  const statusLabel = getPrizeStatusLabel(tournament.prizeStatus);

  async function handleRequestDetails() {
    if (!userProfile) return;
    setRequestingDetails(true);
    try {
      await requestMtnDetailsPrivate({
        userProfile,
        purpose: `Prize Escrow Deposit for "${tournament.name}"`,
        amountUgx: pool,
        link: `/tournaments/${tournament.id}`,
      });
      setDetailsSent(true);
      addToast('Request sent. Admin will reply privately with official MTN MoMo details.', 'success');
    } catch (err) {
      addToast(formatFirebaseError(err, 'Could not send request.'), 'error');
    } finally {
      setRequestingDetails(false);
    }
  }

  async function handleDepositSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!userProfile) return;
    setSubmittingDeposit(true);
    try {
      await submitPrizeDeposit({
        tournament,
        organizerProfile: userProfile,
        senderPhone,
        transactionId,
        note,
      });
      setSenderPhone('');
      setTransactionId('');
      setNote('');
      addToast('Prize deposit submitted. Waiting for admin verification to lock escrow.', 'success');
      await onUpdated();
    } catch (err) {
      addToast(formatFirebaseError(err, 'Failed to submit prize deposit.'), 'error');
    } finally {
      setSubmittingDeposit(false);
    }
  }

  async function handleClaim(payout: PrizePayout) {
    if (!userProfile) return;
    setClaimingId(payout.id);
    try {
      await claimPrizePayout({
        payout,
        winnerProfile: userProfile,
        payoutPhone: claimPhone[payout.id] || '',
        payoutName: claimName[payout.id] || '',
      });
      addToast('Payout details saved privately. Admin will send your prize shortly.', 'success');
      setMyPayouts((prev) =>
        prev.map((p) =>
          p.id === payout.id
            ? {
                ...p,
                status: 'ready_for_payout',
                payoutPhone: claimPhone[payout.id] || p.payoutPhone,
                payoutName: claimName[payout.id] || p.payoutName,
              }
            : p
        )
      );
      await onUpdated();
    } catch (err) {
      addToast(formatFirebaseError(err, 'Could not save payout claim.'), 'error');
    } finally {
      setClaimingId(null);
    }
  }

  return (
    <section className="rounded-xl border border-[#F5B82E]/40 bg-white/[0.06] backdrop-blur-[15px] p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/[0.14] pb-4">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F5B82E]">
            {locked ? <ShieldCheck className="w-4 h-4 text-[#22C55E]" /> : <Clock className="w-4 h-4" />}
            <span className={locked ? 'text-[#22C55E]' : 'text-[#F5B82E]'}>{statusLabel}</span>
          </p>
          <h2 className="font-display text-3xl font-bold text-white flex items-center gap-2.5 tabular-nums">
            <Trophy className="w-6 h-6 text-[#F5B82E] shrink-0" />
            <span>{formatUgxExact(pool)} Prize Pool</span>
          </h2>
        </div>

        <p className="text-xs text-slate-400 max-w-xs leading-relaxed">
          {tournament.prizeStatus === 'paid_out'
            ? 'All verified winner payouts for this tournament have been completed with MTN receipt proof.'
            : locked
            ? 'Held and locked by DLS Arena escrow. The organizer cannot cancel, delete, or change rules to withhold prizes.'
            : 'Declared by organizer. Players should wait for the "Prize Funded & Locked" confirmation before expecting cash prizes.'}
        </p>
      </div>

      {/* Prize Breakdown */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {breakdown.map((tier) => (
          <div
            key={tier.rank}
            className="rounded-lg bg-[#050814]/70 backdrop-blur-[15px] border border-white/[0.14] px-4 py-3.5"
          >
            <p className="text-xs text-slate-400">
              {tier.label} · {tier.percent}%
            </p>
            <p className="font-mono text-xl font-bold text-[#F5B82E] tabular-nums mt-0.5">
              {formatUgxExact(tier.amountUgx)}
            </p>
          </div>
        ))}
      </div>

      {/* Deposit proof when locked */}
      {locked && tournament.prizeDepositTxId && (
        <p className="text-xs text-slate-400">
          Verified escrow deposit reference:{' '}
          <span className="font-mono text-[#22d3ee]">{tournament.prizeDepositTxId}</span>
        </p>
      )}

      {/* Organizer Deposit Workflow */}
      {isCreatorOrAdmin &&
        (tournament.prizeStatus === 'awaiting_deposit' ||
          tournament.prizeStatus === 'pending_verification') && (
          <div className="border-t border-white/[0.14] pt-5 grid grid-cols-1 lg:grid-cols-5 gap-6">
            <div className="lg:col-span-2 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F5B82E]">
                <Lock className="w-3.5 h-3.5" />
                <span>Organizer Escrow Deposit</span>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">
                Send exactly <strong className="font-mono text-white">{formatUgxExact(pool)}</strong> to the private official MTN MoMo line, then submit your Transaction ID to lock the prize pool.
              </p>
              <button
                type="button"
                disabled={requestingDetails}
                onClick={() => void handleRequestDetails()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#F5B82E] hover:brightness-110 text-[#050814] text-xs font-bold transition-colors disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {requestingDetails
                  ? 'Sending Request...'
                  : detailsSent
                  ? 'Request Sent — Send Again'
                  : 'Request Private MTN Details'}
              </button>
              {tournament.prizeStatus === 'pending_verification' && (
                <p className="text-xs text-[#F5B82E]">
                  Your last submitted deposit ({tournament.prizeDepositTxId || 'Pending'}) is currently under admin review.
                </p>
              )}
            </div>

            <form
              onSubmit={handleDepositSubmit}
              className="lg:col-span-3 space-y-3 lg:border-l lg:border-white/[0.14] lg:pl-6"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Your MTN Number *</label>
                  <input
                    required
                    type="tel"
                    maxLength={16}
                    value={senderPhone}
                    onChange={(e) => setSenderPhone(e.target.value)}
                    placeholder="07XXXXXXXX"
                    className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2 text-sm font-mono text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">MTN Transaction ID *</label>
                  <input
                    required
                    type="text"
                    maxLength={40}
                    value={transactionId}
                    onChange={(e) => setTransactionId(e.target.value.toUpperCase())}
                    placeholder="From MTN SMS receipt"
                    className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2 text-sm font-mono uppercase text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">MoMo Name / Note (Optional)</label>
                <input
                  type="text"
                  maxLength={200}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Optional registered MoMo name"
                  className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={submittingDeposit}
                className="w-full py-2.5 rounded-lg btn-glass-primary font-bold text-xs transition-colors disabled:opacity-50"
              >
                {submittingDeposit ? 'Submitting Deposit...' : `Submit Prize Deposit (${formatUgxExact(pool)})`}
              </button>
            </form>
          </div>
        )}

      {/* Winner Private Payout Claim Section */}
      {myPayouts.length > 0 && (
        <div className="border-t border-white/[0.14] pt-5 space-y-4">
          <h3 className="font-display text-2xl font-bold text-white">
            {isAdmin ? 'Winner Payout Tickets' : 'Claim Your Prize'}
          </h3>
          <p className="text-xs text-slate-400">
            Your payout phone number is strictly private and visible only to you and the platform administrator.
          </p>
          <div className="space-y-3">
            {myPayouts.map((p) => (
              <div
                key={p.id}
                className="rounded-lg bg-[#050814]/70 backdrop-blur-[15px] border border-white/[0.14] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div>
                    <span className="font-semibold text-white">
                      #{p.rank} · {p.winnerName}
                    </span>
                    <span className="mx-2 text-slate-600" aria-hidden="true">·</span>
                    <span className="font-mono font-bold text-[#F5B82E] tabular-nums">
                      {formatUgxExact(p.amountUgx)}
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                      p.status === 'paid'
                        ? 'text-[#22C55E]'
                        : p.status === 'ready_for_payout'
                        ? 'text-[#22d3ee]'
                        : 'text-[#F5B82E]'
                    }`}
                  >
                    {p.status === 'paid' ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" /> Paid Out
                      </>
                    ) : p.status === 'ready_for_payout' ? (
                      <>
                        <Clock className="w-3.5 h-3.5" /> Awaiting Admin Transfer
                      </>
                    ) : (
                      <>
                        <Clock className="w-3.5 h-3.5" /> Awaiting Claim Details
                      </>
                    )}
                  </span>
                </div>

                {p.status === 'paid' ? (
                  <p className="text-xs text-slate-300">
                    Sent to <span className="font-mono">{maskPhone(p.payoutPhone)}</span> · Receipt Tx:{' '}
                    <span className="font-mono text-[#22C55E]">{p.payoutTxId}</span>
                  </p>
                ) : p.winnerId === currentUser?.uid && p.status === 'awaiting_claim' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="tel"
                      maxLength={16}
                      value={claimPhone[p.id] || ''}
                      onChange={(e) => setClaimPhone((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      placeholder="Your MTN number (07XXXXXXXX)"
                      className="rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-xs font-mono text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
                    />
                    <input
                      type="text"
                      maxLength={80}
                      value={claimName[p.id] || ''}
                      onChange={(e) => setClaimName((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      placeholder="Registered MoMo name"
                      className="rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={claimingId === p.id}
                      onClick={() => void handleClaim(p)}
                      className="rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#050814] font-bold text-xs px-4 py-2 disabled:opacity-50"
                    >
                      {claimingId === p.id ? 'Saving...' : 'Submit Claim Privately'}
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    Payout destination submitted ({maskPhone(p.payoutPhone)} · {p.payoutName}). Admin will send funds and record the MTN receipt ID here.
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
