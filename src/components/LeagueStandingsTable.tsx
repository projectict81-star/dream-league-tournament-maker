import React from 'react';
import { Link } from 'react-router-dom';
import { Star, Trophy } from 'lucide-react';
import type { StandingRow } from '../types';
import { TeamCrest } from './ChampionshipVisuals';

export interface LeagueStandingsTableProps {
  title: string;
  subtitle?: string;
  rows: StandingRow[];
  /** Number of top positions highlighted as qualifying for the next stage (e.g., 2 in groups). */
  qualifyCount?: number;
  /** Highlight bottom 2 rows as relegation zone (for full league tables with >=6 teams). */
  showRelegation?: boolean;
  /** Optional favourite team userId to highlight across the table and bracket. */
  favouriteTeamId?: string | null;
  onToggleFavouriteTeam?: (userId: string) => void;
}

export default function LeagueStandingsTable({
  title,
  subtitle,
  rows,
  qualifyCount = 0,
  showRelegation = false,
  favouriteTeamId = null,
  onToggleFavouriteTeam,
}: LeagueStandingsTableProps) {
  const relegationStart = showRelegation && rows.length >= 6 ? rows.length - 2 : -1;

  return (
    <div className="rounded-2xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] overflow-hidden">
      <div className="px-5 py-4 border-b border-white/[0.14] flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display italic text-2xl font-bold uppercase text-white tracking-tight">
            {title}
          </h3>
          {subtitle && <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        <span className="text-[11px] font-medium text-slate-400 tabular-nums">
          {rows.length} {rows.length === 1 ? 'Team' : 'Teams'} · W=3 D=1 L=0
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="px-5 py-8 text-center text-sm text-slate-400">
          No standings data yet. Verified match results automatically update this table.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left min-w-[640px]">
            <thead className="border-b border-white/[0.14] bg-white/[0.03] text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold w-14">Pos</th>
                <th className="px-4 py-3 font-semibold">Team</th>
                <th className="px-2.5 py-3 text-right font-semibold w-12">MP</th>
                <th className="px-2.5 py-3 text-right font-semibold w-12">W</th>
                <th className="px-2.5 py-3 text-right font-semibold w-12">D</th>
                <th className="px-2.5 py-3 text-right font-semibold w-12">L</th>
                <th className="px-2.5 py-3 text-right font-semibold w-12">GF</th>
                <th className="px-2.5 py-3 text-right font-semibold w-12">GA</th>
                <th className="px-2.5 py-3 text-right font-semibold w-14">GD</th>
                <th className="px-4 py-3 text-right font-bold text-[#22d3ee] w-16">PTS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.09] tabular-nums">
              {rows.map((r, i) => {
                const pos = i + 1;
                const isFirst = pos === 1 && r.played > 0;
                const isQualifying = qualifyCount > 0 && pos <= qualifyCount;
                const isRelegation = relegationStart >= 0 && i >= relegationStart;
                const isFav = Boolean(favouriteTeamId && favouriteTeamId === r.userId);

                const rowTint = isFav
                  ? 'bg-[#22d3ee]/10'
                  : isFirst
                  ? 'bg-[#f5b82e]/[0.06]'
                  : isQualifying
                  ? 'bg-[#22c55e]/[0.04]'
                  : isRelegation
                  ? 'bg-rose-500/[0.05]'
                  : '';

                const posColor = isFirst
                  ? 'text-[#f5b82e]'
                  : isQualifying
                  ? 'text-[#22c55e]'
                  : isRelegation
                  ? 'text-rose-400'
                  : 'text-slate-300';

                const edgeIndicator = isFirst
                  ? 'bg-[#f5b82e]'
                  : isQualifying
                  ? 'bg-[#22c55e]'
                  : isRelegation
                  ? 'bg-rose-400'
                  : 'bg-transparent';

                const gdFormatted = r.gd > 0 ? `+${r.gd}` : `${r.gd}`;
                const gdColor =
                  r.gd > 0 ? 'text-[#22c55e]' : r.gd < 0 ? 'text-rose-400' : 'text-slate-400';

                return (
                  <tr
                    key={r.userId}
                    className={`group transition-colors hover:bg-white/[0.08] ${rowTint}`}
                  >
                    <td className="px-4 py-3 relative">
                      <span
                        className={`absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full ${edgeIndicator}`}
                        aria-hidden="true"
                      />
                      <span className={`inline-flex items-center gap-1 font-mono font-bold ${posColor}`}>
                        {pos}
                        {isFirst && <Trophy className="w-3 h-3 text-[#f5b82e]" aria-label="Leader" />}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <Link
                          to={`/profile/${r.userId}`}
                          className="flex items-center gap-2.5 min-w-0 font-semibold text-white hover:text-[#22d3ee] transition-colors"
                        >
                          <TeamCrest
                            name={r.username}
                            photoURL={r.photoURL}
                            size="sm"
                            highlighted={isFav}
                            isChampion={isFirst}
                          />
                          <span className="truncate">{r.username}</span>
                        </Link>
                        {onToggleFavouriteTeam && (
                          <button
                            type="button"
                            onClick={() => onToggleFavouriteTeam(r.userId)}
                            title={isFav ? 'Unfollow team' : 'Follow team progression'}
                            aria-label={isFav ? `Unfollow ${r.username}` : `Follow ${r.username}`}
                            className={`p-1.5 rounded-md transition-colors shrink-0 ${
                              isFav
                                ? 'text-[#f5b82e] bg-[#f5b82e]/15'
                                : 'text-slate-500 opacity-70 hover:opacity-100 hover:text-[#f5b82e]'
                            }`}
                          >
                            <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="px-2.5 py-3 text-right font-mono text-slate-300">{r.played}</td>
                    <td className="px-2.5 py-3 text-right font-mono text-slate-200">{r.wins}</td>
                    <td className="px-2.5 py-3 text-right font-mono text-slate-400">{r.draws}</td>
                    <td className="px-2.5 py-3 text-right font-mono text-slate-400">{r.losses}</td>
                    <td className="px-2.5 py-3 text-right font-mono text-slate-300">{r.gf}</td>
                    <td className="px-2.5 py-3 text-right font-mono text-slate-300">{r.ga}</td>
                    <td className={`px-2.5 py-3 text-right font-mono font-medium ${gdColor}`}>
                      {gdFormatted}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-extrabold text-white text-base">
                      {r.points}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Subtle Key & Tie-Breaker Note */}
      <div className="px-5 py-3 border-t border-white/[0.1] flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-400">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#f5b82e]" aria-hidden="true" />
            1st Place / Leader
          </span>
          {qualifyCount > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#22c55e]" aria-hidden="true" />
              Top {qualifyCount} Qualify
            </span>
          )}
          {relegationStart >= 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-rose-400" aria-hidden="true" />
              Relegation Zone
            </span>
          )}
        </div>
        <span>Tie-breaker: PTS → GD → GF → W</span>
      </div>
    </div>
  );
}
