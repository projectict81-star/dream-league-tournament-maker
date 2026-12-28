import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import type { LeaderboardEntry, Match, StandingRow, Tournament, TournamentParticipant } from '../types';
import { COUNTRIES } from '../utils/constants';
import { calculateStandings } from '../utils/tournamentEngine';
import { Avatar, Spinner } from '../components/UI';

type LeaderboardMode = 'global' | 'tournament' | 'country' | 'wins' | 'active';

export default function LeaderboardPage() {
  const [players, setPlayers] = useState<LeaderboardEntry[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [tournamentRows, setTournamentRows] = useState<StandingRow[]>([]);
  const [mode, setMode] = useState<LeaderboardMode>('global');
  const [countryFilter, setCountryFilter] = useState('Uganda');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const [lbSnap, tSnap] = await Promise.all([
          getDocs(query(collection(db, 'leaderboard'), limit(200))),
          getDocs(query(collection(db, 'tournaments'), limit(100))),
        ]);
        if (!active) return;
        setPlayers(
          lbSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LeaderboardEntry, 'id'>) }))
        );
        const tList = tSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tournament, 'id'>) }));
        setTournaments(tList);
        if (tList[0]) setSelectedTournamentId(tList[0].id);
      } catch (err) {
        console.error('Leaderboard load error:', err);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (mode !== 'tournament' || !selectedTournamentId) return;
    let active = true;
    async function loadTournamentLeaderboard() {
      const [pSnap, mSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'tournamentParticipants'),
            where('tournamentId', '==', selectedTournamentId),
            where('status', '==', 'approved'),
            limit(100)
          )
        ),
        getDocs(
          query(
            collection(db, 'matches'),
            where('tournamentId', '==', selectedTournamentId),
            limit(500)
          )
        ),
      ]);
      if (!active) return;
      const pList = pSnap.docs.map((d) => d.data() as TournamentParticipant);
      const mList = mSnap.docs.map((d) => d.data() as Match);
      setTournamentRows(calculateStandings(pList, mList));
    }
    void loadTournamentLeaderboard();
    return () => {
      active = false;
    };
  }, [mode, selectedTournamentId]);

  const sortedPlayers = [...players]
    .filter((p) => (mode === 'country' ? p.country === countryFilter : true))
    .sort((a, b) => {
      if (mode === 'wins')
        return (b.wins || 0) - (a.wins || 0) || (b.totalPoints || 0) - (a.totalPoints || 0);
      if (mode === 'active')
        return (
          (b.matchesPlayed || 0) - (a.matchesPlayed || 0) ||
          (b.tournamentsPlayed || 0) - (a.tournamentsPlayed || 0)
        );
      return (b.totalPoints || 0) - (a.totalPoints || 0) || (b.wins || 0) - (a.wins || 0);
    });

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.14] pb-5">
        <h1 className="font-display text-4xl font-bold text-white">Leaderboards</h1>
        <p className="text-sm text-slate-400 mt-1">
          Rankings update automatically when verified match results are approved.
        </p>
      </div>

      {/* Category Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 p-1 bg-white/[0.06] backdrop-blur-[15px] border border-white/[0.14] rounded-lg">
          {[
            { key: 'global', label: 'Global' },
            { key: 'tournament', label: 'Tournament' },
            { key: 'country', label: 'Country' },
            { key: 'wins', label: 'Most Wins' },
            { key: 'active', label: 'Most Active' },
          ].map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setMode(t.key as LeaderboardMode)}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === t.key
                  ? 'bg-white/[0.08] backdrop-blur-[12px] text-[#22d3ee]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {mode === 'country' && (
          <select
            aria-label="Select country"
            value={countryFilter}
            onChange={(e) => setCountryFilter(e.target.value)}
            className="rounded-lg bg-white/[0.06] backdrop-blur-[15px] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
          >
            {COUNTRIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}

        {mode === 'tournament' && (
          <select
            aria-label="Select tournament"
            value={selectedTournamentId}
            onChange={(e) => setSelectedTournamentId(e.target.value)}
            className="rounded-lg bg-white/[0.06] backdrop-blur-[15px] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
          >
            {tournaments.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <Spinner text="Loading rankings..." />
      ) : mode === 'tournament' ? (
        <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-white/[0.14] text-xs text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Rank</th>
                <th className="px-4 py-3 font-medium">Player</th>
                <th className="px-3 py-3 text-right font-medium">Played</th>
                <th className="px-3 py-3 text-right font-medium">W</th>
                <th className="px-3 py-3 text-right font-medium">D</th>
                <th className="px-3 py-3 text-right font-medium">L</th>
                <th className="px-4 py-3 text-right font-semibold text-[#22d3ee]">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.12] tabular-nums">
              {tournamentRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    No verified results recorded for this tournament yet.
                  </td>
                </tr>
              ) : (
                tournamentRows.map((r, i) => (
                  <tr key={r.userId} className="hover:bg-white/[0.09] backdrop-blur-[12px]">
                    <td
                      className={`px-4 py-3 font-mono font-bold ${
                        i === 0
                          ? 'text-[#F5B82E]'
                          : i === 1
                          ? 'text-slate-200'
                          : i === 2
                          ? 'text-amber-500'
                          : 'text-[#22d3ee]'
                      }`}
                    >
                      {i + 1}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        to={`/profile/${r.userId}`}
                        className="font-semibold text-white hover:text-[#22d3ee]"
                      >
                        {r.username}
                      </Link>
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-slate-300">{r.played}</td>
                    <td className="px-3 py-3 text-right font-mono text-slate-300">{r.wins}</td>
                    <td className="px-3 py-3 text-right font-mono text-slate-300">{r.draws}</td>
                    <td className="px-3 py-3 text-right font-mono text-slate-300">{r.losses}</td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-white">
                      {r.points}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-white/[0.14] text-xs text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Rank</th>
                <th className="px-4 py-3 font-medium">Player</th>
                <th className="px-4 py-3 font-medium">Country</th>
                <th className="px-3 py-3 text-right font-medium">Played</th>
                <th className="px-3 py-3 text-right font-medium">Wins</th>
                <th className="px-3 py-3 text-right font-medium">Losses</th>
                <th className="px-3 py-3 text-right font-medium">Draws</th>
                <th className="px-4 py-3 text-right font-semibold text-[#F5B82E]">Total Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.12] tabular-nums">
              {sortedPlayers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    No players found for this filter yet.
                  </td>
                </tr>
              ) : (
                sortedPlayers.map((p, idx) => (
                  <tr key={p.id} className="hover:bg-white/[0.09] backdrop-blur-[12px]">
                    <td
                      className={`px-4 py-3 font-mono font-bold ${
                        idx === 0
                          ? 'text-[#F5B82E]'
                          : idx === 1
                          ? 'text-slate-200'
                          : idx === 2
                          ? 'text-amber-500'
                          : 'text-[#22d3ee]'
                      }`}
                    >
                      {idx + 1}
                    </td>
                    <td className="px-4 py-3">
                      <Link to={`/profile/${p.id}`} className="flex items-center gap-3">
                        <Avatar src={p.photoURL} name={p.username} size="sm" />
                        <span className="font-semibold text-white hover:text-[#22d3ee]">
                          {p.username}
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-slate-300">{p.country}</td>
                    <td className="px-3 py-3 text-right font-mono text-slate-300">
                      {p.matchesPlayed || 0}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-[#22C55E] font-semibold">
                      {p.wins || 0}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-slate-300">
                      {p.losses || 0}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-slate-300">
                      {p.draws || 0}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-white">
                      {p.totalPoints || 0}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
