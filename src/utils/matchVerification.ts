import type {
  Match,
  MatchResultStatus,
  MatchStatsSnapshot,
  MatchStatus,
} from '../types';

export function isValidEvidenceUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.length > 500) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function sanitizeScore(val: unknown): number {
  const n = Number(val);
  if (!Number.isInteger(n) || n < 0 || n > 99) {
    throw new Error('Scores must be whole numbers between 0 and 99.');
  }
  return n;
}

export function getPlayerSlot(
  match: Pick<Match, 'player1Id' | 'player2Id'>,
  uid: string
): 'playerA' | 'playerB' | null {
  if (match.player1Id && uid === match.player1Id) return 'playerA';
  if (match.player2Id && uid === match.player2Id) return 'playerB';
  return null;
}

/**
 * Maps a player's self-reported (myGoals, opponentGoals) into canonical (playerAScore, playerBScore).
 */
export function mapPerspectiveScore(
  slot: 'playerA' | 'playerB',
  myGoals: number,
  opponentGoals: number
): { playerAScore: number; playerBScore: number } {
  const mine = sanitizeScore(myGoals);
  const opp = sanitizeScore(opponentGoals);
  return slot === 'playerA'
    ? { playerAScore: mine, playerBScore: opp }
    : { playerAScore: opp, playerBScore: mine };
}

export function compareTwoSubmissions(
  a: { playerAScore: number; playerBScore: number; penaltyWinnerId?: string | null },
  b: { playerAScore: number; playerBScore: number; penaltyWinnerId?: string | null }
): boolean {
  return (
    a.playerAScore === b.playerAScore &&
    a.playerBScore === b.playerBScore &&
    (a.penaltyWinnerId || null) === (b.penaltyWinnerId || null)
  );
}

export function buildMatchStatsSnapshot({
  player1Id,
  player2Id,
  player1Score,
  player2Score,
  penaltyWinnerId,
}: {
  player1Id: string;
  player2Id: string;
  player1Score: number;
  player2Score: number;
  penaltyWinnerId?: string | null;
}): {
  winnerId: string | null;
  snapshot: MatchStatsSnapshot;
} {
  let winnerId: string | null = null;
  if (player1Score > player2Score) winnerId = player1Id;
  else if (player2Score > player1Score) winnerId = player2Id;
  else if (penaltyWinnerId) winnerId = penaltyWinnerId;

  const isDraw = !winnerId && player1Score === player2Score;
  const p1Win = winnerId === player1Id ? 1 : 0;
  const p2Win = winnerId === player2Id ? 1 : 0;
  const p1Draw = isDraw ? 1 : 0;
  const p2Draw = isDraw ? 1 : 0;
  const p1Loss = winnerId === player2Id ? 1 : 0;
  const p2Loss = winnerId === player1Id ? 1 : 0;

  return {
    winnerId,
    snapshot: {
      player1Id,
      player2Id,
      player1Score,
      player2Score,
      winnerId,
      p1Win,
      p1Draw,
      p1Loss,
      p1Points: p1Win * 3 + p1Draw,
      p2Win,
      p2Draw,
      p2Loss,
      p2Points: p2Win * 3 + p2Draw,
    },
  };
}

export interface StatsDelta {
  playedDelta: number;
  p1WinsDelta: number;
  p1DrawsDelta: number;
  p1LossesDelta: number;
  p1PointsDelta: number;
  p2WinsDelta: number;
  p2DrawsDelta: number;
  p2LossesDelta: number;
  p2PointsDelta: number;
}

/**
 * Computes exact incremental delta when verifying a match for the first time (prev == null)
 * OR safely recalculates the difference when officially correcting an already-verified result.
 */
export function computeStatsDelta(
  prev: MatchStatsSnapshot | null | undefined,
  next: MatchStatsSnapshot
): StatsDelta {
  if (!prev) {
    return {
      playedDelta: 1,
      p1WinsDelta: next.p1Win,
      p1DrawsDelta: next.p1Draw,
      p1LossesDelta: next.p1Loss,
      p1PointsDelta: next.p1Points,
      p2WinsDelta: next.p2Win,
      p2DrawsDelta: next.p2Draw,
      p2LossesDelta: next.p2Loss,
      p2PointsDelta: next.p2Points,
    };
  }
  return {
    playedDelta: 0,
    p1WinsDelta: next.p1Win - prev.p1Win,
    p1DrawsDelta: next.p1Draw - prev.p1Draw,
    p1LossesDelta: next.p1Loss - prev.p1Loss,
    p1PointsDelta: next.p1Points - prev.p1Points,
    p2WinsDelta: next.p2Win - prev.p2Win,
    p2DrawsDelta: next.p2Draw - prev.p2Draw,
    p2LossesDelta: next.p2Loss - prev.p2Loss,
    p2PointsDelta: next.p2Points - prev.p2Points,
  };
}

export function mapResultStatusToLegacyMatchStatus(status: MatchResultStatus): MatchStatus {
  switch (status) {
    case 'Verified':
      return 'Completed';
    case 'Disputed':
    case 'Awaiting Player Response':
    case 'Under Organizer Review':
      return 'Disputed';
    case 'Awaiting Opponent Confirmation':
    case 'Matched – Pending Verification':
      return 'Awaiting Verification';
    case 'Rejected':
    case 'Awaiting Results':
    default:
      return 'In Progress';
  }
}

export function deriveDisplayResultStatus(match: Match): MatchResultStatus {
  if (match.resultStatus) return match.resultStatus;
  if (match.status === 'Completed') return 'Verified';
  if (match.status === 'Disputed') return 'Disputed';
  if (match.status === 'Awaiting Verification') {
    return match.scoresMatched === true
      ? 'Matched – Pending Verification'
      : 'Awaiting Opponent Confirmation';
  }
  return 'Awaiting Results';
}

export function getSubmissionDocId(matchId: string, playerId: string, version: number): string {
  return `${matchId}_${playerId}_v${version}`;
}

export function isMatchVerifiedForStandings(
  match: Pick<Match, 'status' | 'resultStatus' | 'isBye' | 'player1Score' | 'player2Score'>
): boolean {
  if (match.isBye || match.player1Score === null || match.player2Score === null) return false;
  if (match.resultStatus) return match.resultStatus === 'Verified' && match.status === 'Completed';
  return match.status === 'Completed';
}

export function getResultStatusTone(status: MatchResultStatus): {
  text: string;
  bg: string;
  border: string;
} {
  switch (status) {
    case 'Verified':
      return {
        text: 'text-[#22c55e]',
        bg: 'bg-[#22c55e]/12',
        border: 'border-[#22c55e]/40',
      };
    case 'Matched – Pending Verification':
      return {
        text: 'text-[#22d3ee]',
        bg: 'bg-[#22d3ee]/12',
        border: 'border-[#22d3ee]/40',
      };
    case 'Awaiting Opponent Confirmation':
      return {
        text: 'text-[#f5b82e]',
        bg: 'bg-[#f5b82e]/12',
        border: 'border-[#f5b82e]/40',
      };
    case 'Disputed':
      return {
        text: 'text-[#ef4444]',
        bg: 'bg-[#ef4444]/12',
        border: 'border-[#ef4444]/40',
      };
    case 'Awaiting Player Response':
      return {
        text: 'text-orange-300',
        bg: 'bg-orange-500/12',
        border: 'border-orange-400/40',
      };
    case 'Under Organizer Review':
      return {
        text: 'text-[#a78bfa]',
        bg: 'bg-[#a78bfa]/12',
        border: 'border-[#a78bfa]/40',
      };
    case 'Rejected':
      return {
        text: 'text-rose-300',
        bg: 'bg-rose-500/12',
        border: 'border-rose-400/40',
      };
    case 'Awaiting Results':
    default:
      return {
        text: 'text-slate-300',
        bg: 'bg-white/[0.06]',
        border: 'border-white/[0.14]',
      };
  }
}

export function evaluateSubmissionOutcome({
  existingOpponent,
  incoming,
  autoPublishOnMatch,
}: {
  existingOpponent: { playerAScore: number; playerBScore: number; penaltyWinnerId?: string | null } | null;
  incoming: { playerAScore: number; playerBScore: number; penaltyWinnerId?: string | null };
  autoPublishOnMatch: boolean;
}): {
  matched: boolean | null;
  resultStatus: MatchResultStatus;
  legacyStatus: MatchStatus;
  autoVerify: boolean;
} {
  if (!existingOpponent) {
    return {
      matched: null,
      resultStatus: 'Awaiting Opponent Confirmation',
      legacyStatus: 'Awaiting Verification',
      autoVerify: false,
    };
  }

  const matched = compareTwoSubmissions(existingOpponent, incoming);
  if (!matched) {
    return {
      matched: false,
      resultStatus: 'Disputed',
      legacyStatus: 'Disputed',
      autoVerify: false,
    };
  }

  if (autoPublishOnMatch) {
    return {
      matched: true,
      resultStatus: 'Verified',
      legacyStatus: 'Completed',
      autoVerify: true,
    };
  }

  return {
    matched: true,
    resultStatus: 'Matched – Pending Verification',
    legacyStatus: 'Awaiting Verification',
    autoVerify: false,
  };
}
