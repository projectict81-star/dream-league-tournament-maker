import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  ChevronRight,
  KeyRound,
  Star,
  Trophy,
} from 'lucide-react';
import type { Match } from '../types';
import { formatDate } from '../utils/constants';
import { getNextMatchInfo } from '../utils/tournamentEngine';
import { ChampionshipTrophy, TeamCrest } from './ChampionshipVisuals';
import { Modal, StatusText } from './UI';

export interface KnockoutBracketProps {
  matches: Match[];
  championId?: string | null;
  championName?: string | null;
  /** Optional favourite team userId to illuminate their progression path. */
  favouriteTeamId?: string | null;
  onToggleFavouriteTeam?: (teamId: string) => void;
  /** When true, renders non-clickable sample preview cards (used on Create Tournament). */
  isPreview?: boolean;
  /** Show DLS room code inside quick match modal when viewer is participant/admin. */
  showRoomCodes?: boolean;
}

const BASE_SLOT_PX = 122;

export default function KnockoutBracket({
  matches,
  championId = null,
  championName = null,
  favouriteTeamId = null,
  onToggleFavouriteTeam,
  isPreview = false,
  showRoomCodes = false,
}: KnockoutBracketProps) {
  const [selectedRound, setSelectedRound] = useState<string>('ALL');
  const [activeMatch, setActiveMatch] = useState<Match | null>(null);

  const knockoutMatches = useMemo(
    () => matches.filter((m) => m.stage === 'knockout'),
    [matches]
  );

  const rounds = useMemo(() => {
    const grouped = new Map<number, { label: string; roundNumber: number; matches: Match[] }>();
    knockoutMatches.forEach((m) => {
      const rNum = m.roundNumber || 1;
      if (!grouped.has(rNum)) {
        grouped.set(rNum, { label: m.round || `Round ${rNum}`, roundNumber: rNum, matches: [] });
      }
      grouped.get(rNum)!.matches.push(m);
    });
    return Array.from(grouped.values())
      .sort((a, b) => a.roundNumber - b.roundNumber)
      .map((r) => ({
        ...r,
        matches: r.matches.sort((a, b) => (a.bracketIndex || 0) - (b.bracketIndex || 0)),
      }));
  }, [knockoutMatches]);

  // Collect all known participating teams for quick favourite selector
  const teamOptions = useMemo(() => {
    const map = new Map<string, string>();
    knockoutMatches.forEach((m) => {
      if (m.player1Id && m.player1Name && m.player1Name !== 'TBD' && m.player1Name !== 'BYE') {
        map.set(m.player1Id, m.player1Name);
      }
      if (m.player2Id && m.player2Name && m.player2Name !== 'TBD' && m.player2Name !== 'BYE') {
        map.set(m.player2Id, m.player2Name);
      }
    });
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [knockoutMatches]);

  if (rounds.length === 0) {
    return (
      <div className="rounded-2xl border border-white/[0.14] bg-white/[0.05] px-6 py-10 text-center">
        <ChampionshipTrophy size="md" className="mx-auto mb-3 opacity-60" />
        <p className="text-sm font-medium text-slate-300">No knockout bracket generated yet.</p>
        <p className="text-xs text-slate-500 mt-1">
          The tournament tree will appear automatically once fixtures are generated.
        </p>
      </div>
    );
  }

  const finalRound = rounds[rounds.length - 1];
  const finalMatch = finalRound?.matches[0] || null;
  const resolvedChampionName =
    championName || (finalMatch?.status === 'Completed' ? finalMatch.winnerName : null);
  const resolvedChampionId =
    championId || (finalMatch?.status === 'Completed' ? finalMatch.winnerId : null);
  const resolvedChampionAvatar =
    resolvedChampionId && finalMatch
      ? finalMatch.player1Id === resolvedChampionId
        ? finalMatch.player1Avatar
        : finalMatch.player2Id === resolvedChampionId
        ? finalMatch.player2Avatar
        : ''
      : '';

  const activeRoundLabel =
    rounds.find((r) => r.matches.some((m) => !m.isBye && m.status !== 'Completed'))?.label ||
    (resolvedChampionName ? 'Champion' : finalRound.label);

  const r0Count = rounds[0].matches.length;
  const treeHeight = Math.max(240, r0Count * BASE_SLOT_PX);

  const nextInfo = activeMatch ? getNextMatchInfo(activeMatch, knockoutMatches) : null;

  return (
    <div className="space-y-4">
      {/* Interactive Bracket Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* Round Switcher (great on mobile & desktop) */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
          <button
            type="button"
            onClick={() => setSelectedRound('ALL')}
            className={`min-h-[38px] px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap border transition-colors ${
              selectedRound === 'ALL'
                ? 'bg-[#22d3ee]/15 border-[#22d3ee]/60 text-[#22d3ee]'
                : 'bg-white/[0.05] border-white/[0.12] text-slate-300 hover:text-white hover:border-white/25'
            }`}
          >
            Full Tree
          </button>
          {rounds.map((r) => {
            const isActiveStage = r.label === activeRoundLabel;
            const isSelected = selectedRound === r.label;
            return (
              <button
                key={r.roundNumber}
                type="button"
                onClick={() => setSelectedRound(r.label)}
                className={`min-h-[38px] px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap border transition-colors ${
                  isSelected
                    ? 'bg-[#22d3ee]/15 border-[#22d3ee]/60 text-[#22d3ee]'
                    : isActiveStage && !isPreview
                    ? 'bg-[#f5b82e]/10 border-[#f5b82e]/40 text-[#f5b82e]'
                    : 'bg-white/[0.05] border-white/[0.12] text-slate-300 hover:text-white hover:border-white/25'
                }`}
              >
                {r.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setSelectedRound('CHAMPION')}
            className={`min-h-[38px] px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap border inline-flex items-center gap-1.5 transition-colors ${
              selectedRound === 'CHAMPION'
                ? 'bg-[#f5b82e]/20 border-[#f5b82e]/60 text-[#f5b82e]'
                : 'bg-white/[0.05] border-white/[0.12] text-slate-300 hover:text-[#f5b82e] hover:border-[#f5b82e]/40'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" /> Champion
          </button>
        </div>

        {/* Favourite Team Tracker / Preview Notice */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isPreview && (
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#f5b82e]">
              Preview Mode · Sample Slots
            </span>
          )}
          {!isPreview && onToggleFavouriteTeam && teamOptions.length > 0 && (
            <div className="flex items-center gap-2">
              <Star
                className={`w-3.5 h-3.5 ${
                  favouriteTeamId ? 'text-[#f5b82e] fill-[#f5b82e]' : 'text-slate-400'
                }`}
              />
              <select
                value={favouriteTeamId || ''}
                onChange={(e) => onToggleFavouriteTeam(e.target.value)}
                aria-label="Follow a team in bracket"
                className="min-h-[38px] rounded-lg bg-white/[0.07] border border-white/[0.14] px-3 py-1.5 text-xs text-white focus:border-[#22d3ee] focus:outline-none"
              >
                <option value="">Follow a Team...</option>
                {teamOptions.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Connected Horizontal Tournament Tree (Full Tree Mode) */}
      {selectedRound === 'ALL' && (
        <div className="rounded-2xl border border-white/[0.14] bg-white/[0.04] backdrop-blur-[14px] p-4 sm:p-6 overflow-x-auto">
          <div className="flex items-start min-w-max">
            {rounds.map((round, rIdx) => {
              const isFinal = rIdx === rounds.length - 1;
              const isCurrentRound = !isPreview && round.label === activeRoundLabel;

              return (
                <React.Fragment key={round.roundNumber}>
                  <div className="flex flex-col shrink-0 w-[236px]">
                    {/* Column Round Header */}
                    <div className="mb-4 px-1 flex items-center justify-between">
                      <div>
                        <p
                          className={`text-xs font-extrabold uppercase tracking-[0.14em] ${
                            isFinal
                              ? 'text-[#f5b82e]'
                              : isCurrentRound
                              ? 'text-[#22d3ee]'
                              : 'text-slate-300'
                          }`}
                        >
                          {round.label}
                        </p>
                        <p className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
                          {round.matches.length}{' '}
                          {round.matches.length === 1 ? 'Match' : 'Matches'}
                          {isCurrentRound ? ' · Active Round' : ''}
                        </p>
                      </div>
                      {isFinal && <Trophy className="w-4 h-4 text-[#f5b82e]" />}
                    </div>

                    {/* Vertically Aligned Bracket Match Slots with Connector Arms */}
                    <div
                      className="flex flex-col justify-around relative"
                      style={{ height: `${treeHeight}px` }}
                    >
                      {round.matches.map((match, mIdx) => {
                        const isEven = mIdx % 2 === 0;
                        const isFavMatch = Boolean(
                          favouriteTeamId &&
                            (match.player1Id === favouriteTeamId ||
                              match.player2Id === favouriteTeamId)
                        );
                        const winnerIsFav = Boolean(
                          favouriteTeamId && match.winnerId === favouriteTeamId
                        );
                        const lineColor = winnerIsFav
                          ? 'bg-[#22d3ee]'
                          : match.status === 'Completed' && !match.isBye
                          ? 'bg-white/35'
                          : 'bg-white/[0.16]';
                        const leftLineColor = isFavMatch
                          ? 'bg-[#22d3ee]/80'
                          : 'bg-white/[0.16]';

                        return (
                          <div
                            key={match.id}
                            className="relative flex-1 flex items-center"
                          >
                            {/* Incoming Left Horizontal Connector */}
                            {rIdx > 0 && (
                              <span
                                aria-hidden="true"
                                className={`absolute -left-5 top-1/2 -translate-y-1/2 w-5 h-[2px] ${leftLineColor}`}
                              />
                            )}

                            {/* Match Box Card */}
                            <BracketMatchCard
                              match={match}
                              isFinal={isFinal}
                              isPreview={isPreview}
                              favouriteTeamId={favouriteTeamId}
                              onSelect={() => {
                                if (!isPreview) setActiveMatch(match);
                              }}
                            />

                            {/* Outgoing Right Connector + Vertical Pair Elbow */}
                            {!isFinal && (
                              <>
                                <span
                                  aria-hidden="true"
                                  className={`absolute -right-5 top-1/2 -translate-y-1/2 w-5 h-[2px] ${lineColor}`}
                                />
                                <span
                                  aria-hidden="true"
                                  className={`absolute -right-5 w-[2px] ${
                                    isEven ? 'top-1/2 bottom-0' : 'top-0 bottom-1/2'
                                  } ${
                                    winnerIsFav ? 'bg-[#22d3ee]/80' : 'bg-white/[0.2]'
                                  }`}
                                />
                              </>
                            )}

                            {/* Final -> Champion Golden Connector */}
                            {isFinal && (
                              <span
                                aria-hidden="true"
                                className={`absolute -right-10 top-1/2 -translate-y-1/2 w-10 h-[2px] ${
                                  resolvedChampionName
                                    ? 'bg-[#f5b82e]'
                                    : 'bg-[#f5b82e]/35'
                                }`}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Spacer Column hosting Connector Lines */}
                  <div className="w-10 shrink-0" aria-hidden="true" />
                </React.Fragment>
              );
            })}

            {/* Champion Presentation Pedestal */}
            <div className="flex flex-col shrink-0 w-[212px]">
              <div className="mb-4 px-1">
                <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#f5b82e]">
                  Champion
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">
                  {resolvedChampionName ? 'Title Winner' : 'Awaiting Final'}
                </p>
              </div>
              <div
                className="flex items-center justify-center"
                style={{ height: `${treeHeight}px` }}
              >
                <ChampionPedestal
                  championName={resolvedChampionName}
                  championAvatar={resolvedChampionAvatar}
                  isPreview={isPreview}
                  isFav={Boolean(
                    favouriteTeamId &&
                      resolvedChampionId &&
                      favouriteTeamId === resolvedChampionId
                  )}
                />
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 mt-4 flex items-center justify-between gap-2">
            <span>Scroll horizontally to inspect the full tournament tree.</span>
            {!isPreview && <span>Select any match card for details &amp; next opponent.</span>}
          </p>
        </div>
      )}

      {/* Single Round View (Clean Stacked Layout for Mobile & Round Switching) */}
      {selectedRound !== 'ALL' && selectedRound !== 'CHAMPION' && (
        <div className="rounded-2xl border border-white/[0.14] bg-white/[0.04] backdrop-blur-[14px] p-4 sm:p-6 space-y-4">
          {rounds
            .filter((r) => r.label === selectedRound)
            .map((round) => (
              <div key={round.roundNumber} className="space-y-4">
                <div className="flex items-center justify-between border-b border-white/[0.1] pb-3">
                  <div>
                    <h3 className="font-display italic text-2xl font-bold uppercase text-white">
                      {round.label}
                    </h3>
                    <p className="text-xs text-slate-400">
                      {round.matches.length}{' '}
                      {round.matches.length === 1 ? 'Match' : 'Matches'}
                      {!isPreview && round.label === activeRoundLabel ? ' · Current Stage' : ''}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {round.matches.map((match) => (
                    <BracketMatchCard
                      key={match.id}
                      match={match}
                      isFinal={round.roundNumber === finalRound.roundNumber}
                      isPreview={isPreview}
                      favouriteTeamId={favouriteTeamId}
                      fullWidth
                      onSelect={() => {
                        if (!isPreview) setActiveMatch(match);
                      }}
                    />
                  ))}
                </div>
              </div>
            ))}
        </div>
      )}

      {/* Dedicated Champion Showcase Tab */}
      {selectedRound === 'CHAMPION' && (
        <div className="rounded-2xl border border-[#f5b82e]/35 bg-gradient-to-br from-[#f5b82e]/12 via-white/[0.04] to-transparent p-8 flex flex-col items-center text-center gap-4">
          <ChampionPedestal
            championName={resolvedChampionName}
            championAvatar={resolvedChampionAvatar}
            isPreview={isPreview}
            expanded
          />
          {finalMatch && !isPreview && (
            <button
              type="button"
              onClick={() => setActiveMatch(finalMatch)}
              className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-white/[0.18] bg-white/[0.06] text-xs font-semibold text-white hover:border-[#f5b82e]/60 hover:text-[#f5b82e] transition-colors"
            >
              Inspect Final Match <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Interactive Quick Match Inspection Modal */}
      <Modal
        open={Boolean(activeMatch)}
        onClose={() => setActiveMatch(null)}
        title={activeMatch ? `${activeMatch.round} · Match Details` : 'Match Details'}
      >
        {activeMatch && (
          <div className="space-y-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <StatusText status={activeMatch.isBye ? 'Completed' : activeMatch.status} />
              <span>
                {activeMatch.isBye
                  ? 'Automatic BYE Advance'
                  : activeMatch.scheduledDate
                  ? formatDate(activeMatch.scheduledDate)
                  : 'Date TBD'}
              </span>
            </div>

            {/* Scoreboard */}
            <div className="rounded-xl border border-white/[0.12] bg-white/[0.05] p-5">
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                <div className="flex flex-col items-center text-center gap-2 min-w-0">
                  <TeamCrest
                    name={activeMatch.player1Name}
                    photoURL={activeMatch.player1Avatar}
                    size="lg"
                    isTBD={activeMatch.player1Name === 'TBD'}
                    isBye={activeMatch.player1Name === 'BYE'}
                    isChampion={
                      activeMatch.status === 'Completed' &&
                      activeMatch.winnerId === activeMatch.player1Id
                    }
                    highlighted={favouriteTeamId === activeMatch.player1Id}
                  />
                  <p className="text-sm font-bold text-white truncate w-full">
                    {activeMatch.player1Name}
                  </p>
                  {onToggleFavouriteTeam &&
                    activeMatch.player1Id &&
                    activeMatch.player1Name !== 'TBD' && (
                      <button
                        type="button"
                        onClick={() => onToggleFavouriteTeam(activeMatch.player1Id!)}
                        className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                          favouriteTeamId === activeMatch.player1Id
                            ? 'text-[#f5b82e]'
                            : 'text-slate-400 hover:text-[#f5b82e]'
                        }`}
                      >
                        <Star
                          className={`w-3 h-3 ${
                            favouriteTeamId === activeMatch.player1Id ? 'fill-current' : ''
                          }`}
                        />
                        {favouriteTeamId === activeMatch.player1Id ? 'Following' : 'Follow'}
                      </button>
                    )}
                </div>

                <div className="text-center px-2">
                  {activeMatch.isBye ? (
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      BYE
                    </span>
                  ) : activeMatch.player1Score !== null && activeMatch.player2Score !== null ? (
                    <div>
                      <p className="font-mono text-3xl font-extrabold text-white tabular-nums tracking-tight">
                        {activeMatch.player1Score} - {activeMatch.player2Score}
                      </p>
                      {activeMatch.penaltyWinnerId && (
                        <p className="text-[10px] font-semibold uppercase text-[#f5b82e] mt-1">
                          Decided on Penalties
                        </p>
                      )}
                    </div>
                  ) : (
                    <span className="font-display italic text-xl font-bold text-slate-400">
                      VS
                    </span>
                  )}
                </div>

                <div className="flex flex-col items-center text-center gap-2 min-w-0">
                  <TeamCrest
                    name={activeMatch.player2Name}
                    photoURL={activeMatch.player2Avatar}
                    size="lg"
                    isTBD={activeMatch.player2Name === 'TBD'}
                    isBye={activeMatch.player2Name === 'BYE'}
                    isChampion={
                      activeMatch.status === 'Completed' &&
                      activeMatch.winnerId === activeMatch.player2Id
                    }
                    highlighted={favouriteTeamId === activeMatch.player2Id}
                  />
                  <p className="text-sm font-bold text-white truncate w-full">
                    {activeMatch.player2Name}
                  </p>
                  {onToggleFavouriteTeam &&
                    activeMatch.player2Id &&
                    activeMatch.player2Name !== 'TBD' && (
                      <button
                        type="button"
                        onClick={() => onToggleFavouriteTeam(activeMatch.player2Id!)}
                        className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                          favouriteTeamId === activeMatch.player2Id
                            ? 'text-[#f5b82e]'
                            : 'text-slate-400 hover:text-[#f5b82e]'
                        }`}
                      >
                        <Star
                          className={`w-3 h-3 ${
                            favouriteTeamId === activeMatch.player2Id ? 'fill-current' : ''
                          }`}
                        />
                        {favouriteTeamId === activeMatch.player2Id ? 'Following' : 'Follow'}
                      </button>
                    )}
                </div>
              </div>

              {activeMatch.winnerName && (
                <div className="mt-4 pt-3 border-t border-white/[0.1] flex items-center justify-center gap-2 text-xs">
                  <Check className="w-3.5 h-3.5 text-[#22c55e]" />
                  <span className="text-slate-300">Winner:</span>
                  <span className="font-bold text-[#f5b82e]">{activeMatch.winnerName}</span>
                </div>
              )}
            </div>

            {/* Progression / Next Opponent */}
            {nextInfo?.nextMatch && (
              <div className="rounded-lg border border-white/[0.1] bg-white/[0.03] px-4 py-3 text-xs flex items-center justify-between gap-2">
                <div>
                  <p className="text-slate-400">Winner Advances To</p>
                  <p className="text-white font-semibold mt-0.5">{nextInfo.nextMatch.round}</p>
                </div>
                <div className="text-right">
                  <p className="text-slate-400">Next Opponent</p>
                  <p className="text-[#22d3ee] font-semibold mt-0.5">
                    {nextInfo.opponentName || 'TBD'}
                  </p>
                </div>
              </div>
            )}

            {showRoomCodes && activeMatch.dlsRoomCode && !activeMatch.isBye && (
              <div className="rounded-lg border border-[#22d3ee]/25 bg-[#22d3ee]/[0.06] px-4 py-2.5 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <KeyRound className="w-3.5 h-3.5 text-[#22d3ee]" /> DLS Room Code
                </span>
                <span className="font-mono font-bold tracking-widest text-white">
                  {activeMatch.dlsRoomCode}
                </span>
              </div>
            )}

            {!activeMatch.isBye && (
              <Link
                to={`/matches/${activeMatch.id}`}
                onClick={() => setActiveMatch(null)}
                className="w-full py-2.5 rounded-lg btn-glass-primary text-sm font-bold flex items-center justify-center gap-1.5"
              >
                Open Match Centre <ChevronRight className="w-4 h-4" />
              </Link>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

function BracketMatchCard({
  match,
  isFinal,
  isPreview,
  favouriteTeamId,
  fullWidth = false,
  onSelect,
}: {
  match: Match;
  isFinal: boolean;
  isPreview: boolean;
  favouriteTeamId: string | null;
  fullWidth?: boolean;
  onSelect: () => void;
}) {
  const isCompleted = match.status === 'Completed';
  const hasWinner = Boolean(match.winnerId);
  const p1Won = hasWinner && match.winnerId === match.player1Id;
  const p2Won = hasWinner && match.winnerId === match.player2Id;
  const p1IsFav = Boolean(favouriteTeamId && match.player1Id === favouriteTeamId);
  const p2IsFav = Boolean(favouriteTeamId && match.player2Id === favouriteTeamId);
  const hasFav = p1IsFav || p2IsFav;

  const borderClass = hasFav
    ? 'border-[#22d3ee] ring-1 ring-[#22d3ee]/40'
    : isFinal
    ? 'border-[#f5b82e]/50'
    : isCompleted && !match.isBye
    ? 'border-white/[0.22]'
    : 'border-white/[0.12]';

  const statusLabel = match.isBye
    ? 'BYE'
    : isCompleted
    ? 'Final'
    : match.status === 'Disputed'
    ? 'Disputed'
    : match.status === 'Awaiting Verification'
    ? 'Pending Verify'
    : match.status === 'In Progress'
    ? 'Live'
    : 'Upcoming';

  const statusColor = match.isBye
    ? 'text-slate-500'
    : isCompleted
    ? 'text-[#22c55e]'
    : match.status === 'Disputed'
    ? 'text-rose-400'
    : match.status === 'Awaiting Verification'
    ? 'text-[#f5b82e]'
    : match.status === 'In Progress'
    ? 'text-[#22d3ee]'
    : 'text-slate-400';

  const content = (
    <>
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/[0.08] text-[10px]">
        <span className="font-mono text-slate-500 tabular-nums">
          M{(match.bracketIndex || 0) + 1}
          {match.penaltyWinnerId ? ' · PEN' : ''}
        </span>
        <span className={`font-semibold uppercase tracking-wider ${statusColor}`}>
          {statusLabel}
        </span>
      </div>

      <div className="divide-y divide-white/[0.07]">
        <BracketTeamRow
          name={match.player1Name}
          avatar={match.player1Avatar}
          score={match.player1Score}
          won={p1Won}
          lost={p2Won}
          isFav={p1IsFav}
          isBye={match.player1Name === 'BYE'}
          isTBD={match.player1Name === 'TBD'}
          isPenaltyWinner={Boolean(match.penaltyWinnerId && match.penaltyWinnerId === match.player1Id)}
        />
        <BracketTeamRow
          name={match.player2Name}
          avatar={match.player2Avatar}
          score={match.player2Score}
          won={p2Won}
          lost={p1Won}
          isFav={p2IsFav}
          isBye={match.player2Name === 'BYE'}
          isTBD={match.player2Name === 'TBD'}
          isPenaltyWinner={Boolean(match.penaltyWinnerId && match.penaltyWinnerId === match.player2Id)}
        />
      </div>
    </>
  );

  const sharedClasses = `${
    fullWidth ? 'w-full' : 'w-[236px]'
  } text-left rounded-xl border ${borderClass} bg-[#091224]/85 backdrop-blur-[12px] overflow-hidden transition-all ${
    isPreview
      ? 'cursor-default'
      : 'cursor-pointer hover:border-[#22d3ee]/70 hover:bg-[#0d1933]/95 focus:outline-none focus:ring-2 focus:ring-[#22d3ee]/60'
  } ${match.isBye ? 'opacity-75' : ''}`;

  if (isPreview) {
    return <div className={sharedClasses}>{content}</div>;
  }

  return (
    <button type="button" onClick={onSelect} className={sharedClasses}>
      {content}
    </button>
  );
}

function BracketTeamRow({
  name,
  avatar,
  score,
  won,
  lost,
  isFav,
  isBye,
  isTBD,
  isPenaltyWinner,
}: {
  name: string;
  avatar?: string;
  score: number | null;
  won: boolean;
  lost: boolean;
  isFav: boolean;
  isBye: boolean;
  isTBD: boolean;
  isPenaltyWinner: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors ${
        won
          ? 'bg-[#22d3ee]/[0.09]'
          : isFav
          ? 'bg-[#22d3ee]/[0.06]'
          : ''
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <TeamCrest
          name={name}
          photoURL={avatar}
          size="xs"
          highlighted={isFav}
          isChampion={false}
          isBye={isBye}
          isTBD={isTBD}
        />
        <span
          className={`truncate ${
            won
              ? 'font-bold text-white'
              : isFav
              ? 'font-semibold text-[#22d3ee]'
              : lost || isBye || isTBD
              ? 'text-slate-500'
              : 'font-medium text-slate-200'
          }`}
        >
          {name || 'TBD'}
        </span>
        {isPenaltyWinner && (
          <span className="text-[9px] font-bold text-[#f5b82e] shrink-0">(P)</span>
        )}
      </div>

      <span
        className={`font-mono text-xs tabular-nums shrink-0 flex items-center gap-1 ${
          won ? 'font-extrabold text-[#22d3ee]' : lost ? 'text-slate-500' : 'text-slate-400'
        }`}
      >
        {score !== null && score !== undefined ? score : isBye ? '—' : ''}
        {won && score === null && <Check className="w-3 h-3 text-[#22c55e]" />}
      </span>
    </div>
  );
}

function ChampionPedestal({
  championName,
  championAvatar,
  isPreview,
  isFav = false,
  expanded = false,
}: {
  championName: string | null;
  championAvatar?: string;
  isPreview: boolean;
  isFav?: boolean;
  expanded?: boolean;
}) {
  const hasChamp = Boolean(championName && !isPreview);
  return (
    <div
      className={`rounded-2xl border ${
        hasChamp
          ? isFav
            ? 'border-[#22d3ee] bg-gradient-to-b from-[#f5b82e]/20 to-[#091224]/90 shadow-[0_0_28px_rgba(245,184,46,0.22)]'
            : 'border-[#f5b82e]/65 bg-gradient-to-b from-[#f5b82e]/18 to-[#091224]/90 shadow-[0_0_28px_rgba(245,184,46,0.18)]'
          : 'border-white/[0.14] border-dashed bg-white/[0.04]'
      } ${expanded ? 'w-full max-w-sm p-8' : 'w-full p-5'} flex flex-col items-center text-center gap-3`}
    >
      <ChampionshipTrophy size={expanded ? 'xl' : 'lg'} />
      {hasChamp ? (
        <>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#f5b82e]">
            Champion
          </p>
          <div className="flex items-center gap-2.5">
            <TeamCrest
              name={championName}
              photoURL={championAvatar}
              size={expanded ? 'md' : 'sm'}
              isChampion
            />
            <span
              className={`font-display italic font-extrabold uppercase text-white ${
                expanded ? 'text-2xl' : 'text-lg'
              }`}
            >
              {championName}
            </span>
          </div>
        </>
      ) : (
        <>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">
            {isPreview ? 'Champion Slot' : 'Champion TBD'}
          </p>
          <p className="text-xs text-slate-500">
            {isPreview
              ? 'Winner of the Final lifts the trophy here.'
              : 'Decided upon completion of the Final.'}
          </p>
        </>
      )}
    </div>
  );
}
