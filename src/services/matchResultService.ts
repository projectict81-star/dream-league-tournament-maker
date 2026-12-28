import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  Match,
  MatchAuditAction,
  MatchAuditLog,
  MatchDispute,
  MatchResultStatus,
  MatchSubmission,
  MatchVerificationRecord,
  Tournament,
  UserProfile,
} from '../types';
import { createNotification, notifyMany } from './dbService';
import {
  buildMatchStatsSnapshot,
  computeStatsDelta,
  evaluateSubmissionOutcome,
  getPlayerSlot,
  getSubmissionDocId,
  isValidEvidenceUrl,
  sanitizeScore,
} from '../utils/matchVerification';

function uniqueIds(ids: (string | null | undefined)[]): string[] {
  return Array.from(new Set(ids.filter((v): v is string => Boolean(v && v.trim()))));
}

function buildAuditPayload({
  match,
  organizerId,
  actor,
  actorRole,
  action,
  details,
  reason = '',
  previousState = '',
  newState = '',
}: {
  match: Match;
  organizerId?: string | null;
  actor: Pick<UserProfile, 'uid' | 'username'>;
  actorRole: MatchAuditLog['actorRole'];
  action: MatchAuditAction;
  details: string;
  reason?: string;
  previousState?: string;
  newState?: string;
}) {
  return {
    matchId: match.id,
    tournamentId: match.tournamentId,
    participants: uniqueIds([match.player1Id, match.player2Id, organizerId || match.organizerId]),
    actorId: actor.uid,
    actorName: (actor.username || 'Player').slice(0, 40),
    actorRole,
    action,
    details: details.slice(0, 800),
    reason: reason.slice(0, 600),
    previousState: previousState.slice(0, 80),
    newState: newState.slice(0, 80),
    createdAt: serverTimestamp(),
  };
}

/**
 * Atomic, race-condition-proof independent player score submission.
 * Uses deterministic IDs (`${matchId}_${uid}_v${version}`) inside a Firestore transaction
 * so simultaneous submissions compare reliably and never overwrite each other.
 */
export async function submitPlayerMatchScore({
  matchId,
  submittedByUser,
  playerAScore,
  playerBScore,
  penaltyWinnerId = null,
  notes = '',
  evidenceUrl = '',
  entryMethod = 'manual',
  extractedSummary = '',
  screenshotConfidence,
}: {
  matchId: string;
  submittedByUser: UserProfile;
  playerAScore: number;
  playerBScore: number;
  penaltyWinnerId?: string | null;
  notes?: string;
  evidenceUrl?: string;
  entryMethod?: 'manual' | 'screenshot_scan';
  extractedSummary?: string;
  screenshotConfidence?: 'high' | 'medium' | 'low';
}): Promise<{
  submissionId: string;
  version: number;
  resultStatus: MatchResultStatus;
  matched: boolean | null;
  autoVerified: boolean;
}> {
  const sA = sanitizeScore(playerAScore);
  const sB = sanitizeScore(playerBScore);
  const cleanUrl = evidenceUrl.trim();
  if (!isValidEvidenceUrl(cleanUrl)) {
    throw new Error('Evidence URL must be a valid https:// link or left blank.');
  }

  let matchSnapshot!: Match;
  let organizerId = '';
  let opponentId: string | null = null;
  let outcomeResultStatus: MatchResultStatus = 'Awaiting Opponent Confirmation';
  let outcomeMatched: boolean | null = null;
  let autoVerified = false;
  let submissionId = '';
  let version = 1;

  try {
    await runTransaction(db, async (tx) => {
      const matchRef = doc(db, 'matches', matchId);
      const mSnap = await tx.get(matchRef);
      if (!mSnap.exists()) throw new Error('Match not found.');
      const match = { id: mSnap.id, ...(mSnap.data() as Omit<Match, 'id'>) };
      matchSnapshot = match;

      const slot = getPlayerSlot(match, submittedByUser.uid);
      if (!slot) throw new Error('You are not a participant in this match.');
      if (match.status === 'Completed' || match.resultStatus === 'Verified') {
        throw new Error('This match has already been verified and locked.');
      }
      if (!match.player1Id || !match.player2Id) {
        throw new Error('Both players must be assigned before submitting results.');
      }
      if (match.stage === 'knockout' && sA === sB && !penaltyWinnerId) {
        throw new Error('Knockout matches require a penalty shootout winner when scores are level.');
      }

      const tRef = doc(db, 'tournaments', match.tournamentId);
      const tSnap = await tx.get(tRef);
      if (!tSnap.exists()) throw new Error('Tournament not found.');
      const tournament = { id: tSnap.id, ...(tSnap.data() as Omit<Tournament, 'id'>) };
      organizerId = tournament.creatorId || match.organizerId || '';

      const participants = uniqueIds([match.player1Id, match.player2Id, organizerId]);
      const resolvedPen = sA === sB ? penaltyWinnerId : null;
      opponentId = slot === 'playerA' ? match.player2Id : match.player1Id;
      const oppSlot = slot === 'playerA' ? 'playerB' : 'playerA';

      // Determine active submission round (starts at 1; incremented by organizer on Reject or controlled resubmission)
      const activeRound = Math.max(1, Number(match.submissionRound || 1));
      version = activeRound;
      submissionId = getSubmissionDocId(match.id, submittedByUser.uid, version);
      const mySubRef = doc(db, 'matchSubmissions', submissionId);
      const oppSubId = getSubmissionDocId(match.id, opponentId, version);
      const oppSubRef = doc(db, 'matchSubmissions', oppSubId);
      const disputeRef = doc(db, 'matchDisputes', match.id);
      const verifRef = doc(db, 'matchVerification', match.id);

      const [myExistingSnap, oppExistingSnap, disputeSnap] = await Promise.all([
        tx.get(mySubRef),
        tx.get(oppSubRef),
        tx.get(disputeRef),
      ]);

      // Enforce duplicate prevention AND controlled resubmission check
      if (myExistingSnap.exists()) {
        throw new Error(
          'You have already submitted your score for this round. Wait for your opponent or organizer review.'
        );
      }

      // If this match is in a disputed state with selective resubmission, verify caller is authorized
      if (version > 1 && disputeSnap.exists()) {
        const dData = disputeSnap.data() as MatchDispute;
        if (
          dData.status === 'Awaiting Player Response' &&
          dData.allowResubmissionFor?.length > 0 &&
          !dData.allowResubmissionFor.includes(submittedByUser.uid)
        ) {
          throw new Error('The organizer has not authorized a resubmission from your account yet.');
        }
      }

      const existingOpponent = oppExistingSnap.exists()
        ? (oppExistingSnap.data() as MatchSubmission)
        : null;

      // IMPORTANT: Only allow auto-publish when the tournament explicitly enables it AND no stats were already applied
      const autoPolicyEnabled = Boolean(tournament.autoPublishOnMatch) && !match.statsApplied;
      const evaluation = evaluateSubmissionOutcome({
        existingOpponent,
        incoming: { playerAScore: sA, playerBScore: sB, penaltyWinnerId: resolvedPen },
        autoPublishOnMatch: autoPolicyEnabled,
      });

      outcomeResultStatus = evaluation.resultStatus;
      outcomeMatched = evaluation.matched;
      autoVerified = evaluation.autoVerify;

      // 1. Write IMMUTABLE player submission
      const subPayload: Record<string, unknown> = {
        submissionId,
        matchId: match.id,
        tournamentId: match.tournamentId,
        playerId: submittedByUser.uid,
        playerName: (submittedByUser.username || 'Player').slice(0, 40),
        playerSlot: slot,
        participants,
        playerAScore: sA,
        playerBScore: sB,
        penaltyWinnerId: resolvedPen,
        notes: notes.trim().slice(0, 600),
        evidenceUrl: cleanUrl,
        entryMethod,
        extractedSummary: extractedSummary.slice(0, 240),
        submissionVersion: version,
        submittedAt: serverTimestamp(),
      };
      if (screenshotConfidence) subPayload.screenshotConfidence = screenshotConfidence;
      tx.set(mySubRef, subPayload);

      const previousState = match.resultStatus || match.status;

      // 2. Write immutable audit log for the submission
      tx.set(
        doc(collection(db, 'matchAuditLogs')),
        buildAuditPayload({
          match,
          organizerId,
          actor: submittedByUser,
          actorRole: slot,
          action: 'SUBMISSION_CREATED',
          details: `${submittedByUser.username} submitted ${match.player1Name} ${sA} – ${sB} ${match.player2Name} (v${version}, ${entryMethod === 'screenshot_scan' ? 'screenshot scan' : 'manual'}).`,
          reason: notes.trim().slice(0, 300),
          previousState,
          newState: outcomeResultStatus,
        })
      );

      // 3. Branch on comparison outcome
      if (evaluation.matched === null) {
        // First submission of this round — DO NOT publish opponent-visible score on scoreboard yet
        tx.update(matchRef, {
          organizerId,
          status: 'Awaiting Verification',
          resultStatus: 'Awaiting Opponent Confirmation',
          scoresMatched: null,
          latestResultId: submissionId,
          submissionRound: version,
          updatedAt: serverTimestamp(),
        });
      } else if (evaluation.matched === true && existingOpponent) {
        if (autoVerified) {
          const { winnerId, snapshot } = buildMatchStatsSnapshot({
            player1Id: match.player1Id,
            player2Id: match.player2Id,
            player1Score: sA,
            player2Score: sB,
            penaltyWinnerId: resolvedPen,
          });
          const winnerName =
            winnerId === match.player1Id
              ? match.player1Name
              : winnerId === match.player2Id
                ? match.player2Name
                : null;

          tx.set(verifRef, {
            matchId: match.id,
            tournamentId: match.tournamentId,
            tournamentName: match.tournamentName,
            participants,
            finalPlayerAScore: sA,
            finalPlayerBScore: sB,
            penaltyWinnerId: resolvedPen,
            winnerId,
            winnerName,
            verifiedBy: 'auto-policy',
            verifiedByName: 'Auto-Verify Policy',
            verificationReason: `Both players independently submitted identical scores (${sA}–${sB}). Published automatically under tournament policy.`,
            verificationStatus: 'Verified',
            revision: 1,
            previousScore: '',
            verifiedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          tx.update(matchRef, {
            organizerId,
            player1Score: sA,
            player2Score: sB,
            penaltyWinnerId: resolvedPen,
            winnerId,
            winnerName,
            status: 'Completed',
            resultStatus: 'Verified',
            scoresMatched: true,
            latestResultId: submissionId,
            verificationId: match.id,
            statsApplied: false,
            statsAppliedSnapshot: snapshot,
            verifiedBy: 'auto-policy',
            verifiedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          tx.set(
            doc(collection(db, 'matchAuditLogs')),
            buildAuditPayload({
              match,
              organizerId,
              actor: { uid: submittedByUser.uid, username: 'Auto-Verify Policy' },
              actorRole: 'system',
              action: 'AUTO_VERIFIED_BY_POLICY',
              details: `Matched submissions (${sA}–${sB}) automatically verified under tournament policy. Tournament standings updated live.`,
              previousState: 'Awaiting Opponent Confirmation',
              newState: 'Verified',
            })
          );
        } else {
          // Matched, awaiting organizer verification — DO NOT update standings yet
          tx.update(matchRef, {
            organizerId,
            status: 'Awaiting Verification',
            resultStatus: 'Matched – Pending Verification',
            scoresMatched: true,
            latestResultId: submissionId,
            submissionRound: version,
            updatedAt: serverTimestamp(),
          });

          tx.set(
            doc(collection(db, 'matchAuditLogs')),
            buildAuditPayload({
              match,
              organizerId,
              actor: { uid: submittedByUser.uid, username: submittedByUser.username },
              actorRole: slot,
              action: 'SCORES_MATCHED',
              details: `Both players independently submitted ${match.player1Name} ${sA} – ${sB} ${match.player2Name}. Queued for organizer verification.`,
              previousState: 'Awaiting Opponent Confirmation',
              newState: 'Matched – Pending Verification',
            })
          );
        }
      } else if (evaluation.matched === false && existingOpponent) {
        // Mismatch detected — open or update dedicated Dispute dossier
        const pASub = slot === 'playerA' ? `${sA} – ${sB}` : `${existingOpponent.playerAScore} – ${existingOpponent.playerBScore}`;
        const pBSub = slot === 'playerB' ? `${sA} – ${sB}` : `${existingOpponent.playerAScore} – ${existingOpponent.playerBScore}`;
        const pASubId = slot === 'playerA' ? submissionId : existingOpponent.submissionId;
        const pBSubId = slot === 'playerB' ? submissionId : existingOpponent.submissionId;
        const reason = `Score mismatch (v${version}): ${match.player1Name} submitted ${pASub}, while ${match.player2Name} submitted ${pBSub}.`;

        tx.update(matchRef, {
          organizerId,
          status: 'Disputed',
          resultStatus: 'Disputed',
          scoresMatched: false,
          latestResultId: submissionId,
          submissionRound: version,
          updatedAt: serverTimestamp(),
        });

        if (disputeSnap.exists()) {
          tx.update(disputeRef, {
            playerASubmissionId: pASubId,
            playerASubmittedScore: pASub,
            playerBSubmissionId: pBSubId,
            playerBSubmittedScore: pBSub,
            status: 'Disputed',
            reason,
            allowResubmissionFor: [],
            resubmissionRound: version,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(disputeRef, {
            matchId: match.id,
            tournamentId: match.tournamentId,
            tournamentName: match.tournamentName,
            organizerId,
            participants,
            playerAId: match.player1Id,
            playerAName: match.player1Name,
            playerBId: match.player2Id,
            playerBName: match.player2Name,
            playerASubmissionId: pASubId,
            playerASubmittedScore: pASub,
            playerBSubmissionId: pBSubId,
            playerBSubmittedScore: pBSub,
            status: 'Disputed',
            reason,
            evidenceRequest: '',
            allowResubmissionFor: [],
            resubmissionRound: version,
            playerAExplanation: null,
            playerBExplanation: null,
            resolutionReason: '',
            resolvedBy: null,
            resolvedByName: '',
            resolvedAt: null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(
          doc(collection(db, 'matchAuditLogs')),
          buildAuditPayload({
            match,
            organizerId,
            actor: submittedByUser,
            actorRole: oppSlot === 'playerA' ? 'playerB' : 'playerA',
            action: 'MISMATCH_DISPUTED',
            details: reason,
            reason: 'Automatic mismatch detection',
            previousState: 'Awaiting Opponent Confirmation',
            newState: 'Disputed',
          })
        );
      }
    });
  } catch (err) {
    if (err instanceof Error && !err.message.toLowerCase().includes('permission')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `matchSubmissions/${matchId}`);
  }

  // Notifications after transaction commits safely
  if (autoVerified) {
    await notifyMany([matchSnapshot.player1Id, matchSnapshot.player2Id, organizerId], () => ({
      title: 'Match Result Verified',
      message: `Both players agreed on ${matchSnapshot.player1Name} ${sA} – ${sB} ${matchSnapshot.player2Name}. Result published under tournament policy.`,
      link: `/matches/${matchSnapshot.id}`,
      type: 'success',
    }));
  } else if (outcomeMatched === true) {
    await notifyMany([opponentId, organizerId], (uid) => ({
      title: uid === organizerId ? 'Matched Score Ready for Verification' : 'Scores Matched!',
      message: `${matchSnapshot.player1Name} ${sA} – ${sB} ${matchSnapshot.player2Name} (${matchSnapshot.tournamentName}). Waiting for organizer verification.`,
      link: uid === organizerId ? `/verification?match=${matchSnapshot.id}` : `/matches/${matchSnapshot.id}`,
      type: 'success',
    }));
  } else if (outcomeMatched === false) {
    await notifyMany([opponentId, organizerId], (uid) => ({
      title: 'Score Dispute Opened',
      message: `Conflicting scores reported for ${matchSnapshot.player1Name} vs ${matchSnapshot.player2Name}. Please review in the Dispute Resolution Centre.`,
      link: uid === organizerId ? `/verification?match=${matchSnapshot.id}` : `/matches/${matchSnapshot.id}`,
      type: 'warning',
    }));
  } else if (opponentId) {
    await createNotification({
      userId: opponentId,
      title: 'Submit Your Match Score',
      message: `${submittedByUser.username} submitted their result for ${matchSnapshot.tournamentName}. Submit your own independent score to confirm.`,
      link: `/matches/${matchSnapshot.id}/submit`,
      type: 'warning',
    });
  }

  return {
    submissionId,
    version,
    resultStatus: outcomeResultStatus,
    matched: outcomeMatched,
    autoVerified,
  };
}

/**
 * Player submits an explanation (plus optional validated HTTPS evidence URL) inside a dispute.
 * Cannot modify the opponent's explanation or resolve the dispute.
 */
export async function submitDisputeExplanation({
  match,
  user,
  text,
  evidenceUrl = '',
}: {
  match: Match;
  user: UserProfile;
  text: string;
  evidenceUrl?: string;
}): Promise<void> {
  const slot = getPlayerSlot(match, user.uid);
  if (!slot) throw new Error('Only assigned match players can submit explanations.');
  const cleanText = text.trim();
  if (cleanText.length < 5) {
    throw new Error('Please write at least 5 characters explaining the match result.');
  }
  const cleanUrl = evidenceUrl.trim();
  if (!isValidEvidenceUrl(cleanUrl)) {
    throw new Error('Evidence link must start with https:// or be left blank.');
  }

  const entry = {
    playerId: user.uid,
    playerName: user.username.slice(0, 40),
    text: cleanText.slice(0, 800),
    evidenceUrl: cleanUrl,
    submittedAt: new Date().toISOString(),
  };

  const disputeRef = doc(db, 'matchDisputes', match.id);
  try {
    await updateDoc(disputeRef, {
      ...(slot === 'playerA' ? { playerAExplanation: entry } : { playerBExplanation: entry }),
      updatedAt: serverTimestamp(),
    });
    await runTransaction(db, async (tx) => {
      tx.set(
        doc(collection(db, 'matchAuditLogs')),
        buildAuditPayload({
          match,
          actor: user,
          actorRole: slot,
          action: 'PLAYER_EXPLANATION_ADDED',
          details: `${user.username} submitted a dispute explanation${cleanUrl ? ' with an external reference link' : ''}.`,
          reason: cleanText.slice(0, 300),
          previousState: match.resultStatus || 'Disputed',
          newState: match.resultStatus || 'Disputed',
        })
      );
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `matchDisputes/${match.id}`);
  }

  if (match.organizerId) {
    await createNotification({
      userId: match.organizerId,
      title: 'Dispute Explanation Submitted',
      message: `${user.username} added an explanation for ${match.player1Name} vs ${match.player2Name}.`,
      link: `/verification?match=${match.id}`,
      type: 'info',
    });
  }
}

/**
 * Organizer requests clarification or optional evidence links from players.
 */
export async function requestDisputeEvidence({
  match,
  organizer,
  prompt,
  isAdminActor = false,
}: {
  match: Match;
  organizer: UserProfile;
  prompt: string;
  isAdminActor?: boolean;
}): Promise<void> {
  const cleanPrompt = prompt.trim();
  if (cleanPrompt.length < 5) {
    throw new Error('Please describe what clarification or evidence you need.');
  }

  try {
    await runTransaction(db, async (tx) => {
      const mRef = doc(db, 'matches', match.id);
      const dRef = doc(db, 'matchDisputes', match.id);
      const [mSnap, dSnap] = await Promise.all([tx.get(mRef), tx.get(dRef)]);
      if (!mSnap.exists()) throw new Error('Match not found.');
      const curMatch = { id: mSnap.id, ...(mSnap.data() as Omit<Match, 'id'>) };
      const participants = uniqueIds([curMatch.player1Id, curMatch.player2Id, curMatch.organizerId || organizer.uid]);

      tx.update(mRef, {
        status: 'Disputed',
        resultStatus: 'Awaiting Player Response',
        updatedAt: serverTimestamp(),
      });

      if (dSnap.exists()) {
        tx.update(dRef, {
          status: 'Awaiting Player Response',
          evidenceRequest: cleanPrompt.slice(0, 500),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(dRef, {
          matchId: curMatch.id,
          tournamentId: curMatch.tournamentId,
          tournamentName: curMatch.tournamentName,
          organizerId: curMatch.organizerId || organizer.uid,
          participants,
          playerAId: curMatch.player1Id || '',
          playerAName: curMatch.player1Name,
          playerBId: curMatch.player2Id || '',
          playerBName: curMatch.player2Name,
          playerASubmissionId: '',
          playerASubmittedScore: 'Not submitted',
          playerBSubmissionId: '',
          playerBSubmittedScore: 'Not submitted',
          status: 'Awaiting Player Response',
          reason: 'Organizer requested clarification.',
          evidenceRequest: cleanPrompt.slice(0, 500),
          allowResubmissionFor: [],
          resubmissionRound: curMatch.submissionRound || 1,
          playerAExplanation: null,
          playerBExplanation: null,
          resolutionReason: '',
          resolvedBy: null,
          resolvedByName: '',
          resolvedAt: null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(
        doc(collection(db, 'matchAuditLogs')),
        buildAuditPayload({
          match: curMatch,
          organizerId: curMatch.organizerId || organizer.uid,
          actor: organizer,
          actorRole: isAdminActor ? 'admin' : 'organizer',
          action: 'EVIDENCE_REQUESTED',
          details: `Organizer requested player clarification/evidence: ${cleanPrompt.slice(0, 260)}`,
          reason: cleanPrompt.slice(0, 300),
          previousState: curMatch.resultStatus || curMatch.status,
          newState: 'Awaiting Player Response',
        })
      );
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `matchDisputes/${match.id}`);
  }

  await notifyMany([match.player1Id, match.player2Id], () => ({
    title: 'Clarification Requested',
    message: `Organizer requested details for ${match.player1Name} vs ${match.player2Name}: "${cleanPrompt.slice(0, 120)}"`,
    link: `/matches/${match.id}`,
    type: 'warning',
  }));
}

/**
 * Organizer unlocks a controlled resubmission round (v2, v3...) while keeping all prior submissions immutable.
 */
export async function authorizeControlledResubmission({
  match,
  organizer,
  playerIds,
  reason,
  isAdminActor = false,
}: {
  match: Match;
  organizer: UserProfile;
  playerIds: string[];
  reason: string;
  isAdminActor?: boolean;
}): Promise<number> {
  const cleanReason = reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('Provide a brief reason for allowing resubmission.');
  }
  const allowed = uniqueIds(playerIds);
  if (allowed.length === 0) {
    throw new Error('Select at least one player to resubmit.');
  }

  let nextRound = 2;
  try {
    await runTransaction(db, async (tx) => {
      const mRef = doc(db, 'matches', match.id);
      const dRef = doc(db, 'matchDisputes', match.id);
      const [mSnap, dSnap] = await Promise.all([tx.get(mRef), tx.get(dRef)]);
      if (!mSnap.exists()) throw new Error('Match not found.');
      const curMatch = { id: mSnap.id, ...(mSnap.data() as Omit<Match, 'id'>) };
      if (curMatch.status === 'Completed' || curMatch.resultStatus === 'Verified') {
        throw new Error('Cannot unlock resubmission on an already verified match.');
      }

      nextRound = Math.max(1, Number(curMatch.submissionRound || 1)) + 1;
      const participants = uniqueIds([curMatch.player1Id, curMatch.player2Id, curMatch.organizerId || organizer.uid]);

      tx.update(mRef, {
        status: 'Awaiting Verification',
        resultStatus: 'Awaiting Results',
        scoresMatched: null,
        submissionRound: nextRound,
        updatedAt: serverTimestamp(),
      });

      if (dSnap.exists()) {
        tx.update(dRef, {
          status: 'Awaiting Player Response',
          allowResubmissionFor: allowed,
          resubmissionRound: nextRound,
          evidenceRequest: `Resubmission v${nextRound} unlocked: ${cleanReason}`,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(dRef, {
          matchId: curMatch.id,
          tournamentId: curMatch.tournamentId,
          tournamentName: curMatch.tournamentName,
          organizerId: curMatch.organizerId || organizer.uid,
          participants,
          playerAId: curMatch.player1Id || '',
          playerAName: curMatch.player1Name,
          playerBId: curMatch.player2Id || '',
          playerBName: curMatch.player2Name,
          playerASubmissionId: '',
          playerASubmittedScore: '',
          playerBSubmissionId: '',
          playerBSubmittedScore: '',
          status: 'Awaiting Player Response',
          reason: cleanReason,
          evidenceRequest: `Resubmission v${nextRound} unlocked: ${cleanReason}`,
          allowResubmissionFor: allowed,
          resubmissionRound: nextRound,
          playerAExplanation: null,
          playerBExplanation: null,
          resolutionReason: '',
          resolvedBy: null,
          resolvedByName: '',
          resolvedAt: null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(
        doc(collection(db, 'matchAuditLogs')),
        buildAuditPayload({
          match: curMatch,
          organizerId: curMatch.organizerId || organizer.uid,
          actor: organizer,
          actorRole: isAdminActor ? 'admin' : 'organizer',
          action: 'RESUBMISSION_AUTHORIZED',
          details: `Authorized controlled resubmission round v${nextRound}. Previous submissions remain permanently archived.`,
          reason: cleanReason,
          previousState: curMatch.resultStatus || curMatch.status,
          newState: 'Awaiting Results',
        })
      );
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `matches/${match.id}`);
  }

  await notifyMany(allowed, () => ({
    title: 'Resubmission Authorized',
    message: `You may submit a fresh score (v${nextRound}) for ${match.player1Name} vs ${match.player2Name}. Reason: ${cleanReason}`,
    link: `/matches/${match.id}/submit`,
    type: 'warning',
  }));

  return nextRound;
}

/**
 * Organizer marks a dispute as Under Organizer Review or reopens a rejected/disputed report.
 */
export async function updateMatchReviewStatus({
  match,
  organizer,
  nextStatus,
  reason,
  isAdminActor = false,
}: {
  match: Match;
  organizer: UserProfile;
  nextStatus: 'Under Organizer Review' | 'Disputed';
  reason: string;
  isAdminActor?: boolean;
}): Promise<void> {
  const cleanReason = reason.trim() || 'Opened for organizer review.';
  try {
    await runTransaction(db, async (tx) => {
      const mRef = doc(db, 'matches', match.id);
      const dRef = doc(db, 'matchDisputes', match.id);
      const [mSnap, dSnap] = await Promise.all([tx.get(mRef), tx.get(dRef)]);
      if (!mSnap.exists()) throw new Error('Match not found.');
      const curMatch = { id: mSnap.id, ...(mSnap.data() as Omit<Match, 'id'>) };

      tx.update(mRef, {
        status: 'Disputed',
        resultStatus: nextStatus,
        updatedAt: serverTimestamp(),
      });
      if (dSnap.exists()) {
        tx.update(dRef, {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(
        doc(collection(db, 'matchAuditLogs')),
        buildAuditPayload({
          match: curMatch,
          organizerId: curMatch.organizerId || organizer.uid,
          actor: organizer,
          actorRole: isAdminActor ? 'admin' : 'organizer',
          action: nextStatus === 'Disputed' ? 'DISPUTE_REOPENED' : 'MARKED_UNDER_REVIEW',
          details:
            nextStatus === 'Disputed'
              ? `Dispute reopened for review.`
              : `Match marked Under Organizer Review.`,
          reason: cleanReason,
          previousState: curMatch.resultStatus || curMatch.status,
          newState: nextStatus,
        })
      );
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `matches/${match.id}`);
  }
}

/**
 * Organizer / Admin verifies (or officially corrects) a match result inside ONE atomic transaction.
 * - Requires a decision reason (enforced both here and in Firestore Security Rules).
 * - Updates user & leaderboard statistics EXACTLY ONCE via `statsApplied` + `statsAppliedSnapshot`.
 * - If correcting an already-verified result, applies the exact mathematical delta so stats stay accurate.
 */
export async function verifyOrCorrectMatchResult({
  matchId,
  finalPlayerAScore,
  finalPlayerBScore,
  penaltyWinnerId = null,
  verificationReason,
  reviewer,
  isAdminActor = false,
}: {
  matchId: string;
  finalPlayerAScore: number;
  finalPlayerBScore: number;
  penaltyWinnerId?: string | null;
  verificationReason: string;
  reviewer: UserProfile;
  isAdminActor?: boolean;
}): Promise<{ isCorrection: boolean }> {
  const sA = sanitizeScore(finalPlayerAScore);
  const sB = sanitizeScore(finalPlayerBScore);
  const cleanReason = verificationReason.trim();
  if (cleanReason.length < 3) {
    throw new Error('A decision reason (at least 3 characters) is required to verify or correct a result.');
  }

  let isCorrection = false;
  let matchSnapData!: Match;

  try {
    await runTransaction(db, async (tx) => {
      const mRef = doc(db, 'matches', matchId);
      const vRef = doc(db, 'matchVerification', matchId);
      const dRef = doc(db, 'matchDisputes', matchId);
      const [mSnap, vSnap, dSnap] = await Promise.all([
        tx.get(mRef),
        tx.get(vRef),
        tx.get(dRef),
      ]);

      if (!mSnap.exists()) throw new Error('Match not found.');
      const match = { id: mSnap.id, ...(mSnap.data() as Omit<Match, 'id'>) };
      matchSnapData = match;

      if (!match.player1Id || !match.player2Id) {
        throw new Error('Both players must be assigned before verifying this match.');
      }
      if (match.stage === 'knockout' && sA === sB && !penaltyWinnerId) {
        throw new Error('Knockout matches require a penalty shootout winner when tied.');
      }

      const tRef = doc(db, 'tournaments', match.tournamentId);
      const tSnap = await tx.get(tRef);
      const organizerId = tSnap.exists()
        ? (tSnap.data() as Tournament).creatorId || match.organizerId || ''
        : match.organizerId || '';
      const participants = uniqueIds([match.player1Id, match.player2Id, organizerId]);

      const resolvedPen = sA === sB ? penaltyWinnerId : null;
      const { winnerId, snapshot } = buildMatchStatsSnapshot({
        player1Id: match.player1Id,
        player2Id: match.player2Id,
        player1Score: sA,
        player2Score: sB,
        penaltyWinnerId: resolvedPen,
      });
      const winnerName =
        winnerId === match.player1Id
          ? match.player1Name
          : winnerId === match.player2Id
            ? match.player2Name
            : null;

      isCorrection = Boolean(match.statsApplied && match.statsAppliedSnapshot);
      const prevSnap = isCorrection ? match.statsAppliedSnapshot : null;
      const prevScoreLabel =
        prevSnap
          ? `${prevSnap.player1Score} – ${prevSnap.player2Score}`
          : match.player1Score !== null && match.player2Score !== null
            ? `${match.player1Score} – ${match.player2Score}`
            : '';

      const delta = computeStatsDelta(prevSnap, snapshot);
      const prevRevision = vSnap.exists() ? Number((vSnap.data() as MatchVerificationRecord).revision || 1) : 0;

      // 1. Write official verification record
      tx.set(vRef, {
        matchId: match.id,
        tournamentId: match.tournamentId,
        tournamentName: match.tournamentName,
        participants,
        finalPlayerAScore: sA,
        finalPlayerBScore: sB,
        penaltyWinnerId: resolvedPen,
        winnerId,
        winnerName,
        verifiedBy: reviewer.uid,
        verifiedByName: reviewer.username.slice(0, 40),
        verificationReason: cleanReason.slice(0, 600),
        verificationStatus: isCorrection ? 'Corrected' : 'Verified',
        revision: prevRevision + 1,
        previousScore: prevScoreLabel,
        verifiedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 2. Update match with exact snapshot marker (guarantees single stats application)
      tx.update(mRef, {
        organizerId,
        player1Score: sA,
        player2Score: sB,
        penaltyWinnerId: resolvedPen,
        winnerId,
        winnerName,
        status: 'Completed',
        resultStatus: 'Verified',
        verificationId: match.id,
        statsApplied: true,
        statsAppliedSnapshot: snapshot,
        verifiedBy: reviewer.uid,
        verifiedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 3. Close dispute dossier if one exists
      if (dSnap.exists()) {
        tx.update(dRef, {
          status: 'Verified',
          resolutionReason: cleanReason.slice(0, 600),
          resolvedBy: reviewer.uid,
          resolvedByName: reviewer.username.slice(0, 40),
          resolvedAt: serverTimestamp(),
          allowResubmissionFor: [],
          updatedAt: serverTimestamp(),
        });
      }

      // 4. Advance knockout bracket or set champion
      if (match.nextMatchId && winnerId) {
        const slotFields =
          match.nextMatchSlot === 'player1'
            ? {
                player1Id: winnerId,
                player1Name: winnerName,
                player1Avatar:
                  winnerId === match.player1Id ? match.player1Avatar || '' : match.player2Avatar || '',
              }
            : {
                player2Id: winnerId,
                player2Name: winnerName,
                player2Avatar:
                  winnerId === match.player1Id ? match.player1Avatar || '' : match.player2Avatar || '',
              };
        tx.update(doc(db, 'matches', match.nextMatchId), {
          ...slotFields,
          updatedAt: serverTimestamp(),
        });
      } else if (match.stage === 'knockout' && match.round === 'Final' && winnerId) {
        tx.update(tRef, {
          championId: winnerId,
          championName: winnerName,
          updatedAt: serverTimestamp(),
        });
      }

      // 5. Apply exact delta to users & global leaderboard (1× on verify, exact diff on correction)
      const p1Upd: Record<string, unknown> = {
        lastUpdatedTournamentId: match.tournamentId,
        updatedAt: serverTimestamp(),
      };
      const p2Upd: Record<string, unknown> = {
        lastUpdatedTournamentId: match.tournamentId,
        updatedAt: serverTimestamp(),
      };

      if (delta.playedDelta !== 0) {
        p1Upd.matchesPlayed = increment(delta.playedDelta);
        p2Upd.matchesPlayed = increment(delta.playedDelta);
      }
      if (delta.p1WinsDelta !== 0) p1Upd.wins = increment(delta.p1WinsDelta);
      if (delta.p1DrawsDelta !== 0) p1Upd.draws = increment(delta.p1DrawsDelta);
      if (delta.p1LossesDelta !== 0) p1Upd.losses = increment(delta.p1LossesDelta);
      if (delta.p1PointsDelta !== 0) p1Upd.totalPoints = increment(delta.p1PointsDelta);

      if (delta.p2WinsDelta !== 0) p2Upd.wins = increment(delta.p2WinsDelta);
      if (delta.p2DrawsDelta !== 0) p2Upd.draws = increment(delta.p2DrawsDelta);
      if (delta.p2LossesDelta !== 0) p2Upd.losses = increment(delta.p2LossesDelta);
      if (delta.p2PointsDelta !== 0) p2Upd.totalPoints = increment(delta.p2PointsDelta);

      tx.update(doc(db, 'users', match.player1Id), p1Upd);
      tx.set(doc(db, 'leaderboard', match.player1Id), p1Upd, { merge: true });
      tx.update(doc(db, 'users', match.player2Id), p2Upd);
      tx.set(doc(db, 'leaderboard', match.player2Id), p2Upd, { merge: true });

      // 6. Write immutable audit log
      tx.set(
        doc(collection(db, 'matchAuditLogs')),
        buildAuditPayload({
          match,
          organizerId,
          actor: reviewer,
          actorRole: isAdminActor ? 'admin' : 'organizer',
          action: isCorrection ? 'RESULT_CORRECTED' : 'RESULT_VERIFIED',
          details: isCorrection
            ? `Verified score officially corrected from ${prevScoreLabel} to ${sA} – ${sB}. Standings delta recalculated safely.`
            : `Result officially verified as ${match.player1Name} ${sA} – ${sB} ${match.player2Name}. Standings updated once.`,
          reason: cleanReason,
          previousState: match.resultStatus || match.status,
          newState: 'Verified',
        })
      );
    });
  } catch (err) {
    if (err instanceof Error && !err.message.toLowerCase().includes('permission')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `matchVerification/${matchId}`);
  }

  await notifyMany([matchSnapData.player1Id, matchSnapData.player2Id], () => ({
    title: isCorrection ? 'Official Result Corrected' : 'Match Result Verified',
    message: `${matchSnapData.player1Name} ${sA} – ${sB} ${matchSnapData.player2Name} (${matchSnapData.tournamentName}). Reason: ${cleanReason}`,
    link: `/matches/${matchSnapData.id}`,
    type: 'success',
  }));

  return { isCorrection };
}

/**
 * Organizer / Admin rejects an invalid report without deleting the immutable submission records.
 * Increments submissionRound so players can cleanly submit fresh reports if needed.
 */
export async function rejectMatchReport({
  matchId,
  reason,
  reviewer,
  isAdminActor = false,
}: {
  matchId: string;
  reason: string;
  reviewer: UserProfile;
  isAdminActor?: boolean;
}): Promise<void> {
  const cleanReason = reason.trim();
  if (cleanReason.length < 3) {
    throw new Error('A rejection reason (at least 3 characters) is required.');
  }

  let matchSnapData!: Match;
  try {
    await runTransaction(db, async (tx) => {
      const mRef = doc(db, 'matches', matchId);
      const dRef = doc(db, 'matchDisputes', matchId);
      const vRef = doc(db, 'matchVerification', matchId);
      const [mSnap, dSnap] = await Promise.all([tx.get(mRef), tx.get(dRef)]);
      if (!mSnap.exists()) throw new Error('Match not found.');
      const match = { id: mSnap.id, ...(mSnap.data() as Omit<Match, 'id'>) };
      matchSnapData = match;

      if (match.status === 'Completed' || match.resultStatus === 'Verified') {
        throw new Error('Cannot reject a verified result. Use Official Correction instead.');
      }

      const nextRound = Math.max(1, Number(match.submissionRound || 1)) + 1;
      const participants = uniqueIds([match.player1Id, match.player2Id, match.organizerId || reviewer.uid]);

      tx.update(mRef, {
        status: 'In Progress',
        resultStatus: 'Rejected',
        player1Score: null,
        player2Score: null,
        penaltyWinnerId: null,
        scoresMatched: null,
        submissionRound: nextRound,
        updatedAt: serverTimestamp(),
      });

      tx.set(vRef, {
        matchId: match.id,
        tournamentId: match.tournamentId,
        tournamentName: match.tournamentName,
        participants,
        finalPlayerAScore: 0,
        finalPlayerBScore: 0,
        penaltyWinnerId: null,
        winnerId: null,
        winnerName: null,
        verifiedBy: reviewer.uid,
        verifiedByName: reviewer.username.slice(0, 40),
        verificationReason: cleanReason.slice(0, 600),
        verificationStatus: 'Rejected',
        revision: nextRound - 1,
        previousScore: '',
        verifiedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (dSnap.exists()) {
        tx.update(dRef, {
          status: 'Rejected',
          resolutionReason: cleanReason.slice(0, 600),
          resolvedBy: reviewer.uid,
          resolvedByName: reviewer.username.slice(0, 40),
          resolvedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(
        doc(collection(db, 'matchAuditLogs')),
        buildAuditPayload({
          match,
          organizerId: match.organizerId || reviewer.uid,
          actor: reviewer,
          actorRole: isAdminActor ? 'admin' : 'organizer',
          action: 'REPORT_REJECTED',
          details: `Submitted report rejected. Previous submissions remain archived. Fresh round v${nextRound} opened.`,
          reason: cleanReason,
          previousState: match.resultStatus || match.status,
          newState: 'Rejected',
        })
      );
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `matches/${matchId}`);
  }

  await notifyMany([matchSnapData.player1Id, matchSnapData.player2Id], () => ({
    title: 'Match Report Rejected',
    message: `Report for ${matchSnapData.player1Name} vs ${matchSnapData.player2Name} was rejected: ${cleanReason}. Both players may submit again.`,
    link: `/matches/${matchSnapData.id}/submit`,
    type: 'warning',
  }));
}

export async function updateMatchReportingDeadline({
  match,
  deadline,
  reviewer,
  isAdminActor = false,
}: {
  match: Match;
  deadline: string;
  reviewer: UserProfile;
  isAdminActor?: boolean;
}): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      tx.update(doc(db, 'matches', match.id), {
        reportingDeadline: deadline.trim(),
        updatedAt: serverTimestamp(),
      });
      tx.set(
        doc(collection(db, 'matchAuditLogs')),
        buildAuditPayload({
          match,
          organizerId: match.organizerId || reviewer.uid,
          actor: reviewer,
          actorRole: isAdminActor ? 'admin' : 'organizer',
          action: 'DEADLINE_UPDATED',
          details: deadline.trim()
            ? `Reporting deadline set to ${deadline.trim()}.`
            : 'Reporting deadline cleared.',
          previousState: match.reportingDeadline || 'None',
          newState: deadline.trim() || 'None',
        })
      );
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `matches/${match.id}`);
  }
}

export async function fetchMatchSubmissions(matchId: string, uid: string, isAdmin: boolean): Promise<MatchSubmission[]> {
  const q = isAdmin
    ? query(collection(db, 'matchSubmissions'), where('matchId', '==', matchId), limit(40))
    : query(
        collection(db, 'matchSubmissions'),
        where('matchId', '==', matchId),
        where('participants', 'array-contains', uid),
        limit(40)
      );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MatchSubmission, 'id'>) }));
}

export async function fetchMatchAuditLogs(matchId: string, uid: string, isAdmin: boolean): Promise<MatchAuditLog[]> {
  const q = isAdmin
    ? query(collection(db, 'matchAuditLogs'), where('matchId', '==', matchId), limit(60))
    : query(
        collection(db, 'matchAuditLogs'),
        where('matchId', '==', matchId),
        where('participants', 'array-contains', uid),
        limit(60)
      );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MatchAuditLog, 'id'>) }));
}

export async function fetchMatchDispute(matchId: string): Promise<MatchDispute | null> {
  const snap = await getDoc(doc(db, 'matchDisputes', matchId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...(snap.data() as Omit<MatchDispute, 'id'>) };
}

export async function fetchMatchVerification(matchId: string): Promise<MatchVerificationRecord | null> {
  const snap = await getDoc(doc(db, 'matchVerification', matchId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...(snap.data() as Omit<MatchVerificationRecord, 'id'>) };
}
