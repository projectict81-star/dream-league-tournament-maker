import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  CheckCircle2,
  Clock,
  Heart,
  Lock,
  MapPin,
  Send,
  ShieldCheck,
  Smartphone,
  Trophy,
  XCircle,
} from 'lucide-react';
import { db, formatFirebaseError } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { CreatorDonation, PlatformConfig } from '../types';
import {
  DEFAULT_PLATFORM_CONFIG,
  getPlatformConfig,
  requestMtnDetailsPrivate,
  submitCreatorDonation,
} from '../services/dbService';
import { formatDateTime, getTimestampSeconds, HERO_STADIUM_IMAGE } from '../utils/constants';
import {
  DONATION_PRESETS,
  formatUgxExact,
  MAX_DONATION_UGX,
  MIN_DONATION_UGX,
} from '../utils/subscription';
import { Avatar, Spinner } from '../components/UI';

export default function AboutPage() {
  const { currentUser, userProfile, isAdmin } = useAuth();
  const { addToast } = useToast();

  const [config, setConfig] = useState<PlatformConfig>(DEFAULT_PLATFORM_CONFIG);
  const [heroFailed, setHeroFailed] = useState(false);

  const [tipAmount, setTipAmount] = useState<number>(5000);
  const [senderPhone, setSenderPhone] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [message, setMessage] = useState('');
  const [requestingDetails, setRequestingDetails] = useState(false);
  const [detailsSent, setDetailsSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [myTips, setMyTips] = useState<CreatorDonation[]>([]);
  const [loadingTips, setLoadingTips] = useState(false);
  const [tipsError, setTipsError] = useState<string | null>(null);

  useEffect(() => {
    getPlatformConfig().then(setConfig).catch(() => {
      // Fallback default already set
    });
  }, []);

  useEffect(() => {
    if (!currentUser) {
      setMyTips([]);
      setLoadingTips(false);
      return;
    }
    setLoadingTips(true);
    setTipsError(null);
    const q = query(
      collection(db, 'donations'),
      where('userId', '==', currentUser.uid),
      limit(20)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CreatorDonation, 'id'>) }))
          .sort((a, b) => getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt));
        setMyTips(list);
        setLoadingTips(false);
      },
      (err) => {
        const msg = err.message || '';
        setTipsError(
          msg.toLowerCase().includes('missing or insufficient permissions')
            ? 'Tip history will appear once the updated Firestore security rules are published.'
            : formatFirebaseError(err, 'Could not load tip history.')
        );
        setLoadingTips(false);
      }
    );
    return () => unsub();
  }, [currentUser]);

  async function handleRequestDetails() {
    if (!userProfile) return;
    setRequestingDetails(true);
    try {
      await requestMtnDetailsPrivate({
        userProfile,
        purpose: 'Creator Support Tip',
        amountUgx: tipAmount,
        link: '/about',
      });
      setDetailsSent(true);
      addToast('Request sent. The creator will share official MTN MoMo details privately.', 'success');
    } catch (err) {
      addToast(formatFirebaseError(err, 'Could not send request right now.'), 'error');
    } finally {
      setRequestingDetails(false);
    }
  }

  async function handleSubmitTip(e: React.FormEvent) {
    e.preventDefault();
    if (!userProfile) return;
    setSubmitting(true);
    try {
      await submitCreatorDonation({
        userProfile,
        amountUgx: tipAmount,
        senderPhone,
        transactionId,
        message,
      });
      setTransactionId('');
      setMessage('');
      addToast('Thank you for your support! Your tip is awaiting verification.', 'success');
    } catch (err) {
      addToast(formatFirebaseError(err, 'Failed to submit tip receipt.'), 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-12">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-2xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] min-h-[280px] flex items-end">
        {!heroFailed && (
          <img
            src={HERO_STADIUM_IMAGE}
            alt="Night football stadium lights"
            referrerPolicy="no-referrer"
            onError={() => setHeroFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center opacity-50"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#050814] via-[#050814]/80 to-[#050814]/30" />
        <div className="relative z-10 p-8 sm:p-12 max-w-3xl">
          <p className="text-xs font-semibold text-[#22d3ee] mb-2">About DLS ARENA</p>
          <h1
            className="font-display font-extrabold text-white leading-tight mb-3"
            style={{ fontSize: 'clamp(2.25rem, 4.5vw, 3.75rem)', textWrap: 'balance' }}
          >
            Built for fair Dream League Soccer competition
          </h1>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
            DLS ARENA makes it easy for players and community organizers across Uganda and worldwide to run clean knockout cups, leagues, and verified prize tournaments without spreadsheets or result disputes.
          </p>
        </div>
      </section>

      {/* Creator Profile + Core Pillars */}
      <section className="grid grid-cols-1 lg:grid-cols-5 gap-8 items-start">
        <div className="lg:col-span-3 rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-6 sm:p-8 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/[0.14] pb-5">
            <div className="flex items-center gap-4">
              <Avatar name={config.creatorName} size="lg" />
              <div>
                <p className="text-xs font-semibold text-[#22d3ee]">Platform Creator</p>
                <h2 className="font-display text-3xl font-bold text-white leading-tight">
                  {config.creatorName}
                </h2>
                <p className="text-sm text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                  <span>{config.creatorTitle}</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    {config.location}
                  </span>
                </p>
              </div>
            </div>
            {isAdmin && (
              <Link
                to="/admin"
                className="text-xs font-semibold text-[#F5B82E] hover:underline whitespace-nowrap shrink-0"
              >
                Edit Creator Name →
              </Link>
            )}
          </div>

          <p className="text-sm sm:text-base text-slate-300 leading-relaxed whitespace-pre-line">
            {config.creatorBio}
          </p>
        </div>

        <div className="lg:col-span-2 divide-y divide-white/[0.12] border-t border-b border-white/[0.14]">
          {[
            {
              icon: Trophy,
              title: 'Structured Formats',
              desc: 'Knockout brackets, round-robin leagues, and hybrid group-to-knockout cups.',
            },
            {
              icon: ShieldCheck,
              title: 'Escrow-Protected Prizes',
              desc: 'Optional cash prizes verified and locked before kick-off so winners stay protected.',
            },
            {
              icon: Lock,
              title: 'Privacy-First Payments',
              desc: 'Personal MTN Mobile Money numbers are never shown publicly on the frontend.',
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.title} className="py-5 flex gap-3.5">
                <Icon className="w-5 h-5 text-[#22d3ee] shrink-0 mt-0.5" />
                <div>
                  <h3 className="font-display text-xl font-bold text-white">{item.title}</h3>
                  <p className="text-sm text-slate-400 leading-relaxed mt-0.5">{item.desc}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Tip / Support the Creator */}
      <section
        id="support"
        className="rounded-xl border border-[#F5B82E]/40 bg-white/[0.06] backdrop-blur-[15px] p-6 sm:p-8 space-y-6"
      >
        <div className="border-b border-white/[0.14] pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F5B82E] mb-1">
              <Heart className="w-3.5 h-3.5" />
              <span>Support the Creator</span>
            </p>
            <h2 className="font-display text-3xl font-bold text-white">
              Tip {config.creatorName}
            </h2>
            <p className="text-sm text-slate-400 mt-1 max-w-2xl">
              If DLS ARENA helps your community run better tournaments, consider sending a small voluntary tip to help keep the servers, updates, and new features running.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-400 whitespace-nowrap">
            <Smartphone className="w-3.5 h-3.5 text-[#F5B82E]" />
            <span>MTN MoMo · Private Line</span>
          </span>
        </div>

        {/* Amount selector */}
        <div className="space-y-3">
          <label className="block text-xs font-medium text-slate-300">Choose a Tip Amount (UGX)</label>
          <div className="flex flex-wrap gap-2">
            {DONATION_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setTipAmount(preset)}
                className={`px-4 py-2 rounded-lg text-xs font-mono font-bold tabular-nums transition-colors ${
                  tipAmount === preset
                    ? 'bg-[#F5B82E] text-[#050814]'
                    : 'bg-[#050814]/70 backdrop-blur-[15px] border border-white/[0.14] text-slate-200 hover:border-[#F5B82E]/60'
                }`}
              >
                {formatUgxExact(preset)}
              </button>
            ))}
          </div>
          <div className="max-w-xs">
            <label htmlFor="customTip" className="block text-xs text-slate-400 mb-1">
              Or enter a custom amount ({formatUgxExact(MIN_DONATION_UGX)} min)
            </label>
            <input
              id="customTip"
              type="number"
              min={MIN_DONATION_UGX}
              max={MAX_DONATION_UGX}
              step={500}
              value={tipAmount}
              onChange={(e) => setTipAmount(Number(e.target.value))}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2 text-sm font-mono tabular-nums text-white focus:border-[#F5B82E] focus:outline-none"
            />
          </div>
        </div>

        {!currentUser ? (
          <div className="rounded-xl border border-white/[0.14] bg-[#050814]/70 backdrop-blur-[15px] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="font-semibold text-white text-sm">Sign in to send a protected tip</p>
              <p className="text-xs text-slate-400 mt-0.5">
                To keep the creator&apos;s MTN number private and safe, details are shared only with signed-in members.
              </p>
            </div>
            <Link
              to="/login"
              className="px-5 py-2.5 rounded-lg btn-glass-primary text-xs font-bold whitespace-nowrap text-center"
            >
              Sign In to Tip
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 pt-2">
            <div className="lg:col-span-2 rounded-xl border border-[#F5B82E]/40 bg-[#050814]/70 backdrop-blur-[15px] p-5 space-y-3">
              <div className="flex items-center gap-2 text-xs text-[#F5B82E] font-semibold">
                <Lock className="w-3.5 h-3.5" />
                <span>Protected Creator MTN Line</span>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">
                For security, the creator&apos;s personal number is never displayed publicly. Request the details privately below, send{' '}
                <strong className="font-mono text-white">{formatUgxExact(tipAmount)}</strong>, then submit your MTN receipt ID.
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
                  : 'Request Tip Details Privately'}
              </button>
            </div>

            <form
              onSubmit={handleSubmitTip}
              className="lg:col-span-3 space-y-4 lg:border-l lg:border-white/[0.14] lg:pl-6"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="tipSenderPhone" className="block text-xs text-slate-300 mb-1">
                    Your MTN Number *
                  </label>
                  <input
                    id="tipSenderPhone"
                    required
                    type="tel"
                    maxLength={16}
                    value={senderPhone}
                    onChange={(e) => setSenderPhone(e.target.value)}
                    placeholder="07XXXXXXXX"
                    className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="tipTxId" className="block text-xs text-slate-300 mb-1">
                    MTN Transaction ID *
                  </label>
                  <input
                    id="tipTxId"
                    required
                    type="text"
                    maxLength={40}
                    value={transactionId}
                    onChange={(e) => setTransactionId(e.target.value.toUpperCase())}
                    placeholder="From MTN SMS receipt"
                    className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm font-mono uppercase text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="tipMessage" className="block text-xs text-slate-300 mb-1">
                  Message to Creator (Optional)
                </label>
                <input
                  id="tipMessage"
                  type="text"
                  maxLength={300}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Say thanks or suggest a feature you'd love..."
                  className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#050814] font-bold text-sm transition-colors disabled:opacity-50"
              >
                {submitting
                  ? 'Submitting Tip...'
                  : `Submit Tip Receipt (${formatUgxExact(tipAmount)})`}
              </button>
            </form>
          </div>
        )}

        {/* Current User's Tip History */}
        {currentUser && (
          <div className="pt-4 border-t border-white/[0.14] space-y-3">
            <h3 className="font-display text-xl font-bold text-white">Your Tips</h3>
            {loadingTips ? (
              <Spinner text="Loading your tips..." />
            ) : tipsError ? (
              <p className="text-xs text-[#F5B82E]">{tipsError}</p>
            ) : myTips.length === 0 ? (
              <p className="text-xs text-slate-400">You haven&apos;t submitted any tips yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-white/[0.14] bg-[#050814]/70 backdrop-blur-[15px]">
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-white/[0.14] text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Date</th>
                      <th className="px-4 py-2.5 font-medium">Amount</th>
                      <th className="px-4 py-2.5 font-medium">Transaction ID</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.12] tabular-nums">
                    {myTips.map((t) => (
                      <tr key={t.id}>
                        <td className="px-4 py-2.5 text-slate-400 whitespace-nowrap">
                          {formatDateTime(t.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[#F5B82E] whitespace-nowrap">
                          {formatUgxExact(t.amountUgx)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[#22d3ee] whitespace-nowrap">
                          {t.transactionId}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {t.status === 'approved' ? (
                            <span className="inline-flex items-center gap-1 text-[#22C55E] font-semibold">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                            </span>
                          ) : t.status === 'rejected' ? (
                            <span className="inline-flex items-center gap-1 text-[#EF4444] font-semibold">
                              <XCircle className="w-3.5 h-3.5" /> Rejected
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#F5B82E] font-semibold">
                              <Clock className="w-3.5 h-3.5" /> Pending
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
