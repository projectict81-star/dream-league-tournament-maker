import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Keyboard,
  Link2,
  Loader2,
  ScanLine,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { Match, MatchDispute } from '../types';
import {
  fetchMatchDispute,
  fetchMatchSubmissions,
  submitPlayerMatchScore,
} from '../services/matchResultService';
import { formatDate } from '../utils/constants';
import {
  getPlayerSlot,
  getSubmissionDocId,
  isValidEvidenceUrl,
  mapPerspectiveScore,
} from '../utils/matchVerification';
import { EmptyState, Spinner } from '../components/UI';

type EntryMode = 'manual' | 'screenshot_scan';

interface ScannedResult {
  player1Score: number;
  player2Score: number;
  penaltyDetected: boolean;
  penaltyWinnerSlot: 'player1' | 'player2' | 'unknown';
  confidence: 'high' | 'medium' | 'low';
  summary: string;
}

async function prepareImageForScan(file: File): Promise<{ base64: string; mimeType: string }> {
  const allowed = ['image/png', 'image/jpeg', 'image/webp'];
  const rawMime = allowed.includes(file.type) ? file.type : 'image/jpeg';

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxWidth = 1280;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Could not process screenshot image.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const outputMime = rawMime === 'image/png' ? 'image/png' : 'image/jpeg';
        const dataUrl = canvas.toDataURL(outputMime, 0.85);
        URL.revokeObjectURL(objectUrl);
        resolve({ base64: dataUrl, mimeType: outputMime });
      } catch {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Could not read screenshot image.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Selected file could not be loaded as an image.'));
    };
    img.src = objectUrl;
  });
}

export default function SubmitResultPage() {
  const { id } = useParams<{ id: string }>();
  const { currentUser, userProfile, isAdmin } = useAuth();
  const { addToast } = useToast();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [match, setMatch] = useState<Match | null>(null);
  const [dispute, setDispute] = useState<MatchDispute | null>(null);
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);
  const [opponentSubmitted, setOpponentSubmitted] = useState(false);
  const [activeRound, setActiveRound] = useState(1);
  const [loading, setLoading] = useState(true);

  const [mode, setMode] = useState<EntryMode>('manual');
  const [myScore, setMyScore] = useState<number>(0);
  const [oppScore, setOppScore] = useState<number>(0);
  const [penaltyWinnerId, setPenaltyWinnerId] = useState('');
  const [notes, setNotes] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');

  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [scanned, setScanned] = useState<ScannedResult | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!id || !currentUser) return;
    let active = true;

    async function load() {
      setLoading(true);
      try {
        const mSnap = await getDoc(doc(db, 'matches', id!));
        if (!active) return;

        const mData = mSnap.exists()
          ? ({ id: mSnap.id, ...(mSnap.data() as Omit<Match, 'id'>) } as Match)
          : null;
        setMatch(mData);

        if (mData) {
          const round = Math.max(1, Number(mData.submissionRound || 1));
          setActiveRound(round);

          const [subs, dData] = await Promise.all([
            fetchMatchSubmissions(mData.id, currentUser!.uid, isAdmin).catch(() => []),
            fetchMatchDispute(mData.id).catch(() => null),
          ]);
          if (!active) return;

          setDispute(dData);
          const myDocId = getSubmissionDocId(mData.id, currentUser!.uid, round);
          const oppId = mData.player1Id === currentUser!.uid ? mData.player2Id : mData.player1Id;
          const oppDocId = oppId ? getSubmissionDocId(mData.id, oppId, round) : '';

          setAlreadySubmitted(subs.some((s) => s.submissionId === myDocId));
          setOpponentSubmitted(Boolean(oppDocId && subs.some((s) => s.submissionId === oppDocId)));
        }
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Failed to load match.', 'error');
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [id, currentUser, isAdmin, addToast]);

  if (loading) return <Spinner text="Loading secure match report..." />;
  if (!match || !currentUser) return <EmptyState title="Match Not Found" description="Invalid match ID." />;

  const slot = getPlayerSlot(match, currentUser.uid);
  if (!slot) {
    return (
      <EmptyState
        title="Access Denied"
        description="You cannot submit results for a match that is not assigned to your account."
      />
    );
  }

  if (match.status === 'Completed' || match.resultStatus === 'Verified') {
    return (
      <EmptyState
        title="Match Verified & Locked"
        description="This match result has already been officially verified. Only the tournament organizer can issue an audited correction."
        action={
          <Link to={`/matches/${match.id}`} className="px-4 py-2 rounded-xl btn-glass-primary text-sm font-bold">
            View Verified Match
          </Link>
        }
      />
    );
  }

  const resubmissionRestricted =
    activeRound > 1 &&
    dispute &&
    dispute.status === 'Awaiting Player Response' &&
    dispute.allowResubmissionFor.length > 0 &&
    !dispute.allowResubmissionFor.includes(currentUser.uid);

  if (alreadySubmitted) {
    return (
      <EmptyState
        title={`Result v${activeRound} Submitted`}
        description="Your immutable submission has been recorded. Return to the match page to track confirmation, disputes, or organizer verification."
        action={
          <Link to={`/matches/${match.id}`} className="px-4 py-2 rounded-xl btn-glass-primary text-sm font-bold">
            Back to Match Details
          </Link>
        }
      />
    );
  }

  if (resubmissionRestricted) {
    return (
      <EmptyState
        title="Resubmission Pending Organizer"
        description="The organizer has opened a controlled resubmission round for your opponent only. Your original submission remains safely on file."
        action={
          <Link to={`/matches/${match.id}`} className="px-4 py-2 rounded-xl btn-glass-secondary text-sm font-semibold">
            View Match Details
          </Link>
        }
      />
    );
  }

  const isPlayerA = slot === 'playerA';
  const opponentName = isPlayerA ? match.player2Name : match.player1Name;

  async function handleScreenshotSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file || !currentUser || !match) return;

    if (!file.type.startsWith('image/')) {
      setScanError('Please select a PNG, JPEG, or WebP image file.');
      return;
    }

    setScanError('');
    setScanned(null);
    setScanning(true);

    try {
      const { base64, mimeType } = await prepareImageForScan(file);
      const idToken = await currentUser.getIdToken();

      const resp = await fetch('/api/extract-score', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          imageBase64: base64,
          mimeType,
          player1Name: match.player1Name,
          player2Name: match.player2Name,
        }),
      });

      const data = (await resp.json().catch(() => ({}))) as Partial<ScannedResult> & {
        error?: string;
      };

      if (!resp.ok) throw new Error(data.error || 'Could not extract scores from this screenshot.');
      if (typeof data.player1Score !== 'number' || typeof data.player2Score !== 'number') {
        throw new Error('Could not read valid scores from the screenshot.');
      }

      const result: ScannedResult = {
        player1Score: data.player1Score,
        player2Score: data.player2Score,
        penaltyDetected: Boolean(data.penaltyDetected),
        penaltyWinnerSlot:
          data.penaltyWinnerSlot === 'player1' ||
          data.penaltyWinnerSlot === 'player2' ||
          data.penaltyWinnerSlot === 'unknown'
            ? data.penaltyWinnerSlot
            : 'unknown',
        confidence:
          data.confidence === 'high' || data.confidence === 'medium' || data.confidence === 'low'
            ? data.confidence
            : 'medium',
        summary: data.summary || `Extracted score ${data.player1Score} – ${data.player2Score}.`,
      };

      setScanned(result);
      if (result.penaltyDetected) {
        if (result.penaltyWinnerSlot === 'player1' && match.player1Id) setPenaltyWinnerId(match.player1Id);
        else if (result.penaltyWinnerSlot === 'player2' && match.player2Id) setPenaltyWinnerId(match.player2Id);
      }
      addToast('Score extracted! Image is not saved—verify the numbers and submit.', 'success');
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to read score from screenshot.');
    } finally {
      setScanning(false);
    }
  }

  let mapped = { playerAScore: 0, playerBScore: 0 };
  let scoreValid = true;
  try {
    mapped =
      mode === 'screenshot_scan' && scanned
        ? { playerAScore: scanned.player1Score, playerBScore: scanned.player2Score }
        : mapPerspectiveScore(slot, Number(myScore), Number(oppScore));
  } catch {
    scoreValid = false;
  }

  const needsPenaltyWinner =
    match.stage === 'knockout' &&
    scoreValid &&
    (mode === 'manual' || Boolean(scanned)) &&
    mapped.playerAScore === mapped.playerBScore;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!match || !userProfile) return;

    if (mode === 'screenshot_scan' && !scanned) {
      addToast('Please scan a screenshot first or switch to Type Score.', 'error');
      return;
    }
    if (!scoreValid) {
      addToast('Scores must be whole numbers between 0 and 99.', 'error');
      return;
    }
    if (evidenceUrl.trim() && !isValidEvidenceUrl(evidenceUrl)) {
      addToast('Evidence link must start with https:// or be left blank.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitPlayerMatchScore({
        matchId: match.id,
        submittedByUser: userProfile,
        playerAScore: mapped.playerAScore,
        playerBScore: mapped.playerBScore,
        penaltyWinnerId: mapped.playerAScore === mapped.playerBScore ? penaltyWinnerId || null : null,
        notes,
        evidenceUrl,
        entryMethod: mode,
        extractedSummary: mode === 'screenshot_scan' && scanned ? scanned.summary : '',
        screenshotConfidence: mode === 'screenshot_scan' && scanned ? scanned.confidence : undefined,
      });

      if (res.autoVerified) {
        addToast('Both scores matched! Result published under tournament policy.', 'success');
      } else if (res.matched === true) {
        addToast('Scores match! Status set to Matched – Pending Verification.', 'success');
      } else if (res.matched === false) {
        addToast('Scores differ from your opponent. Dispute opened for organizer review.', 'info');
      } else {
        addToast('Result recorded. Waiting for your opponent to submit independently.', 'success');
      }

      navigate(`/matches/${match.id}`);
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Submission failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-xl mx-auto space-y-5">
      <Link
        to={`/matches/${match.id}`}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300 hover:text-[#22d3ee]"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back to Match Details
      </Link>

      <div className="glass-panel rounded-2xl p-6 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-[#22d3ee]">{match.tournamentName}</p>
          <span className="text-xs font-mono text-slate-400">
            Slot: {isPlayerA ? 'Player A' : 'Player B'} · Round v{activeRound}
          </span>
        </div>
        <h1 className="font-display italic text-4xl font-extrabold uppercase text-white">
          Submit Match Result
        </h1>
        <p className="text-sm text-slate-300">
          {match.round}: <strong className="text-white">{match.player1Name}</strong> (A) vs{' '}
          <strong className="text-white">{match.player2Name}</strong> (B)
        </p>
        {match.reportingDeadline && (
          <p className="inline-flex items-center gap-1.5 text-xs text-[#f5b82e] pt-1">
            <Clock className="w-3.5 h-3.5" /> Reporting deadline: {formatDate(match.reportingDeadline)}
          </p>
        )}
      </div>

      {opponentSubmitted && (
        <div className="rounded-2xl border border-[#f5b82e]/40 bg-[#f5b82e]/10 backdrop-blur-[15px] p-4 text-sm text-amber-100">
          <p className="font-semibold text-[#f5b82e]">Independent Double Confirmation</p>
          <p className="text-xs text-amber-100/85 mt-1 leading-relaxed">
            Your opponent has already submitted a score (hidden to ensure honest independent reporting).
            Enter your exact final score below. Matching scores move to{' '}
            <strong>Matched – Pending Verification</strong>; conflicts open a dispute.
          </p>
        </div>
      )}

      {activeRound > 1 && (
        <div className="rounded-2xl border border-[#22d3ee]/40 bg-[#22d3ee]/10 backdrop-blur-[15px] p-4 text-xs text-cyan-100">
          <strong>Controlled Resubmission (v{activeRound}):</strong> Your previous submission remains
          permanently archived in the match audit log.
        </div>
      )}

      <form onSubmit={handleSubmit} className="glass-panel rounded-2xl p-6 sm:p-8 space-y-5">
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/[0.06] border border-white/[0.14]">
          <button
            type="button"
            onClick={() => {
              setMode('manual');
              setScanError('');
            }}
            className={`inline-flex items-center justify-center gap-2 py-2.5 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'manual' ? 'btn-glass-primary' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Keyboard className="w-4 h-4" /> Type Score
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('screenshot_scan');
              setScanError('');
            }}
            className={`inline-flex items-center justify-center gap-2 py-2.5 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'screenshot_scan' ? 'btn-glass-primary' : 'text-slate-300 hover:text-white'
            }`}
          >
            <ScanLine className="w-4 h-4" /> Scan Screenshot
          </button>
        </div>

        {mode === 'manual' ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#22d3ee] mb-1.5">
                  Your Goals ({userProfile?.username}) *
                </label>
                <input
                  required
                  type="number"
                  min={0}
                  max={99}
                  step={1}
                  value={myScore}
                  onChange={(e) => setMyScore(Number(e.target.value))}
                  className="glass-input w-full rounded-xl px-4 py-3 text-center font-display text-3xl font-bold tabular-nums text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Opponent Goals ({opponentName}) *
                </label>
                <input
                  required
                  type="number"
                  min={0}
                  max={99}
                  step={1}
                  value={oppScore}
                  onChange={(e) => setOppScore(Number(e.target.value))}
                  className="glass-input w-full rounded-xl px-4 py-3 text-center font-display text-3xl font-bold tabular-nums text-white"
                />
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-3 text-center">
              <p className="text-[11px] uppercase tracking-wider text-slate-400 mb-1">
                Mapped Official Score Preview
              </p>
              <p className="font-display text-2xl font-bold text-white tabular-nums">
                {match.player1Name}{' '}
                <span className="text-[#22d3ee] mx-2">
                  {mapped.playerAScore} – {mapped.playerBScore}
                </span>{' '}
                {match.player2Name}
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-xl bg-white/[0.06] border border-white/[0.14] px-4 py-3 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#22d3ee] shrink-0 mt-0.5" />
              <p className="text-xs text-slate-300 leading-relaxed">
                No image file is saved. The scanner only extracts numeric goals in memory and never
                uses Firebase Storage.
              </p>
            </div>

            {!scanned ? (
              <label className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.2] bg-white/[0.05] p-7 cursor-pointer hover:border-[#22d3ee]/60 transition-colors text-center">
                {scanning ? (
                  <>
                    <Loader2 className="w-7 h-7 text-[#22d3ee] animate-spin" />
                    <span className="text-sm font-medium text-white">Reading scoreboard...</span>
                  </>
                ) : (
                  <>
                    <ScanLine className="w-7 h-7 text-[#22d3ee]" />
                    <span className="text-sm font-medium text-white">
                      Choose full-time DLS match screenshot
                    </span>
                    <span className="text-xs text-slate-400">PNG, JPG, or WebP · Max 5 MB</span>
                  </>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={scanning}
                  onChange={(e) => void handleScreenshotSelected(e)}
                  className="hidden"
                />
              </label>
            ) : (
              <div className="rounded-xl border border-[#22d3ee]/40 bg-white/[0.08] p-5 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#22d3ee]">
                    <CheckCircle2 className="w-4 h-4" /> Extracted (Image Not Stored)
                  </span>
                  <span className="text-slate-400 capitalize">{scanned.confidence} confidence</span>
                </div>
                <div className="grid grid-cols-3 items-center text-center py-2">
                  <div>
                    <p className="text-xs text-slate-400 truncate">{match.player1Name}</p>
                    <p className="font-display text-4xl font-bold text-white tabular-nums">
                      {scanned.player1Score}
                    </p>
                  </div>
                  <div className="font-mono text-slate-500">–</div>
                  <div>
                    <p className="text-xs text-slate-400 truncate">{match.player2Name}</p>
                    <p className="font-display text-4xl font-bold text-white tabular-nums">
                      {scanned.player2Score}
                    </p>
                  </div>
                </div>
                <p className="text-xs text-slate-300 border-t border-white/[0.12] pt-2">{scanned.summary}</p>
                <button
                  type="button"
                  onClick={() => setScanned(null)}
                  className="text-xs font-semibold text-slate-300 hover:text-[#22d3ee]"
                >
                  Scan a different screenshot
                </button>
              </div>
            )}
            {scanError && (
              <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200">
                {scanError}
              </div>
            )}
          </div>
        )}

        {needsPenaltyWinner && (
          <div>
            <label className="block text-xs font-medium text-[#f5b82e] mb-1.5">
              Knockout Penalty Shootout Winner *
            </label>
            <select
              required
              value={penaltyWinnerId}
              onChange={(e) => setPenaltyWinnerId(e.target.value)}
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm text-white"
            >
              <option value="">Select shootout winner</option>
              {match.player1Id && <option value={match.player1Id}>{match.player1Name}</option>}
              {match.player2Id && <option value={match.player2Id}>{match.player2Name}</option>}
            </select>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-300 mb-1.5">
            Match Notes (Optional)
          </label>
          <textarea
            rows={2}
            maxLength={600}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Extra time, goals summary, disconnect info, or match reference..."
            className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm text-white"
          />
        </div>

        <div>
          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 mb-1.5">
            <Link2 className="w-3.5 h-3.5 text-[#a78bfa]" /> External Evidence Link (Optional, HTTPS only)
          </label>
          <input
            type="url"
            maxLength={500}
            value={evidenceUrl}
            onChange={(e) => setEvidenceUrl(e.target.value)}
            placeholder="https://..."
            className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm text-white"
          />
          <p className="text-[11px] text-slate-400 mt-1">
            Links are stored as text only and never automatically embedded.
          </p>
        </div>

        <button
          disabled={submitting || scanning || (mode === 'screenshot_scan' && !scanned)}
          type="submit"
          className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl btn-glass-primary font-bold text-sm disabled:opacity-50"
        >
          <Send className="w-4 h-4" />
          {submitting ? 'Submitting Securely...' : 'Submit Immutable Result'}
        </button>
      </form>
    </div>
  );
}
