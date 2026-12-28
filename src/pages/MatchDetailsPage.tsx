import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  History,
  Link2,
  Lock,
  MessageSquareWarning,
  RefreshCw,
  Send,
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
  generateOrRefreshMatchCode,
  getTournamentById,
} from '../services/dbService';
import {
  authorizeControlledResubmission,
  fetchMatchAuditLogs,
  fetchMatchDispute,
  fetchMatchSubmissions,
  fetchMatchVerification,
  rejectMatchReport,
  requestDisputeEvidence,
  submitDisputeExplanation,
  updateMatchReportingDeadline,
  updateMatchReviewStatus,
  verifyOrCorrectMatchResult,
} from '../services/matchResultService';
import { formatDate, formatDateTime, getTimestampSeconds } from '../utils/constants';
import {
  deriveDisplayResultStatus,
  getPlayerSlot,
  getSubmissionDocId,
  isValidEvidenceUrl,
} from '../utils/matchVerification';
import { Avatar, EmptyState, Modal, Spinner, StatusText } from '../components/UI';
import MatchChatPanel from '../components/MatchChatPanel';

function SafeExternalLink({ url, label }: { url: string; label?: string }) {
  if (!url || !isValidEvidenceUrl(url)) return null;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#22d3ee] hover:underline break-all"
    >
      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
      <span>{label || 'Open External Reference (HTTPS)'}</span>
    </a>
  );
}

export default function MatchDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { currentUser, userProfile, isAdmin } = useAuth();
  const { addToast } = useToast();

  const [match, setMatch] = useState<Match | null>(null);
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [submissions, setSubmissions] = useState<MatchSubmission[]>([]);
  const [dispute, setDispute] = useState<MatchDispute | null>(null);
  const [verification, setVerification] = useState<MatchVerificationRecord | null>(null);
  const [auditLogs, setAuditLogs] = useState<MatchAuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [copiedCode, setCopiedCode] = useState(false);
  const [updatingCode, setUpdatingCode] = useState(false);

  // Player explanation state
  const [explanationText, setExplanationText] = useState('');
  const [explanationUrl, setExplanationUrl] = useState('');

  // Organizer modals
  const [verifyModal, setVerifyModal] = useState(false);
  const [finalScoreA, setFinalScoreA] = useState(0);
  const [finalScoreB, setFinalScoreB] = useState(0);
  const [finalPenWinner, setFinalPenWinner] = useState('');
  const [decisionReason, setDecisionReason] = useState('');

  const [rejectModal, setRejectModal] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  const [evidenceModal, setEvidenceModal] = useState(false);
  const [evidencePrompt, setEvidencePrompt] = useState('');

  const [resubmitModal, setResubmitModal] = useState(false);
  const [resubmitReason, setResubmitReason] = useState('');
  const [resubmitTarget, setResubmitTarget] = useState<'both' | 'playerA' | 'playerB'>('both');

  const [deadlineInput, setDeadlineInput] = useState('');

  const loadData = useCallback(async () => {
    if (!id || !currentUser) return;
    setLoading(true);
    try {
      const mSnap = await getDoc(doc(db, 'matches', id));
      if (!mSnap.exists()) {
        setMatch(null);
        return;
      }
      const mData = { id: mSnap.id, ...(mSnap.data() as Omit<Match, 'id'>) };
      setMatch(mData);
      setDeadlineInput(mData.reportingDeadline || '');

      const tData = await getTournamentById(mData.tournamentId);
      setTournament(tData);

      const isOrg = Boolean(tData?.creatorId === currentUser.uid || isAdmin);
      const isParticipant = [mData.player1Id, mData.player2Id].includes(currentUser.uid);

      if (isParticipant || isOrg) {
        const [subs, dData, vData, logs] = await Promise.all([
          fetchMatchSubmissions(mData.id, currentUser.uid, isAdmin).catch(() => []),
          fetchMatchDispute(mData.id).catch(() => null),
          fetchMatchVerification(mData.id).catch(() => null),
          fetchMatchAuditLogs(mData.id, currentUser.uid, isAdmin).catch(() => []),
        ]);

        subs.sort(
          (a, b) =>
            b.submissionVersion - a.submissionVersion ||
            getTimestampSeconds(b.submittedAt) - getTimestampSeconds(a.submittedAt)
        );
        logs.sort((a, b) => getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt));

        setSubmissions(subs);
        setDispute(dData);
        setVerification(vData);
        setAuditLogs(logs);

        setFinalScoreA(mData.player1Score ?? subs[0]?.playerAScore ?? 0);
        setFinalScoreB(mData.player2Score ?? subs[0]?.playerBScore ?? 0);
        setFinalPenWinner(mData.penaltyWinnerId || '');
      } else {
        setSubmissions([]);
        setDispute(null);
        setVerification(null);
        setAuditLogs([]);
      }
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Failed to load match.', 'error');
    } finally {
      setLoading(false);
    }
  }, [id, currentUser, isAdmin, addToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!id || !currentUser) return;
    const unsub = onSnapshot(
      doc(db, 'matches', id),
      (snap) => {
        if (snap.exists()) {
          setMatch({ id: snap.id, ...(snap.data() as Omit<Match, 'id'>) });
        }
      },
      (err) => console.error('Match live sync error:', err)
    );
    return unsub;
  }, [id, currentUser]);

  if (loading) return <Spinner text="Loading match details..." />;
  if (!match) return <EmptyState title="Match Not Found" description="This match does not exist." />;

  const slot = currentUser ? getPlayerSlot(match, currentUser.uid) : null;
  const isPlayer = Boolean(slot);
  const isTournamentAdmin = Boolean(
    currentUser && (tournament?.creatorId === currentUser.uid || isAdmin)
  );
  const isVerified = match.status === 'Completed' || match.resultStatus === 'Verified';
  const displayResultStatus = deriveDisplayResultStatus(match);
  const activeRound = Math.max(1, Number(match.submissionRound || 1));

  const mySub = currentUser
    ? submissions.find((s) => s.submissionId === getSubmissionDocId(match.id, currentUser.uid, activeRound))
    : undefined;
  const oppId = slot === 'playerA' ? match.player2Id : slot === 'playerB' ? match.player1Id : null;
  const oppSub = oppId
    ? submissions.find((s) => s.submissionId === getSubmissionDocId(match.id, oppId, activeRound))
    : undefined;

  const canViewOpponentScore =
    isTournamentAdmin || isVerified || Boolean(mySub && oppSub) || displayResultStatus === 'Disputed';

  const canSubmitResult = Boolean(
    isPlayer &&
      !isVerified &&
      !mySub &&
      match.player1Id &&
      match.player2Id &&
      tournament?.status === 'Ongoing'
  );

  const canViewRoomCode = Boolean(
    (isPlayer || isTournamentAdmin) &&
      match.player1Id &&
      match.player2Id &&
      !match.isBye &&
      !isVerified
  );

  const playerASubs = submissions.filter((s) => s.playerSlot === 'playerA');
  const playerBSubs = submissions.filter((s) => s.playerSlot === 'playerB');

  async function handleCopyCode() {
    if (!match?.dlsRoomCode) return;
    try {
      await navigator.clipboard.writeText(match.dlsRoomCode);
      setCopiedCode(true);
      addToast('5-letter DLS code copied.', 'success');
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      addToast(`Code: ${match.dlsRoomCode}`, 'info');
    }
  }

  async function handleRefreshCode() {
    if (!match || !currentUser) return;
    setUpdatingCode(true);
    try {
      const code = await generateOrRefreshMatchCode(match, currentUser.uid);
      addToast(`New 5-letter DLS match code set: ${code}`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not update match code.', 'error');
    } finally {
      setUpdatingCode(false);
    }
  }

  async function handleStartMatch() {
    if (!match) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, 'matches', match.id), {
        status: 'In Progress',
        updatedAt: serverTimestamp(),
      });
      addToast('Match marked as In Progress.', 'info');
      await loadData();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not update match status.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitExplanation(e: React.FormEvent) {
    e.preventDefault();
    if (!match || !userProfile) return;
    setBusy(true);
    try {
      await submitDisputeExplanation({
        match,
        user: userProfile,
        text: explanationText,
        evidenceUrl: explanationUrl,
      });
      addToast('Explanation added to the dispute dossier.', 'success');
      setExplanationText('');
      setExplanationUrl('');
      await loadData();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not submit explanation.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOrCorrect(e: React.FormEvent) {
    e.preventDefault();
    if (!match || !userProfile) return;
    setBusy(true);
    try {
      const { isCorrection } = await verifyOrCorrectMatchResult({
        matchId: match.id,
        finalPlayerAScore: Number(finalScoreA),
        finalPlayerBScore: Number(finalScoreB),
        penaltyWinnerId: Number(finalScoreA) === Number(finalScoreB) ? finalPenWinner || null : null,
        verificationReason: decisionReason,
        reviewer: userProfile,
        isAdminActor: isAdmin,
      });
      addToast(
        isCorrection
          ? 'Official score corrected and standings recalculated safely.'
          : 'Result verified! Standings updated exactly once.',
        'success'
      );
      setVerifyModal(false);
      setDecisionReason('');
      await loadData();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Verification failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleReject(e: React.FormEvent) {
    e.preventDefault();
    if (!match || !userProfile) return;
    setBusy(true);
    try {
      await rejectMatchReport({
        matchId: match.id,
        reason: rejectReason,
        reviewer: userProfile,
        isAdminActor: isAdmin,
      });
      addToast('Report rejected. Previous submissions archived.', 'info');
      setRejectModal(false);
      setRejectReason('');
      await loadData();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Rejection failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestEvidence(e: React.FormEvent) {
    e.preventDefault();
    if (!match || !userProfile) return;
    setBusy(true);
    try {
      await requestDisputeEvidence({
        match,
        organizer: userProfile,
        prompt: evidencePrompt,
        isAdminActor: isAdmin,
      });
      addToast('Clarification request sent to both players.', 'success');
      setEvidenceModal(false);
      setEvidencePrompt('');
      await loadData();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Request failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleAuthorizeResubmission(e: React.FormEvent) {
    e.preventDefault();
    if (!match || !userProfile) return;
    const ids =
      resubmitTarget === 'playerA'
        ? [match.player1Id]
        : resubmitTarget === 'playerB'
          ? [match.player2Id]
          : [match.player1Id, match.player2Id];
    setBusy(true);
    try {
      const nextRound = await authorizeControlledResubmission({
        match,
        organizer: userProfile,
        playerIds: ids.filter((x): x is string => Boolean(x)),
        reason: resubmitReason,
        isAdminActor: isAdmin,
      });
      addToast(`Controlled resubmission v${nextRound} unlocked.`, 'success');
      setResubmitModal(false);
      setResubmitReason('');
      await loadData();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not unlock resubmission.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveDeadline() {
    if (!match || !userProfile) return;
    setBusy(true);
    try {
      await updateMatchReportingDeadline({
        match,
        deadline: deadlineInput,
        reviewer: userProfile,
        isAdminActor: isAdmin,
      });
      addToast('Reporting deadline saved.', 'success');
      await loadData();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not update deadline.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleReopenReview() {
    if (!match || !userProfile) return;
    setBusy(true);
    try {
      await updateMatchReviewStatus({
        match,
        organizer: userProfile,
        nextStatus: 'Under Organizer Review',
        reason: 'Opened in organizer review console.',
        isAdminActor: isAdmin,
      });
      addToast('Marked Under Organizer Review.', 'info');
      await loadData();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not update review status.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Main Scoreboard Header */}
      <div className="glass-panel rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/[0.14]">
          <div>
            <Link
              to={`/tournaments/${match.tournamentId}`}
              className="text-xs font-semibold text-[#22d3ee] hover:underline"
            >
              {match.tournamentName}
            </Link>
            <h1 className="font-display italic text-3xl font-extrabold uppercase text-white mt-0.5">
              {match.round}
            </h1>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 tabular-nums mt-1">
              <span className="font-mono">Match ID: {match.id.slice(0, 12)}</span>
              <span>·</span>
              <span>Scheduled: {formatDate(match.scheduledDate)}</span>
              {match.reportingDeadline && (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 text-[#f5b82e]">
                    <Calendar className="w-3.5 h-3.5" /> Deadline: {formatDate(match.reportingDeadline)}
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <StatusText status={displayResultStatus} />
            {isVerified && (
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#22c55e]">
                <Lock className="w-3 h-3" /> Official &amp; Locked
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 items-center gap-4 py-3">
          <div className="flex flex-col items-center text-center gap-2.5">
            <Avatar src={match.player1Avatar} name={match.player1Name} size="lg" />
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400">Player A</p>
              <Link
                to={match.player1Id ? `/profile/${match.player1Id}` : '#'}
                className="font-semibold text-white hover:text-[#22d3ee]"
              >
                {match.player1Name}
              </Link>
            </div>
          </div>

          <div className="text-center">
            <div className="inline-block px-5 py-3 rounded-2xl bg-white/[0.08] border border-white/[0.15] font-display text-4xl sm:text-5xl font-bold text-white tabular-nums">
              {isVerified && match.player1Score !== null && match.player2Score !== null
                ? `${match.player1Score} – ${match.player2Score}`
                : 'VS'}
            </div>
            {!isVerified && (
              <p className="text-[11px] text-slate-400 mt-2">
                Score publishes only after verification
              </p>
            )}
            {match.winnerName && isVerified && (
              <p className="text-xs text-[#22c55e] mt-2 font-semibold">
                Winner: {match.winnerName}
              </p>
            )}
          </div>

          <div className="flex flex-col items-center text-center gap-2.5">
            <Avatar src={match.player2Avatar} name={match.player2Name} size="lg" />
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-400">Player B</p>
              <Link
                to={match.player2Id ? `/profile/${match.player2Id}` : '#'}
                className="font-semibold text-white hover:text-[#22d3ee]"
              >
                {match.player2Name}
              </Link>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap justify-center gap-3 pt-4 border-t border-white/[0.14]">
          {isPlayer && match.status === 'Upcoming' && tournament?.status === 'Ongoing' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStartMatch()}
              className="px-4 py-2.5 rounded-xl btn-glass-secondary text-sm font-semibold"
            >
              Mark In Progress
            </button>
          )}
          {canSubmitResult && (
            <Link
              to={`/matches/${match.id}/submit`}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl btn-glass-primary font-bold text-sm"
            >
              <Send className="w-4 h-4" />
              {oppSub ? 'Submit Independent Score to Confirm' : 'Submit Match Score'}
            </Link>
          )}
          {isTournamentAdmin && (
            <Link
              to={`/verification?match=${match.id}`}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#22d3ee]/40 bg-[#22d3ee]/10 text-[#22d3ee] hover:bg-[#22d3ee]/20 text-sm font-semibold"
            >
              <ClipboardCheck className="w-4 h-4" /> Open in Verification Centre
            </Link>
          )}
        </div>
      </div>

      {/* DLS Friend Match Code */}
      {canViewRoomCode && (
        <div className="glass-panel rounded-2xl border-[#f5b82e]/35 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#f5b82e]">DLS Friend Match Code</p>
            <h2 className="font-display text-2xl font-bold text-white">Connect Inside DLS</h2>
            <p className="text-sm text-slate-300">
              Enter this 5-letter code inside Dream League Soccer Live Friend Match.
            </p>
          </div>
          <div className="flex flex-col sm:items-end gap-3 shrink-0">
            {match.dlsRoomCode ? (
              <div className="px-5 py-3 rounded-xl bg-white/[0.08] border border-[#f5b82e]/35 font-mono text-3xl font-bold tracking-[0.28em] text-[#f5b82e] tabular-nums">
                {match.dlsRoomCode}
              </div>
            ) : (
              <p className="text-sm text-slate-400">No code generated yet.</p>
            )}
            <div className="flex items-center gap-2">
              {match.dlsRoomCode && (
                <button
                  type="button"
                  onClick={() => void handleCopyCode()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#f5b82e] text-[#050814] text-xs font-bold"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedCode ? 'Copied' : 'Copy Code'}
                </button>
              )}
              <button
                type="button"
                disabled={updatingCode}
                onClick={() => void handleRefreshCode()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl btn-glass-secondary text-xs font-semibold"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${updatingCode ? 'animate-spin' : ''}`} />
                {match.dlsRoomCode ? 'New Code' : 'Generate Code'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Opponent Chat */}
      {(isPlayer || isTournamentAdmin) && match.player1Id && match.player2Id && !match.isBye && (
        <MatchChatPanel match={match} creatorId={tournament?.creatorId} />
      )}

      {/* Double Confirmation Comparison Panel (Players & Organizer only) */}
      {(isPlayer || isTournamentAdmin) && (
        <div className="glass-panel rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.14]">
            <div>
              <h2 className="font-display italic text-2xl font-bold uppercase text-white">
                Double Confirmation Submissions
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Immutable per-player submissions (Round v{activeRound}). Players never overwrite each other.
              </p>
            </div>
            <StatusText status={displayResultStatus} />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              { title: `${match.player1Name} (Player A)`, subs: playerASubs, playerId: match.player1Id },
              { title: `${match.player2Name} (Player B)`, subs: playerBSubs, playerId: match.player2Id },
            ].map((side) => {
              const latest = side.subs[0];
              const isMine = currentUser?.uid === side.playerId;
              const hideScore = !isMine && !canViewOpponentScore && Boolean(latest);
              return (
                <div
                  key={side.title}
                  className="rounded-xl border border-white/[0.14] bg-white/[0.05] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-white">{side.title}</span>
                    {latest ? (
                      <span className="text-[11px] font-mono text-[#22d3ee]">
                        v{latest.submissionVersion}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-400">Not submitted</span>
                    )}
                  </div>

                  {!latest ? (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      Waiting for player submission.
                    </p>
                  ) : hideScore ? (
                    <div className="rounded-lg border border-dashed border-[#f5b82e]/35 bg-[#f5b82e]/10 p-4 text-center">
                      <p className="text-xs font-semibold text-[#f5b82e]">Score Hidden Until You Submit</p>
                      <p className="text-[11px] text-slate-300 mt-1">
                        Submitted {formatDateTime(latest.submittedAt)}. Enter your own independent score to compare.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="rounded-lg bg-white/[0.07] border border-white/[0.12] px-3 py-2.5 flex items-center justify-between">
                        <span className="text-xs text-slate-400 truncate max-w-[34%]">
                          {match.player1Name}
                        </span>
                        <span className="font-display text-2xl font-bold text-white tabular-nums">
                          {latest.playerAScore} – {latest.playerBScore}
                        </span>
                        <span className="text-xs text-slate-400 truncate max-w-[34%] text-right">
                          {match.player2Name}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        Submitted: {formatDateTime(latest.submittedAt)} ·{' '}
                        {latest.entryMethod === 'screenshot_scan' ? 'Screenshot scan' : 'Manual'}
                      </p>
                      {latest.notes && (
                        <p className="text-xs text-slate-300 border-t border-white/[0.1] pt-2">
                          Note: {latest.notes}
                        </p>
                      )}
                      {latest.evidenceUrl && <SafeExternalLink url={latest.evidenceUrl} />}
                      {side.subs.length > 1 && (
                        <details className="text-[11px] text-slate-400 pt-1">
                          <summary className="cursor-pointer hover:text-white">
                            Archived earlier submissions ({side.subs.length - 1})
                          </summary>
                          <div className="mt-2 space-y-1">
                            {side.subs.slice(1).map((old) => (
                              <p key={old.id} className="font-mono">
                                v{old.submissionVersion}: {old.playerAScore} – {old.playerBScore} ({formatDateTime(old.submittedAt)})
                              </p>
                            ))}
                          </div>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Organizer Actions Toolbar */}
          {isTournamentAdmin && (
            <div className="pt-4 border-t border-white/[0.14] space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setDecisionReason('');
                    setVerifyModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {isVerified ? 'Issue Official Correction' : 'Verify & Publish Result'}
                </button>
                {!isVerified && (
                  <>
                    <button
                      type="button"
                      onClick={() => setEvidenceModal(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-orange-400/40 bg-orange-500/10 text-orange-200 text-xs font-semibold"
                    >
                      <MessageSquareWarning className="w-3.5 h-3.5" /> Request Evidence
                    </button>
                    <button
                      type="button"
                      onClick={() => setResubmitModal(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl btn-glass-secondary text-xs font-semibold"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Authorize Resubmission
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReopenReview()}
                      className="px-3.5 py-2 rounded-xl border border-[#a78bfa]/40 bg-[#a78bfa]/10 text-[#a78bfa] text-xs font-semibold"
                    >
                      Mark Under Review
                    </button>
                    <button
                      type="button"
                      onClick={() => setRejectModal(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-500/40 bg-red-500/10 text-red-300 text-xs font-semibold"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Reject Report
                    </button>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <label className="text-xs text-slate-400">Reporting Deadline:</label>
                <input
                  type="date"
                  value={deadlineInput}
                  onChange={(e) => setDeadlineInput(e.target.value)}
                  className="glass-input rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveDeadline()}
                  className="px-3 py-1.5 rounded-lg btn-glass-secondary text-xs font-semibold"
                >
                  Save Deadline
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Official Verification Record */}
      {verification && (isPlayer || isTournamentAdmin) && (
        <div className="glass-panel rounded-2xl border-[#22c55e]/35 p-6 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display italic text-xl font-bold uppercase text-[#22c55e] inline-flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5" /> Official Verification Record (Rev #{verification.revision})
            </h2>
            <span className="text-xs text-slate-400 tabular-nums">
              {formatDateTime(verification.verifiedAt)}
            </span>
          </div>
          <p className="text-sm text-white">
            Status: <strong>{verification.verificationStatus}</strong> · Final Score:{' '}
            <strong className="font-mono text-[#22c55e]">
              {verification.verificationStatus === 'Rejected'
                ? 'Rejected (no score published)'
                : `${verification.finalPlayerAScore} – ${verification.finalPlayerBScore}`}
            </strong>
            {verification.previousScore ? ` (previous: ${verification.previousScore})` : ''}
          </p>
          <p className="text-xs text-slate-300">
            Verified by <strong>{verification.verifiedByName}</strong> — Reason:{' '}
            {verification.verificationReason}
          </p>
        </div>
      )}

      {/* Dispute Dossier & Player Explanations */}
      {dispute && (isPlayer || isTournamentAdmin) && (
        <div className="glass-panel rounded-2xl border-red-500/35 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display italic text-2xl font-bold uppercase text-red-300 inline-flex items-center gap-2">
              <AlertTriangle className="w-5 h-5" /> Dispute Resolution Dossier
            </h2>
            <StatusText status={dispute.status} />
          </div>
          <p className="text-sm text-red-100/90">{dispute.reason}</p>
          {dispute.evidenceRequest && (
            <div className="rounded-xl border border-orange-400/35 bg-orange-500/10 p-3 text-xs text-orange-100">
              <strong className="block mb-0.5 text-orange-300">Organizer Request:</strong>
              {dispute.evidenceRequest}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              { label: `${match.player1Name} (Player A)`, exp: dispute.playerAExplanation },
              { label: `${match.player2Name} (Player B)`, exp: dispute.playerBExplanation },
            ].map((item) => (
              <div key={item.label} className="rounded-xl border border-white/[0.12] bg-white/[0.04] p-4 space-y-1.5">
                <p className="text-xs font-semibold text-white">{item.label}</p>
                {item.exp ? (
                  <>
                    <p className="text-xs text-slate-200 leading-relaxed">{item.exp.text}</p>
                    {item.exp.evidenceUrl && <SafeExternalLink url={item.exp.evidenceUrl} />}
                    <p className="text-[11px] text-slate-400 tabular-nums">
                      {formatDateTime(item.exp.submittedAt)}
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-slate-400">No explanation submitted yet.</p>
                )}
              </div>
            ))}
          </div>

          {isPlayer && !isVerified && (
            <form onSubmit={handleSubmitExplanation} className="space-y-3 pt-3 border-t border-white/[0.12]">
              <p className="text-xs font-semibold text-white">Submit Your Explanation / Evidence Link</p>
              <textarea
                required
                rows={2}
                maxLength={800}
                value={explanationText}
                onChange={(e) => setExplanationText(e.target.value)}
                placeholder="Explain the actual match events, full-time score, or penalty shootout..."
                className="glass-input w-full rounded-xl p-3 text-xs text-white"
              />
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                  <input
                    type="url"
                    maxLength={500}
                    value={explanationUrl}
                    onChange={(e) => setExplanationUrl(e.target.value)}
                    placeholder="Optional https:// evidence link (not auto-embedded)"
                    className="glass-input w-full rounded-xl pl-8 pr-3 py-2 text-xs text-white"
                  />
                </div>
                <button
                  disabled={busy}
                  type="submit"
                  className="px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold whitespace-nowrap"
                >
                  Save Explanation
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Immutable Audit Log */}
      {auditLogs.length > 0 && (isPlayer || isTournamentAdmin) && (
        <div className="glass-panel rounded-2xl p-6 space-y-4">
          <h2 className="font-display italic text-2xl font-bold uppercase text-white inline-flex items-center gap-2">
            <History className="w-5 h-5 text-[#a78bfa]" /> Immutable Audit History
          </h2>
          <div className="divide-y divide-white/[0.1]">
            {auditLogs.map((log) => (
              <div key={log.id} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-white">
                    {log.action.replace(/_/g, ' ')}{' '}
                    <span className="text-[#22d3ee] font-normal">· {log.actorName} ({log.actorRole})</span>
                  </p>
                  <p className="text-xs text-slate-300">{log.details}</p>
                  {log.reason && <p className="text-[11px] text-slate-400">Reason: {log.reason}</p>}
                </div>
                <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                  {formatDateTime(log.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Organizer Modals */}
      <Modal
        open={verifyModal}
        onClose={() => setVerifyModal(false)}
        title={isVerified ? 'Issue Official Result Correction' : 'Verify & Publish Official Result'}
      >
        <form onSubmit={handleVerifyOrCorrect} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-300 mb-1">{match.player1Name} (A)</label>
              <input
                required
                type="number"
                min={0}
                max={99}
                value={finalScoreA}
                onChange={(e) => setFinalScoreA(Number(e.target.value))}
                className="glass-input w-full rounded-xl px-3 py-2 text-white font-mono text-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">{match.player2Name} (B)</label>
              <input
                required
                type="number"
                min={0}
                max={99}
                value={finalScoreB}
                onChange={(e) => setFinalScoreB(Number(e.target.value))}
                className="glass-input w-full rounded-xl px-3 py-2 text-white font-mono text-lg"
              />
            </div>
          </div>

          {match.stage === 'knockout' && Number(finalScoreA) === Number(finalScoreB) && (
            <div>
              <label className="block text-xs text-[#f5b82e] mb-1">Penalty Shootout Winner *</label>
              <select
                required
                value={finalPenWinner}
                onChange={(e) => setFinalPenWinner(e.target.value)}
                className="glass-input w-full rounded-xl px-3 py-2 text-sm text-white"
              >
                <option value="">Select Winner</option>
                {match.player1Id && <option value={match.player1Id}>{match.player1Name}</option>}
                {match.player2Id && <option value={match.player2Id}>{match.player2Name}</option>}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-300 mb-1">
              Mandatory Decision Reason *
            </label>
            <textarea
              required
              minLength={3}
              maxLength={600}
              rows={3}
              value={decisionReason}
              onChange={(e) => setDecisionReason(e.target.value)}
              placeholder="Explain why this score is verified or corrected (recorded permanently in audit log)..."
              className="glass-input w-full rounded-xl p-3 text-sm text-white"
            />
          </div>
          <button disabled={busy} type="submit" className="w-full py-2.5 rounded-xl btn-glass-primary font-bold text-sm">
            {isVerified ? 'Save Audited Correction' : 'Verify & Update Standings'}
          </button>
        </form>
      </Modal>

      <Modal open={rejectModal} onClose={() => setRejectModal(false)} title="Reject Match Report">
        <form onSubmit={handleReject} className="space-y-4">
          <p className="text-xs text-slate-300">
            Previous submissions remain archived permanently. A fresh submission round opens for players.
          </p>
          <textarea
            required
            minLength={3}
            maxLength={600}
            rows={3}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Mandatory reason for rejecting this report..."
            className="glass-input w-full rounded-xl p-3 text-sm text-white"
          />
          <button disabled={busy} type="submit" className="w-full py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-sm">
            Reject Report
          </button>
        </form>
      </Modal>

      <Modal open={evidenceModal} onClose={() => setEvidenceModal(false)} title="Request Player Evidence">
        <form onSubmit={handleRequestEvidence} className="space-y-4">
          <textarea
            required
            minLength={5}
            maxLength={500}
            rows={3}
            value={evidencePrompt}
            onChange={(e) => setEvidencePrompt(e.target.value)}
            placeholder="Ask both players for clarification, match reference, or an optional https:// screenshot link..."
            className="glass-input w-full rounded-xl p-3 text-sm text-white"
          />
          <button disabled={busy} type="submit" className="w-full py-2.5 rounded-xl btn-glass-primary font-bold text-sm">
            Send Request
          </button>
        </form>
      </Modal>

      <Modal open={resubmitModal} onClose={() => setResubmitModal(false)} title="Authorize Controlled Resubmission">
        <form onSubmit={handleAuthorizeResubmission} className="space-y-4">
          <select
            value={resubmitTarget}
            onChange={(e) => setResubmitTarget(e.target.value as 'both' | 'playerA' | 'playerB')}
            className="glass-input w-full rounded-xl px-3 py-2.5 text-sm text-white"
          >
            <option value="both">Both Players</option>
            <option value="playerA">{match.player1Name} (Player A) only</option>
            <option value="playerB">{match.player2Name} (Player B) only</option>
          </select>
          <textarea
            required
            minLength={3}
            maxLength={500}
            rows={2}
            value={resubmitReason}
            onChange={(e) => setResubmitReason(e.target.value)}
            placeholder="Reason for opening a new submission round..."
            className="glass-input w-full rounded-xl p-3 text-sm text-white"
          />
          <button disabled={busy} type="submit" className="w-full py-2.5 rounded-xl btn-glass-primary font-bold text-sm">
            Unlock Next Submission Version
          </button>
        </form>
      </Modal>
    </div>
  );
}
