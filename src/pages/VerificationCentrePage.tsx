import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  History,
  MessageSquareWarning,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type {
  Match,
  MatchAuditLog,
  MatchDispute,
  MatchSubmission,
  MatchVerificationRecord,
  Tournament,
} from '../types';
import {
  authorizeControlledResubmission,
  fetchMatchAuditLogs,
  fetchMatchDispute,
  fetchMatchSubmissions,
  fetchMatchVerification,
  rejectMatchReport,
  requestDisputeEvidence,
  updateMatchReviewStatus,
  verifyOrCorrectMatchResult,
} from '../services/matchResultService';
import { formatDate, formatDateTime, getTimestampSeconds } from '../utils/constants';
import { deriveDisplayResultStatus, isValidEvidenceUrl } from '../utils/matchVerification';
import { EmptyState, Modal, Spinner, StatusText } from '../components/UI';

type QueueTab =
  | 'pending'
  | 'matched'
  | 'disputed'
  | 'awaiting'
  | 'verified'
  | 'rejected';

const QUEUE_TABS: { key: QueueTab; label: string }[] = [
  { key: 'pending', label: 'Pending Submissions' },
  { key: 'matched', label: 'Matched Results' },
  { key: 'disputed', label: 'Disputed Matches' },
  { key: 'awaiting', label: 'Awaiting Responses' },
  { key: 'verified', label: 'Verified Results' },
  { key: 'rejected', label: 'Rejected Reports' },
];

export default function VerificationCentrePage() {
  const { currentUser, userProfile, isAdmin } = useAuth();
  const { addToast } = useToast();
  const [searchParams] = useSearchParams();

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState<string>(
    searchParams.get('tournament') || 'all'
  );
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<QueueTab>('disputed');
  const [search, setSearch] = useState('');

  // Selected match detail drawer/modal
  const [activeMatch, setActiveMatch] = useState<Match | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [subs, setSubs] = useState<MatchSubmission[]>([]);
  const [dispute, setDispute] = useState<MatchDispute | null>(null);
  const [verification, setVerification] = useState<MatchVerificationRecord | null>(null);
  const [logs, setLogs] = useState<MatchAuditLog[]>([]);

  // Action inputs
  const [scoreA, setScoreA] = useState(0);
  const [scoreB, setScoreB] = useState(0);
  const [penWinner, setPenWinner] = useState('');
  const [reason, setReason] = useState('');
  const [evidencePrompt, setEvidencePrompt] = useState('');
  const [resubmitTarget, setResubmitTarget] = useState<'both' | 'playerA' | 'playerB'>('both');
  const [busy, setBusy] = useState(false);

  const loadMatches = useCallback(async () => {
    if (!currentUser) return;
    setLoading(true);
    try {
      const tQuery = isAdmin
        ? query(collection(db, 'tournaments'), limit(100))
        : query(collection(db, 'tournaments'), where('creatorId', '==', currentUser.uid), limit(50));
      const tSnap = await getDocs(tQuery);
      const tList = tSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tournament, 'id'>) }));
      setTournaments(tList);

      if (tList.length === 0) {
        setMatches([]);
        return;
      }

      const targetIds =
        selectedTournamentId !== 'all' && tList.some((t) => t.id === selectedTournamentId)
          ? [selectedTournamentId]
          : tList.map((t) => t.id);

      const mSnaps = await Promise.all(
        targetIds.slice(0, 20).map((tid) =>
          getDocs(query(collection(db, 'matches'), where('tournamentId', '==', tid), limit(200)))
        )
      );
      const list = mSnaps
        .flatMap((s) => s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Match, 'id'>) })))
        .filter((m) => !m.isBye && m.player1Id && m.player2Id);
      list.sort((a, b) => getTimestampSeconds(b.updatedAt) - getTimestampSeconds(a.updatedAt));
      setMatches(list);

      const requestedMatchId = searchParams.get('match');
      if (requestedMatchId) {
        const hit = list.find((m) => m.id === requestedMatchId);
        if (hit) setActiveMatch(hit);
      }
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not load verification queue.', 'error');
    } finally {
      setLoading(false);
    }
  }, [currentUser, isAdmin, selectedTournamentId, searchParams, addToast]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  const loadDetail = useCallback(
    async (match: Match) => {
      if (!currentUser) return;
      setDetailLoading(true);
      try {
        const [sList, dData, vData, aList] = await Promise.all([
          fetchMatchSubmissions(match.id, currentUser.uid, isAdmin).catch(() => []),
          fetchMatchDispute(match.id).catch(() => null),
          fetchMatchVerification(match.id).catch(() => null),
          fetchMatchAuditLogs(match.id, currentUser.uid, isAdmin).catch(() => []),
        ]);
        sList.sort(
          (a, b) =>
            b.submissionVersion - a.submissionVersion ||
            getTimestampSeconds(b.submittedAt) - getTimestampSeconds(a.submittedAt)
        );
        aList.sort((a, b) => getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt));

        setSubs(sList);
        setDispute(dData);
        setVerification(vData);
        setLogs(aList);
        setScoreA(match.player1Score ?? sList[0]?.playerAScore ?? 0);
        setScoreB(match.player2Score ?? sList[0]?.playerBScore ?? 0);
        setPenWinner(match.penaltyWinnerId || '');
        setReason('');
        setEvidencePrompt('');
      } finally {
        setDetailLoading(false);
      }
    },
    [currentUser, isAdmin]
  );

  useEffect(() => {
    if (activeMatch) {
      void loadDetail(activeMatch);
    }
  }, [activeMatch, loadDetail]);

  const categorized = useMemo(() => {
    const out: Record<QueueTab, Match[]> = {
      pending: [],
      matched: [],
      disputed: [],
      awaiting: [],
      verified: [],
      rejected: [],
    };
    matches.forEach((m) => {
      const rs = deriveDisplayResultStatus(m);
      if (rs === 'Verified') out.verified.push(m);
      else if (rs === 'Rejected') out.rejected.push(m);
      else if (rs === 'Matched – Pending Verification') out.matched.push(m);
      else if (rs === 'Disputed' || rs === 'Under Organizer Review') out.disputed.push(m);
      else if (rs === 'Awaiting Player Response') out.awaiting.push(m);
      else out.pending.push(m);
    });
    return out;
  }, [matches]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categorized[tab].filter(
      (m) =>
        !q ||
        m.player1Name.toLowerCase().includes(q) ||
        m.player2Name.toLowerCase().includes(q) ||
        m.tournamentName.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q)
    );
  }, [categorized, tab, search]);

  async function runVerify() {
    if (!activeMatch || !userProfile) return;
    setBusy(true);
    try {
      const { isCorrection } = await verifyOrCorrectMatchResult({
        matchId: activeMatch.id,
        finalPlayerAScore: Number(scoreA),
        finalPlayerBScore: Number(scoreB),
        penaltyWinnerId: Number(scoreA) === Number(scoreB) ? penWinner || null : null,
        verificationReason: reason,
        reviewer: userProfile,
        isAdminActor: isAdmin,
      });
      addToast(
        isCorrection
          ? 'Official correction saved and standings recalculated.'
          : 'Match verified and standings updated exactly once.',
        'success'
      );
      setActiveMatch(null);
      await loadMatches();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Verification failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runReject() {
    if (!activeMatch || !userProfile) return;
    setBusy(true);
    try {
      await rejectMatchReport({
        matchId: activeMatch.id,
        reason,
        reviewer: userProfile,
        isAdminActor: isAdmin,
      });
      addToast('Report rejected. Submissions kept permanently in audit history.', 'info');
      setActiveMatch(null);
      await loadMatches();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Rejection failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runRequestEvidence() {
    if (!activeMatch || !userProfile) return;
    setBusy(true);
    try {
      await requestDisputeEvidence({
        match: activeMatch,
        organizer: userProfile,
        prompt: evidencePrompt,
        isAdminActor: isAdmin,
      });
      addToast('Evidence / clarification request sent to both players.', 'success');
      await loadDetail(activeMatch);
      await loadMatches();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Request failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runResubmit() {
    if (!activeMatch || !userProfile) return;
    const ids =
      resubmitTarget === 'playerA'
        ? [activeMatch.player1Id]
        : resubmitTarget === 'playerB'
          ? [activeMatch.player2Id]
          : [activeMatch.player1Id, activeMatch.player2Id];
    setBusy(true);
    try {
      const next = await authorizeControlledResubmission({
        match: activeMatch,
        organizer: userProfile,
        playerIds: ids.filter((x): x is string => Boolean(x)),
        reason,
        isAdminActor: isAdmin,
      });
      addToast(`Resubmission round v${next} unlocked.`, 'success');
      await loadDetail(activeMatch);
      await loadMatches();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not authorize resubmission.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runReopen(status: 'Disputed' | 'Under Organizer Review') {
    if (!activeMatch || !userProfile) return;
    setBusy(true);
    try {
      await updateMatchReviewStatus({
        match: activeMatch,
        organizer: userProfile,
        nextStatus: status,
        reason: reason || `Moved to ${status}.`,
        isAdminActor: isAdmin,
      });
      addToast(`Match moved to ${status}.`, 'info');
      await loadDetail(activeMatch);
      await loadMatches();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Status update failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Spinner text="Loading verification & dispute queues..." />;

  if (tournaments.length === 0) {
    return (
      <EmptyState
        icon={ClipboardCheck}
        title="Organizer Access Only"
        description="You do not manage any tournaments yet. Create a tournament to access the match verification and dispute resolution centre."
        action={
          <Link to="/create-tournament" className="px-5 py-2.5 rounded-xl btn-glass-primary text-sm font-bold">
            Create Tournament
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-2xl p-6 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#22d3ee] uppercase tracking-wider">
            Organizer &amp; Admin Integrity Console
          </p>
          <h1 className="font-display italic text-4xl font-extrabold uppercase text-white mt-1">
            Match Verification &amp; Disputes
          </h1>
          <p className="text-sm text-slate-300 mt-1">
            Review independent player submissions, resolve conflicts with mandatory reasons, and keep standings audited.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Filter by tournament"
            value={selectedTournamentId}
            onChange={(e) => setSelectedTournamentId(e.target.value)}
            className="glass-input rounded-xl px-3.5 py-2.5 text-sm text-white"
          >
            <option value="all">All Managed Tournaments ({tournaments.length})</option>
            {tournaments.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadMatches()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl btn-glass-secondary text-xs font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {/* Queue Tabs */}
      <div className="flex flex-wrap gap-2">
        {QUEUE_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all border ${
              tab === t.key
                ? 'btn-glass-primary border-transparent'
                : 'bg-white/[0.06] border-white/[0.14] text-slate-200 hover:bg-white/[0.1]'
            }`}
          >
            {t.label}{' '}
            <span className="ml-1 font-mono opacity-85">({categorized[t.key].length})</span>
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search player, tournament, or match ID..."
          className="glass-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm text-white"
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title="Queue Clear"
          description="No matches currently sit in this verification queue."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((m) => {
            const rs = deriveDisplayResultStatus(m);
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setActiveMatch(m)}
                className="text-left glass-card rounded-2xl p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-[#22d3ee] font-semibold truncate">{m.tournamentName}</span>
                  <StatusText status={rs} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-white truncate flex-1">{m.player1Name}</span>
                  <span className="px-3 py-1 rounded-lg bg-white/[0.08] font-mono text-sm font-bold text-white tabular-nums">
                    {m.status === 'Completed' && m.player1Score !== null && m.player2Score !== null
                      ? `${m.player1Score} – ${m.player2Score}`
                      : 'REVIEW'}
                  </span>
                  <span className="font-semibold text-white truncate flex-1 text-right">
                    {m.player2Name}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-400 border-t border-white/[0.1] pt-2.5">
                  <span>{m.round}</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock className="w-3.5 h-3.5" />
                    {m.reportingDeadline ? `Due ${formatDate(m.reportingDeadline)}` : formatDate(m.scheduledDate)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Detailed Match Review & Dispute Resolution Modal */}
      <Modal
        open={Boolean(activeMatch)}
        onClose={() => setActiveMatch(null)}
        title={activeMatch ? `${activeMatch.player1Name} vs ${activeMatch.player2Name}` : 'Review Match'}
      >
        {detailLoading || !activeMatch ? (
          <Spinner text="Loading submissions & audit history..." />
        ) : (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-400 font-mono">
                {activeMatch.tournamentName} · ID {activeMatch.id.slice(0, 10)}
              </span>
              <StatusText status={deriveDisplayResultStatus(activeMatch)} />
            </div>

            {/* Side-by-side Submissions */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(['playerA', 'playerB'] as const).map((slotKey) => {
                const slotSubs = subs.filter((s) => s.playerSlot === slotKey);
                const latest = slotSubs[0];
                const label = slotKey === 'playerA' ? activeMatch.player1Name : activeMatch.player2Name;
                return (
                  <div key={slotKey} className="rounded-xl border border-white/[0.12] bg-white/[0.05] p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">{label}</span>
                      {latest && <span className="font-mono text-[#22d3ee]">v{latest.submissionVersion}</span>}
                    </div>
                    {latest ? (
                      <>
                        <p className="font-display text-2xl font-bold text-white tabular-nums">
                          {latest.playerAScore} – {latest.playerBScore}
                        </p>
                        <p className="text-[11px] text-slate-400">{formatDateTime(latest.submittedAt)}</p>
                        {latest.notes && <p className="text-xs text-slate-300">Note: {latest.notes}</p>}
                        {latest.evidenceUrl && isValidEvidenceUrl(latest.evidenceUrl) && (
                          <a
                            href={latest.evidenceUrl}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="inline-flex items-center gap-1 text-xs text-[#22d3ee] hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" /> Evidence link
                          </a>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-slate-400">No submission recorded.</p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Dispute info */}
            {dispute && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3.5 space-y-2 text-xs">
                <p className="font-semibold text-red-300 inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" /> Dispute: {dispute.reason}
                </p>
                {dispute.playerAExplanation && (
                  <p className="text-slate-200">
                    <strong>{activeMatch.player1Name}:</strong> {dispute.playerAExplanation.text}
                  </p>
                )}
                {dispute.playerBExplanation && (
                  <p className="text-slate-200">
                    <strong>{activeMatch.player2Name}:</strong> {dispute.playerBExplanation.text}
                  </p>
                )}
                {dispute.evidenceRequest && (
                  <p className="text-orange-200">
                    <strong>Requested evidence:</strong> {dispute.evidenceRequest}
                  </p>
                )}
              </div>
            )}

            {/* Official Decision Score & Mandatory Reason */}
            <div className="space-y-3 pt-3 border-t border-white/[0.12]">
              <p className="text-xs font-semibold text-white uppercase tracking-wider">
                Official Decision &amp; Mandatory Reason
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">{activeMatch.player1Name} (A)</label>
                  <input
                    type="number"
                    min={0}
                    max={99}
                    value={scoreA}
                    onChange={(e) => setScoreA(Number(e.target.value))}
                    className="glass-input w-full rounded-xl px-3 py-2 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">{activeMatch.player2Name} (B)</label>
                  <input
                    type="number"
                    min={0}
                    max={99}
                    value={scoreB}
                    onChange={(e) => setScoreB(Number(e.target.value))}
                    className="glass-input w-full rounded-xl px-3 py-2 text-white font-mono"
                  />
                </div>
              </div>

              {activeMatch.stage === 'knockout' && Number(scoreA) === Number(scoreB) && (
                <select
                  value={penWinner}
                  onChange={(e) => setPenWinner(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="">Select Penalty Shootout Winner *</option>
                  {activeMatch.player1Id && <option value={activeMatch.player1Id}>{activeMatch.player1Name}</option>}
                  {activeMatch.player2Id && <option value={activeMatch.player2Id}>{activeMatch.player2Name}</option>}
                </select>
              )}

              <textarea
                rows={2}
                maxLength={600}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Required reason for verifying, correcting, rejecting, or unlocking resubmission..."
                className="glass-input w-full rounded-xl p-2.5 text-xs text-white"
              />

              <div className="flex flex-wrap gap-2">
                <button
                  disabled={busy}
                  type="button"
                  onClick={() => void runVerify()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {activeMatch.status === 'Completed' ? 'Save Official Correction' : 'Verify & Publish'}
                </button>
                {activeMatch.status !== 'Completed' && (
                  <>
                    <button
                      disabled={busy}
                      type="button"
                      onClick={() => void runReject()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-500/40 bg-red-500/10 text-red-300 text-xs font-semibold"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                    <button
                      disabled={busy}
                      type="button"
                      onClick={() => void runReopen('Disputed')}
                      className="px-3 py-2 rounded-xl btn-glass-secondary text-xs font-semibold"
                    >
                      Reopen Dispute
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Clarification & Resubmission */}
            {activeMatch.status !== 'Completed' && (
              <div className="space-y-3 pt-3 border-t border-white/[0.12]">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={evidencePrompt}
                    onChange={(e) => setEvidencePrompt(e.target.value)}
                    placeholder="Ask players for clarification or evidence link..."
                    className="glass-input flex-1 rounded-xl px-3 py-2 text-xs text-white"
                  />
                  <button
                    disabled={busy}
                    type="button"
                    onClick={() => void runRequestEvidence()}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-orange-400/40 bg-orange-500/10 text-orange-200 text-xs font-semibold whitespace-nowrap"
                  >
                    <MessageSquareWarning className="w-3.5 h-3.5" /> Ask Players
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={resubmitTarget}
                    onChange={(e) => setResubmitTarget(e.target.value as 'both' | 'playerA' | 'playerB')}
                    className="glass-input rounded-xl px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="both">Both Players</option>
                    <option value="playerA">{activeMatch.player1Name} only</option>
                    <option value="playerB">{activeMatch.player2Name} only</option>
                  </select>
                  <button
                    disabled={busy}
                    type="button"
                    onClick={() => void runResubmit()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl btn-glass-secondary text-xs font-semibold"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Authorize Resubmission (Uses Reason Above)
                  </button>
                </div>
              </div>
            )}

            {/* Verification Record Summary */}
            {verification && (
              <div className="rounded-xl border border-[#22c55e]/30 bg-[#22c55e]/10 p-3 text-xs text-emerald-100">
                Last decision: <strong>{verification.verificationStatus}</strong> (Rev #{verification.revision}) by{' '}
                {verification.verifiedByName} — {verification.verificationReason}
              </div>
            )}

            {/* Audit History */}
            {logs.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-white/[0.12]">
                <p className="text-xs font-semibold text-white inline-flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-[#a78bfa]" /> Immutable Audit Log ({logs.length})
                </p>
                <div className="max-h-48 overflow-y-auto divide-y divide-white/[0.08] pr-1">
                  {logs.map((l) => (
                    <div key={l.id} className="py-2 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="font-semibold text-white">{l.action.replace(/_/g, ' ')}</span>
                        <span className="text-[11px] text-slate-400 tabular-nums">{formatDateTime(l.createdAt)}</span>
                      </div>
                      <p className="text-slate-300">{l.details}</p>
                      {l.reason && <p className="text-[11px] text-slate-400">Reason: {l.reason}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <Link
                to={`/matches/${activeMatch.id}`}
                className="text-xs font-semibold text-[#22d3ee] hover:underline"
              >
                Open full match page →
              </Link>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
