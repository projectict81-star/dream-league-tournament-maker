import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, Eye, Trophy } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { PrizeSplitId, TournamentFormat } from '../types';
import { COUNTRIES, TOURNAMENT_FORMATS } from '../utils/constants';
import {
  calculatePrizeBreakdown,
  formatUgxExact,
  MAX_PRIZE_POOL_UGX,
  MIN_PRIZE_POOL_UGX,
} from '../utils/subscription';
import {
  buildPreviewKnockoutMatches,
  computeBracketPreview,
} from '../utils/tournamentEngine';
import { createTournament } from '../services/dbService';
import { applyForOrganizer } from '../services/rbacService';
import KnockoutBracket from '../components/KnockoutBracket';
import { ChampionshipTrophy, sanitizeImageUrl } from '../components/ChampionshipVisuals';

export default function CreateTournamentPage() {
  const {
    userProfile,
    isOrganizer,
    isSuperAdmin,
    isSuspendedOrganizer,
    organizerRecord,
    hasActiveOrganizerAccess,
  } = useAuth();
  const { addToast } = useToast();
  const navigate = useNavigate();
  const [applyNote, setApplyNote] = useState('');
  const [applying, setApplying] = useState(false);

  const today = new Date().toISOString().split('T')[0];

  const [form, setForm] = useState<{
    name: string;
    description: string;
    format: TournamentFormat;
    maxParticipants: number;
    registrationDeadline: string;
    startDate: string;
    endDate: string;
    logoUrl: string;
    rules: string;
    region: string;
    visibility: 'public' | 'private';
    requireApproval: boolean;
    autoPublishOnMatch: boolean;
    hasPrizePool: boolean;
    prizePoolUgx: number;
    prizeSplit: PrizeSplitId;
  }>({
    name: '',
    description: '',
    format: 'Knockout',
    maxParticipants: 16,
    registrationDeadline: today,
    startDate: today,
    endDate: '',
    logoUrl: '',
    rules:
      '1. Standard DLS Live 1v1 match.\n2. Both players independently submit final scores. Matching scores go to organizer review (unless auto-publish is enabled); conflicts open a dispute.\n3. Disconnections before 15 in-game minutes must be restarted.',
    region: 'Uganda',
    visibility: 'public',
    requireApproval: true,
    autoPublishOnMatch: false,
    hasPrizePool: false,
    prizePoolUgx: 20000,
    prizeSplit: 'winner_only',
  });
  const [submitting, setSubmitting] = useState(false);
  const [showBracketPreview, setShowBracketPreview] = useState(true);

  const hasPlan = hasActiveOrganizerAccess;
  const breakdown = form.hasPrizePool
    ? calculatePrizeBreakdown(form.prizePoolUgx, form.prizeSplit)
    : [];

  const previewSummary = useMemo(
    () => computeBracketPreview(form.format, form.maxParticipants),
    [form.format, form.maxParticipants]
  );
  const supportsTreePreview =
    form.format === 'Knockout' || form.format === 'Group Stage followed by Knockout';
  const previewMatches = useMemo(() => {
    if (!supportsTreePreview || !showBracketPreview) return [];
    const safeCount = Math.min(32, Math.max(2, Number(form.maxParticipants) || 2));
    return buildPreviewKnockoutMatches(form.format, safeCount);
  }, [supportsTreePreview, showBracketPreview, form.format, form.maxParticipants]);
  const safeLogoPreview = sanitizeImageUrl(form.logoUrl);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!userProfile) return;
    if (!hasPlan) {
      addToast('Activate your Free Starter Week or subscribe to create a tournament.', 'error');
      navigate('/subscription');
      return;
    }
    if (form.maxParticipants < 2 || form.maxParticipants > 64) {
      return addToast('Maximum participants must be between 2 and 64.', 'error');
    }
    if (form.endDate && form.startDate && form.endDate < form.startDate) {
      return addToast('End date cannot be earlier than the tournament start date.', 'error');
    }
    if (form.logoUrl.trim() && !sanitizeImageUrl(form.logoUrl)) {
      return addToast('Tournament logo URL must start with https://', 'error');
    }
    if (form.hasPrizePool) {
      const amount = Math.round(Number(form.prizePoolUgx) || 0);
      if (amount < MIN_PRIZE_POOL_UGX || amount > MAX_PRIZE_POOL_UGX) {
        return addToast(
          `Prize pool must be between ${formatUgxExact(MIN_PRIZE_POOL_UGX)} and ${formatUgxExact(MAX_PRIZE_POOL_UGX)}.`,
          'error'
        );
      }
      if (form.prizeSplit === 'top_three' && form.maxParticipants < 3) {
        return addToast('Top 3 prize split requires at least 3 max participants.', 'error');
      }
    }
    setSubmitting(true);
    try {
      const id = await createTournament(
        {
          name: form.name,
          description: form.description,
          format: form.format,
          maxParticipants: form.maxParticipants,
          registrationDeadline: form.registrationDeadline,
          startDate: form.startDate,
          endDate: form.endDate,
          logoUrl: form.logoUrl,
          rules: form.rules,
          region: form.region,
          visibility: form.visibility,
          requireApproval: form.requireApproval,
          autoPublishOnMatch: form.autoPublishOnMatch,
          prizePoolUgx: form.hasPrizePool ? form.prizePoolUgx : 0,
          prizeSplit: form.prizeSplit,
        },
        userProfile
      );
      addToast(
        form.hasPrizePool
          ? 'Tournament created. Fund and lock the prize pool on the tournament page.'
          : 'Tournament created successfully.',
        'success'
      );
      navigate(`/tournaments/${id}`);
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Failed to create tournament.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleApplyOrganizer(e: React.FormEvent) {
    e.preventDefault();
    if (!userProfile) return;
    setApplying(true);
    try {
      await applyForOrganizer(userProfile, applyNote);
      addToast('Organizer application submitted for Super Admin review.', 'success');
      setApplyNote('');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Application failed.', 'error');
    } finally {
      setApplying(false);
    }
  }

  if (!isOrganizer && !isSuperAdmin) {
    const isPending = organizerRecord?.status === 'pending';
    return (
      <div className="max-w-xl mx-auto glass-panel rounded-3xl p-8 space-y-5 text-center">
        <Trophy className="w-10 h-10 text-[#f5b82e] mx-auto" />
        <h1 className="font-display italic text-3xl font-extrabold uppercase text-white">
          {isSuspendedOrganizer
            ? 'Organizer Access Restricted'
            : isPending
            ? 'Organizer Application Pending'
            : 'Become a Tournament Organizer'}
        </h1>
        <p className="text-sm text-slate-300 leading-relaxed">
          {isSuspendedOrganizer
            ? organizerRecord?.suspendedReason ||
              organizerRecord?.revokedReason ||
              'Your organizer privileges are currently suspended or revoked by the Super Admin.'
            : isPending
            ? 'Your application is awaiting Super Admin approval. You will be notified once approved.'
            : 'To protect competition integrity, only approved Tournament Organizers and Super Admins can create and host tournaments. Apply below with a short note.'}
        </p>
        {!isPending && !isSuspendedOrganizer && (
          <form onSubmit={handleApplyOrganizer} className="space-y-4 text-left">
            <textarea
              required
              rows={3}
              maxLength={500}
              value={applyNote}
              onChange={(e) => setApplyNote(e.target.value)}
              placeholder="Describe the community or DLS tournaments you plan to host..."
              className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
            />
            <button
              type="submit"
              disabled={applying}
              className="w-full py-2.5 rounded-xl btn-glass-primary text-sm font-bold disabled:opacity-50"
            >
              {applying ? 'Submitting...' : 'Submit Organizer Application'}
            </button>
          </form>
        )}
        <Link
          to="/dashboard"
          className="inline-block text-xs font-semibold text-[#22d3ee] hover:underline"
        >
          ← Back to Club Hub
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-8">
      <div className="border-b border-white/[0.14] pb-5 flex items-center gap-4">
        <div className="w-12 h-12 rounded-xl border border-[#f5b82e]/35 bg-[#091224]/80 flex items-center justify-center overflow-hidden shrink-0">
          {safeLogoPreview ? (
            <img
              src={safeLogoPreview}
              alt="Tournament logo preview"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <ChampionshipTrophy size="sm" />
          )}
        </div>
        <div>
          <h1 className="font-display italic text-4xl font-extrabold uppercase text-white">
            Create Championship
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Configure format, schedule, branding, rules, and preview the knockout tree before publishing.
          </p>
        </div>
      </div>

      {!hasPlan && (
        <div className="mb-6 rounded-xl border border-[#F5B82E]/50 bg-white/[0.06] backdrop-blur-[15px] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="font-display text-xl font-bold text-[#F5B82E]">Active Plan Required</p>
            <p className="text-sm text-slate-300 mt-0.5">
              Start your free 7-day Starter Week or subscribe via MTN Mobile Money (UGX 500/week or UGX 3,000/month) to host tournaments.
            </p>
          </div>
          <Link
            to="/subscription"
            className="px-5 py-2.5 rounded-lg bg-[#F5B82E] hover:brightness-110 text-[#050814] font-bold text-sm whitespace-nowrap shrink-0 text-center"
          >
            View Plans
          </Link>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6 rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-6 sm:p-8">
        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">Tournament Name *</label>
          <input
            required
            type="text"
            maxLength={100}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="Kampala Champions Cup Season 1"
            className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">Description *</label>
          <textarea
            required
            rows={3}
            maxLength={1500}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Outline the schedule expectations, eligibility, and format notes..."
            className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Format *</label>
            <select
              value={form.format}
              onChange={(e) => setForm({ ...form, format: e.target.value as TournamentFormat })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
            >
              {TOURNAMENT_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Max Participants (2–64) *
            </label>
            <input
              required
              type="number"
              min={2}
              max={64}
              value={form.maxParticipants}
              onChange={(e) => setForm({ ...form, maxParticipants: Number(e.target.value) })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm font-mono tabular-nums text-white focus:border-[#22d3ee] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Registration Deadline *
            </label>
            <input
              required
              type="date"
              value={form.registrationDeadline}
              onChange={(e) => setForm({ ...form, registrationDeadline: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Start Date *
            </label>
            <input
              required
              type="date"
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              End Date (Optional)
            </label>
            <input
              type="date"
              min={form.startDate || undefined}
              value={form.endDate}
              onChange={(e) => setForm({ ...form, endDate: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Tournament Crest / Logo URL (Optional, https://)
          </label>
          <input
            type="url"
            placeholder="https://example.com/cup-logo.png"
            value={form.logoUrl}
            onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
            className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
          />
          <p className="text-[11px] text-slate-500 mt-1">
            Leave empty to use the official golden championship trophy emblem.
          </p>
        </div>

        {/* Live Structure & Bracket Preview Panel */}
        <div className="pt-5 border-t border-white/[0.14] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display italic text-xl font-bold uppercase text-white flex items-center gap-2">
                <Eye className="w-4 h-4 text-[#22d3ee]" /> Live Competition Preview
              </h2>
              <p className="text-xs text-slate-400">
                Structure preview updates automatically as you adjust format and participant count.
              </p>
            </div>
            {supportsTreePreview && (
              <button
                type="button"
                onClick={() => setShowBracketPreview((v) => !v)}
                className="px-3 py-1.5 rounded-lg border border-white/[0.16] bg-white/[0.06] text-xs font-semibold text-slate-200 hover:border-[#22d3ee]/60"
              >
                {showBracketPreview ? 'Hide Tree' : 'Show Tree'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-white/[0.1] bg-white/[0.04] p-3">
              <p className="text-slate-400">Total Matches</p>
              <p className="font-mono text-lg font-bold text-white tabular-nums mt-0.5">
                {previewSummary.totalMatches}
              </p>
            </div>
            <div className="rounded-lg border border-white/[0.1] bg-white/[0.04] p-3">
              <p className="text-slate-400">Stages / Rounds</p>
              <p className="font-mono text-lg font-bold text-[#22d3ee] tabular-nums mt-0.5">
                {previewSummary.rounds}
              </p>
            </div>
            {previewSummary.groupCount > 0 && form.format !== 'League' ? (
              <div className="rounded-lg border border-white/[0.1] bg-white/[0.04] p-3">
                <p className="text-slate-400">Groups</p>
                <p className="font-mono text-lg font-bold text-white tabular-nums mt-0.5">
                  {previewSummary.groupCount}
                </p>
              </div>
            ) : (
              <div className="rounded-lg border border-white/[0.1] bg-white/[0.04] p-3">
                <p className="text-slate-400">Bracket Size</p>
                <p className="font-mono text-lg font-bold text-white tabular-nums mt-0.5">
                  {previewSummary.bracketSize || form.maxParticipants}
                </p>
              </div>
            )}
            <div className="rounded-lg border border-white/[0.1] bg-white/[0.04] p-3">
              <p className="text-slate-400">First-Round BYEs</p>
              <p className="font-mono text-lg font-bold text-[#f5b82e] tabular-nums mt-0.5">
                {previewSummary.byes}
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-300">
            <span className="text-slate-500">Progression:</span>{' '}
            {previewSummary.roundNames.join(' → ')}
            {previewSummary.groupCount > 1 && form.format !== 'League' && (
              <span className="text-slate-400">
                {' '}
                (Sizes: {previewSummary.groupSizes.join(', ')} teams)
              </span>
            )}
          </p>

          {previewSummary.warnings.length > 0 && (
            <div className="rounded-lg border border-[#f5b82e]/30 bg-[#f5b82e]/[0.07] px-3.5 py-2.5 space-y-1">
              {previewSummary.warnings.map((w, idx) => (
                <p key={idx} className="text-xs text-[#f5b82e] flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </p>
              ))}
            </div>
          )}

          {supportsTreePreview && showBracketPreview && form.maxParticipants <= 32 && (
            <KnockoutBracket matches={previewMatches} isPreview />
          )}
          {supportsTreePreview && form.maxParticipants > 32 && (
            <p className="text-xs text-slate-400">
              Visual preview is shown for up to 32 knockout slots. Larger brackets generate automatically with Round of 64 naming when fixtures are created.
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Country or Region *
            </label>
            <select
              value={form.region}
              onChange={(e) => setForm({ ...form, region: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
            >
              {COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Visibility *</label>
            <select
              value={form.visibility}
              onChange={(e) =>
                setForm({ ...form, visibility: e.target.value as 'public' | 'private' })
              }
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
            >
              <option value="public">Public (Listed in Discovery)</option>
              <option value="private">Private (Invitation Code Required)</option>
            </select>
          </div>
        </div>

        {/* Optional Prize Pool Escrow */}
        <div className="pt-5 border-t border-white/[0.14] space-y-4">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.hasPrizePool}
              onChange={(e) => setForm({ ...form, hasPrizePool: e.target.checked })}
              className="accent-[#F5B82E] w-4 h-4 mt-0.5"
            />
            <div>
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                <Trophy className="w-4 h-4 text-[#F5B82E]" />
                Add a Protected Cash Prize Pool (Optional)
              </span>
              <p className="text-xs text-slate-400 mt-0.5">
                Put money in your tournament for winners. After creation, deposit via the protected MTN MoMo line so the platform locks the funds before the tournament starts.
              </p>
            </div>
          </label>

          {form.hasPrizePool && (
            <div className="space-y-4 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Total Prize Pool (UGX) *
                  </label>
                  <input
                    required
                    type="number"
                    min={MIN_PRIZE_POOL_UGX}
                    max={MAX_PRIZE_POOL_UGX}
                    step={500}
                    value={form.prizePoolUgx}
                    onChange={(e) =>
                      setForm({ ...form, prizePoolUgx: Number(e.target.value) })
                    }
                    className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm font-mono tabular-nums text-white focus:border-[#F5B82E] focus:outline-none"
                  />
                  <p className="text-xs text-slate-500 mt-1 tabular-nums">
                    Min {formatUgxExact(MIN_PRIZE_POOL_UGX)} · Max {formatUgxExact(MAX_PRIZE_POOL_UGX)}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Prize Split *
                  </label>
                  <select
                    value={form.prizeSplit}
                    onChange={(e) =>
                      setForm({ ...form, prizeSplit: e.target.value as PrizeSplitId })
                    }
                    className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#F5B82E] focus:outline-none"
                  >
                    <option value="winner_only">Winner Takes All (100%)</option>
                    <option value="top_three">Top 3 Split (60% / 25% / 15%)</option>
                  </select>
                </div>
              </div>

              {breakdown.length > 0 && (
                <div className="divide-y divide-white/[0.12] border-t border-b border-white/[0.14] text-xs">
                  {breakdown.map((tier) => (
                    <div key={tier.rank} className="flex items-center justify-between py-2.5">
                      <span className="text-slate-300">
                        {tier.label} · {tier.percent}%
                      </span>
                      <span className="font-mono font-semibold text-[#F5B82E] tabular-nums">
                        {formatUgxExact(tier.amountUgx)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <p className="text-xs text-slate-400 leading-relaxed">
                Anti-cheat protection: Once verified and locked by the platform admin, the prize pool, rules, and deletion button are locked so organizers cannot withdraw or change terms mid-tournament.
              </p>
            </div>
          )}
        </div>

        <label className="flex items-center gap-3 rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-4 py-3 cursor-pointer">
          <input
            type="checkbox"
            checked={form.requireApproval}
            onChange={(e) => setForm({ ...form, requireApproval: e.target.checked })}
            className="accent-[#22d3ee] w-4 h-4"
          />
          <span className="text-sm text-slate-300">
            Require organizer approval before confirming registered players
          </span>
        </label>

        <label className="flex items-start gap-3 rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-4 py-3 cursor-pointer">
          <input
            type="checkbox"
            checked={form.autoPublishOnMatch}
            onChange={(e) => setForm({ ...form, autoPublishOnMatch: e.target.checked })}
            className="accent-[#22c55e] w-4 h-4 mt-0.5"
          />
          <span className="text-sm text-slate-300 leading-snug">
            Automatically publish verified results when both players submit identical scores{' '}
            <span className="text-xs text-slate-400 block mt-0.5">
              Off by default — when disabled, matched scores wait in Matched – Pending Verification for organizer approval.
            </span>
          </span>
        </label>

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Tournament Rules *
          </label>
          <textarea
            required
            rows={4}
            maxLength={2500}
            value={form.rules}
            onChange={(e) => setForm({ ...form, rules: e.target.value })}
            className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-4 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
          />
        </div>

        <button
          disabled={submitting}
          type="submit"
          className="w-full py-3 rounded-lg btn-glass-primary font-bold text-sm transition-colors disabled:opacity-50"
        >
          {submitting ? 'Creating Tournament...' : 'Create Tournament'}
        </button>
      </form>
    </div>
  );
}
