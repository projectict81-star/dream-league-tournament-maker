import { collection, doc } from 'firebase/firestore';
import { db } from '../firebase';
import type { GroupAssignment, Match, StandingRow, Tournament, TournamentParticipant } from '../types';
import { generateDlsMatchCode } from './constants';
import { isMatchVerifiedForStandings } from './matchVerification';

function nextUniqueCode(used: Set<string>): string {
  let code = generateDlsMatchCode();
  while (used.has(code)) {
    code = generateDlsMatchCode();
  }
  used.add(code);
  return code;
}

export function shuffleArray<T>(list: T[]): T[] {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function getRoundName(roundIndex: number, totalRounds: number): string {
  const remaining = totalRounds - roundIndex;
  if (remaining === 1) return 'Final';
  if (remaining === 2) return 'Semi-Final';
  if (remaining === 3) return 'Quarter-Final';
  if (remaining === 4) return 'Round of 16';
  if (remaining === 5) return 'Round of 32';
  if (remaining === 6) return 'Round of 64';
  return `Round ${roundIndex + 1}`;
}

export function generateKnockoutFixtures(
  tournament: Pick<Tournament, 'id' | 'name' | 'startDate'>,
  participants: TournamentParticipant[]
): Match[] {
  const shuffled = shuffleArray(participants);
  const count = shuffled.length;
  let bracketSize = 2;
  while (bracketSize < count) bracketSize *= 2;

  const totalRounds = Math.log2(bracketSize);
  const seeded: (TournamentParticipant | null)[] = [...shuffled];
  while (seeded.length < bracketSize) {
    seeded.push(null);
  }

  const rounds: Match[][] = [];
  const usedCodes = new Set<string>();
  for (let r = 0; r < totalRounds; r += 1) {
    const matchesInRound = bracketSize / Math.pow(2, r + 1);
    const roundMatches: Match[] = [];
    for (let m = 0; m < matchesInRound; m += 1) {
      const ref = doc(collection(db, 'matches'));
      roundMatches.push({
        id: ref.id,
        tournamentId: tournament.id,
        tournamentName: tournament.name,
        stage: 'knockout',
        groupName: null,
        roundNumber: r + 1,
        round: getRoundName(r, totalRounds),
        bracketIndex: m,
        player1Id: null,
        player1Name: 'TBD',
        player1Avatar: '',
        player2Id: null,
        player2Name: 'TBD',
        player2Avatar: '',
        player1Score: null,
        player2Score: null,
        penaltyWinnerId: null,
        winnerId: null,
        winnerName: null,
        status: 'Upcoming',
        scheduledDate: tournament.startDate || '',
        dlsRoomCode: nextUniqueCode(usedCodes),
        nextMatchId: null,
        nextMatchSlot: null,
        isBye: false,
      });
    }
    rounds.push(roundMatches);
  }

  for (let r = 0; r < totalRounds - 1; r += 1) {
    for (let m = 0; m < rounds[r].length; m += 1) {
      const nextIdx = Math.floor(m / 2);
      rounds[r][m].nextMatchId = rounds[r + 1][nextIdx].id;
      rounds[r][m].nextMatchSlot = m % 2 === 0 ? 'player1' : 'player2';
    }
  }

  const r0 = rounds[0];
  for (let m = 0; m < r0.length; m += 1) {
    const p1 = seeded[m];
    const p2 = seeded[bracketSize - 1 - m];

    r0[m].player1Id = p1 ? p1.userId : null;
    r0[m].player1Name = p1 ? p1.username : 'BYE';
    r0[m].player1Avatar = p1 ? p1.photoURL || '' : '';

    r0[m].player2Id = p2 ? p2.userId : null;
    r0[m].player2Name = p2 ? p2.username : 'BYE';
    r0[m].player2Avatar = p2 ? p2.photoURL || '' : '';

    const advanceBye = (winner: TournamentParticipant) => {
      r0[m].status = 'Completed';
      r0[m].isBye = true;
      r0[m].winnerId = winner.userId;
      r0[m].winnerName = winner.username;
      if (r0[m].nextMatchId && rounds[1]) {
        const nextRoundMatch = rounds[1].find((x) => x.id === r0[m].nextMatchId);
        if (nextRoundMatch) {
          if (r0[m].nextMatchSlot === 'player1') {
            nextRoundMatch.player1Id = winner.userId;
            nextRoundMatch.player1Name = winner.username;
            nextRoundMatch.player1Avatar = winner.photoURL || '';
          } else {
            nextRoundMatch.player2Id = winner.userId;
            nextRoundMatch.player2Name = winner.username;
            nextRoundMatch.player2Avatar = winner.photoURL || '';
          }
        }
      }
    };

    if (p1 && !p2) advanceBye(p1);
    else if (!p1 && p2) advanceBye(p2);
  }

  return rounds.flat();
}

export function generateRoundRobinFixtures(
  tournament: Pick<Tournament, 'id' | 'name' | 'startDate'>,
  participants: TournamentParticipant[],
  stage: 'league' | 'group' = 'league',
  groupName: string | null = null
): Match[] {
  const list: (TournamentParticipant | null)[] = shuffleArray(participants);
  if (list.length % 2 !== 0) {
    list.push(null);
  }

  const n = list.length;
  const roundsCount = n - 1;
  const half = n / 2;
  const rotating = list.slice(1);
  const fixed = list[0];
  const matches: Match[] = [];
  const usedCodes = new Set<string>();

  for (let r = 0; r < roundsCount; r += 1) {
    const roundPlayers = [fixed, ...rotating];
    for (let i = 0; i < half; i += 1) {
      const p1 = roundPlayers[i];
      const p2 = roundPlayers[n - 1 - i];
      if (!p1 || !p2) continue;

      const homeFirst = r % 2 === 0;
      const home = homeFirst ? p1 : p2;
      const away = homeFirst ? p2 : p1;
      const ref = doc(collection(db, 'matches'));

      matches.push({
        id: ref.id,
        tournamentId: tournament.id,
        tournamentName: tournament.name,
        stage,
        groupName,
        roundNumber: r + 1,
        round: groupName ? `${groupName} · Matchday ${r + 1}` : `Matchday ${r + 1}`,
        bracketIndex: matches.length,
        player1Id: home.userId,
        player1Name: home.username,
        player1Avatar: home.photoURL || '',
        player2Id: away.userId,
        player2Name: away.username,
        player2Avatar: away.photoURL || '',
        player1Score: null,
        player2Score: null,
        penaltyWinnerId: null,
        winnerId: null,
        winnerName: null,
        status: 'Upcoming',
        scheduledDate: tournament.startDate || '',
        dlsRoomCode: nextUniqueCode(usedCodes),
        nextMatchId: null,
        nextMatchSlot: null,
        isBye: false,
      });
    }
    const popped = rotating.pop();
    if (popped !== undefined) rotating.unshift(popped);
  }

  return matches;
}

export function generateGroupStageFixtures(
  tournament: Pick<Tournament, 'id' | 'name' | 'startDate'>,
  participants: TournamentParticipant[]
): { matches: Match[]; groupAssignments: GroupAssignment[] } {
  const shuffled = shuffleArray(participants);
  const count = shuffled.length;

  let groupCount = 2;
  if (count >= 12 && count < 20) groupCount = 4;
  else if (count >= 20) groupCount = Math.min(8, Math.floor(count / 4));
  if (count < 6) groupCount = 2;

  const groupLabels = 'ABCDEFGH'.split('').slice(0, groupCount);
  const groups = groupLabels.map((label) => ({
    name: `Group ${label}`,
    players: [] as TournamentParticipant[],
  }));

  shuffled.forEach((p, idx) => {
    groups[idx % groupCount].players.push(p);
  });

  const allMatches: Match[] = [];
  groups.forEach((g) => {
    if (g.players.length >= 2) {
      allMatches.push(...generateRoundRobinFixtures(tournament, g.players, 'group', g.name));
    }
  });

  return {
    matches: allMatches,
    groupAssignments: groups.map((g) => ({
      name: g.name,
      playerIds: g.players.map((p) => p.userId),
    })),
  };
}

export function calculateStandings(
  participants: Pick<TournamentParticipant, 'userId' | 'username' | 'photoURL'>[],
  matches: Pick<Match, 'status' | 'isBye' | 'player1Score' | 'player2Score' | 'player1Id' | 'player2Id' | 'groupName'>[],
  groupName: string | null = null
): StandingRow[] {
  const tableMap: Record<string, StandingRow> = {};

  participants.forEach((p) => {
    tableMap[p.userId] = {
      userId: p.userId,
      username: p.username,
      photoURL: p.photoURL || '',
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      gf: 0,
      ga: 0,
      gd: 0,
      points: 0,
    };
  });

  matches
    .filter(
      (m) =>
        isMatchVerifiedForStandings(m) &&
        (!groupName || m.groupName === groupName)
    )
    .forEach((m) => {
      if (!m.player1Id || !m.player2Id) return;
      const p1 = tableMap[m.player1Id];
      const p2 = tableMap[m.player2Id];
      if (!p1 || !p2) return;

      const s1 = Number(m.player1Score);
      const s2 = Number(m.player2Score);

      p1.played += 1;
      p2.played += 1;
      p1.gf += s1;
      p1.ga += s2;
      p2.gf += s2;
      p2.ga += s1;

      if (s1 > s2) {
        p1.wins += 1;
        p1.points += 3;
        p2.losses += 1;
      } else if (s2 > s1) {
        p2.wins += 1;
        p2.points += 3;
        p1.losses += 1;
      } else {
        p1.draws += 1;
        p2.draws += 1;
        p1.points += 1;
        p2.points += 1;
      }
      p1.gd = p1.gf - p1.ga;
      p2.gd = p2.gf - p2.ga;
    });

  return Object.values(tableMap).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.gd !== a.gd) return b.gd - a.gd;
    if (b.gf !== a.gf) return b.gf - a.gf;
    if (b.wins !== a.wins) return b.wins - a.wins;
    return a.username.localeCompare(b.username);
  });
}

export interface BracketPreviewSummary {
  bracketSize: number;
  byes: number;
  rounds: number;
  roundNames: string[];
  groupCount: number;
  groupSizes: number[];
  qualifyPerGroup: number;
  knockoutTeamCount: number;
  totalMatches: number;
  warnings: string[];
}

export function getGroupCountForSize(count: number): number {
  if (count < 4) return 1;
  if (count < 6) return 2;
  if (count >= 12 && count < 20) return 4;
  if (count >= 20) return Math.min(8, Math.floor(count / 4));
  return 2;
}

export function getNextPowerOfTwo(n: number): number {
  let size = 2;
  while (size < Math.max(2, n)) size *= 2;
  return size;
}

export function computeBracketPreview(
  format: Tournament['format'],
  rawParticipants: number
): BracketPreviewSummary {
  const count = Math.max(2, Math.min(64, Math.floor(Number(rawParticipants) || 2)));
  const warnings: string[] = [];

  if (format === 'Knockout') {
    const bracketSize = getNextPowerOfTwo(count);
    const byes = bracketSize - count;
    const rounds = Math.log2(bracketSize);
    const roundNames = Array.from({ length: rounds }, (_, r) => getRoundName(r, rounds));
    if (byes > 0) {
      warnings.push(
        `${byes} first-round ${byes === 1 ? 'BYE' : 'BYEs'} will automatically advance top seeded slots.`
      );
    }
    return {
      bracketSize,
      byes,
      rounds,
      roundNames,
      groupCount: 0,
      groupSizes: [],
      qualifyPerGroup: 0,
      knockoutTeamCount: count,
      totalMatches: count - 1,
      warnings,
    };
  }

  if (format === 'League') {
    const totalMatches = (count * (count - 1)) / 2;
    const rounds = count % 2 === 0 ? count - 1 : count;
    if (count > 20) {
      warnings.push(
        `A ${count}-team single round-robin schedules ${totalMatches} matches. Consider Group Stage followed by Knockout for faster completion.`
      );
    }
    return {
      bracketSize: 0,
      byes: 0,
      rounds,
      roundNames: [`${rounds} Matchdays`],
      groupCount: 1,
      groupSizes: [count],
      qualifyPerGroup: 1,
      knockoutTeamCount: 0,
      totalMatches,
      warnings,
    };
  }

  // Group Stage or Group Stage followed by Knockout
  const groupCount = getGroupCountForSize(count);
  const groupSizes = Array.from({ length: groupCount }, () => 0);
  for (let i = 0; i < count; i += 1) {
    groupSizes[i % groupCount] += 1;
  }
  const groupMatches = groupSizes.reduce((sum, sz) => sum + (sz * (sz - 1)) / 2, 0);
  const qualifyPerGroup = 2;

  if (count < 4) {
    warnings.push('Group Stage works best with at least 4 participants (2 groups of 2 or more).');
  }

  if (format === 'Group Stage') {
    return {
      bracketSize: 0,
      byes: 0,
      rounds: Math.max(...groupSizes) - (Math.max(...groupSizes) % 2 === 0 ? 1 : 0),
      roundNames: Array.from({ length: groupCount }, (_, i) => `Group ${'ABCDEFGH'[i]}`),
      groupCount,
      groupSizes,
      qualifyPerGroup,
      knockoutTeamCount: 0,
      totalMatches: groupMatches,
      warnings,
    };
  }

  // Group Stage followed by Knockout
  const knockoutTeamCount = Math.min(count, groupCount * qualifyPerGroup);
  const bracketSize = getNextPowerOfTwo(knockoutTeamCount);
  const byes = Math.max(0, bracketSize - knockoutTeamCount);
  const koRounds = Math.log2(bracketSize);
  const roundNames = [
    'Group Stage',
    ...Array.from({ length: koRounds }, (_, r) => getRoundName(r, koRounds)),
  ];
  if (count < 6) {
    warnings.push('Recommend at least 6–8 participants for a balanced Group Stage + Knockout cup.');
  }
  if (byes > 0) {
    warnings.push(
      `Knockout stage will include ${byes} ${byes === 1 ? 'BYE' : 'BYEs'} to balance the ${bracketSize}-slot bracket.`
    );
  }
  return {
    bracketSize,
    byes,
    rounds: koRounds + 1,
    roundNames,
    groupCount,
    groupSizes,
    qualifyPerGroup,
    knockoutTeamCount,
    totalMatches: groupMatches + Math.max(0, knockoutTeamCount - 1),
    warnings,
  };
}

/**
 * Pure preview generator — NEVER saved to Firestore.
 * Uses clearly labeled placeholder slots so organizers can inspect tree structure before creating.
 */
export function buildPreviewKnockoutMatches(
  format: Tournament['format'],
  rawParticipants: number
): Match[] {
  const summary = computeBracketPreview(format, rawParticipants);
  const teamSlots =
    format === 'Group Stage followed by Knockout'
      ? Math.max(2, summary.knockoutTeamCount)
      : Math.max(2, Math.min(32, Math.floor(Number(rawParticipants) || 2)));

  const bracketSize = getNextPowerOfTwo(teamSlots);
  const totalRounds = Math.log2(bracketSize);

  const labels: (string | null)[] = Array.from({ length: teamSlots }, (_, idx) => {
    if (format === 'Group Stage followed by Knockout') {
      const groupIdx = Math.floor(idx / 2);
      const rank = idx % 2 === 0 ? 'Winner' : 'Runner-up';
      const letter = 'ABCDEFGH'[groupIdx] || `${groupIdx + 1}`;
      return `${rank} Grp ${letter}`;
    }
    return `Seed ${idx + 1}`;
  });
  while (labels.length < bracketSize) labels.push(null);

  const rounds: Match[][] = [];
  for (let r = 0; r < totalRounds; r += 1) {
    const matchesInRound = bracketSize / Math.pow(2, r + 1);
    const roundMatches: Match[] = [];
    for (let m = 0; m < matchesInRound; m += 1) {
      roundMatches.push({
        id: `preview-r${r + 1}-m${m + 1}`,
        tournamentId: 'preview',
        tournamentName: 'Preview',
        stage: 'knockout',
        groupName: null,
        roundNumber: r + 1,
        round: getRoundName(r, totalRounds),
        bracketIndex: m,
        player1Id: null,
        player1Name: 'TBD',
        player1Avatar: '',
        player2Id: null,
        player2Name: 'TBD',
        player2Avatar: '',
        player1Score: null,
        player2Score: null,
        penaltyWinnerId: null,
        winnerId: null,
        winnerName: null,
        status: 'Upcoming',
        scheduledDate: '',
        nextMatchId: null,
        nextMatchSlot: null,
        isBye: false,
      });
    }
    rounds.push(roundMatches);
  }

  for (let r = 0; r < totalRounds - 1; r += 1) {
    for (let m = 0; m < rounds[r].length; m += 1) {
      const nextIdx = Math.floor(m / 2);
      rounds[r][m].nextMatchId = rounds[r + 1][nextIdx].id;
      rounds[r][m].nextMatchSlot = m % 2 === 0 ? 'player1' : 'player2';
    }
  }

  const r0 = rounds[0];
  for (let m = 0; m < r0.length; m += 1) {
    const l1 = labels[m];
    const l2 = labels[bracketSize - 1 - m];
    r0[m].player1Name = l1 || 'BYE';
    r0[m].player1Id = l1 ? `preview-${l1}` : null;
    r0[m].player2Name = l2 || 'BYE';
    r0[m].player2Id = l2 ? `preview-${l2}` : null;

    const advancePreviewBye = (slotName: string) => {
      r0[m].status = 'Completed';
      r0[m].isBye = true;
      r0[m].winnerId = `preview-${slotName}`;
      r0[m].winnerName = slotName;
      if (r0[m].nextMatchId && rounds[1]) {
        const nextMatch = rounds[1].find((x) => x.id === r0[m].nextMatchId);
        if (nextMatch) {
          if (r0[m].nextMatchSlot === 'player1') {
            nextMatch.player1Id = `preview-${slotName}`;
            nextMatch.player1Name = slotName;
          } else {
            nextMatch.player2Id = `preview-${slotName}`;
            nextMatch.player2Name = slotName;
          }
        }
      }
    };

    if (l1 && !l2) advancePreviewBye(l1);
    else if (!l1 && l2) advancePreviewBye(l2);
  }

  return rounds.flat();
}

export function getChampionshipStages(
  tournament: Pick<Tournament, 'format' | 'maxParticipants' | 'status'>,
  matches: Pick<Match, 'stage' | 'roundNumber' | 'round' | 'isBye'>[]
): string[] {
  const koMatches = matches.filter((m) => m.stage === 'knockout');
  const koRounds = Array.from(
    new Map(
      koMatches
        .sort((a, b) => (a.roundNumber || 0) - (b.roundNumber || 0))
        .map((m) => [m.roundNumber, m.round])
    ).values()
  );

  if (koRounds.length > 0) {
    const prefix =
      tournament.format === 'Group Stage followed by Knockout'
        ? ['Registration', 'Group Stage']
        : ['Registration'];
    return [...prefix, ...koRounds, 'Champion'];
  }

  if (tournament.format === 'League') {
    return ['Registration', 'League Stage', 'Champion'];
  }
  if (tournament.format === 'Group Stage') {
    return ['Registration', 'Group Stage', 'Champion'];
  }
  const preview = computeBracketPreview(tournament.format, tournament.maxParticipants);
  return ['Registration', ...preview.roundNames, 'Champion'];
}

export function getCurrentTournamentStage(
  tournament: Pick<Tournament, 'format' | 'status' | 'championName'>,
  matches: Pick<Match, 'stage' | 'roundNumber' | 'round' | 'status' | 'isBye'>[]
): string {
  if (tournament.status === 'Completed' || tournament.championName) {
    return 'Champion';
  }
  if (tournament.status === 'Registration Open' || tournament.status === 'Registration Closed') {
    return 'Registration';
  }
  const koMatches = matches
    .filter((m) => m.stage === 'knockout' && !m.isBye)
    .sort((a, b) => (a.roundNumber || 0) - (b.roundNumber || 0));

  if (koMatches.length > 0) {
    const activeMatch = koMatches.find((m) => m.status !== 'Completed');
    if (activeMatch) return activeMatch.round;
    return koMatches[koMatches.length - 1].round;
  }

  const groupMatches = matches.filter((m) => m.stage === 'group');
  if (groupMatches.length > 0) return 'Group Stage';
  if (tournament.format === 'League') return 'League Stage';
  if (tournament.format === 'Group Stage' || tournament.format === 'Group Stage followed by Knockout') {
    return 'Group Stage';
  }
  return 'Registration';
}

export function getNextMatchInfo(
  match: Match,
  allMatches: Match[]
): { nextMatch: Match | null; opponentName: string | null } {
  if (!match.nextMatchId) return { nextMatch: null, opponentName: null };
  const nextMatch = allMatches.find((m) => m.id === match.nextMatchId) || null;
  if (!nextMatch) return { nextMatch: null, opponentName: null };
  const opponentName =
    match.nextMatchSlot === 'player1' ? nextMatch.player2Name : nextMatch.player1Name;
  return {
    nextMatch,
    opponentName: opponentName && opponentName !== 'TBD' ? opponentName : null,
  };
}

