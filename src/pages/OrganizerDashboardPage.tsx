import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  LayoutDashboard,
  Megaphone,
  PlusCircle,
  RefreshCw,
  ShieldBan,
  Swords,
  Trophy,
  Users,
  XCircle,
} from 'lucide-react';
import { db, formatFirebaseError } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { Announcement, Match, Tournament, TournamentParticipant } from '../types';
import { canManageTournament } from '../utils/rbac';
import { setMatchPostponed, setTournamentPlayerEligibility } from '../services/rbacService';
import { Modal, Spinner, StatusText } from '../components/UI';

type OrgTab =
  | 'tournaments'
  | 'players'
  | 'matches'
  | 'disputes'
  | 'announcements'
  | 'analytics';

export default function OrganizerDashboardPage() {
  const { currentUser, userProfile, rbacSubject, isSuperAdmin, organizerRecord, canonicalRole } =
    useAuth();
  const { addToast } = useToast();

  const [tab, setTab] = useState<OrgTab>('tournaments');
  const [loading, setLoading] = useState(true);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [participants, setParticipants] = useState<TournamentParticipant[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [eligibilityTarget, setEligibilityTarget] = useState<{
    participant: TournamentParticipant;
    nextStatus: 'active' | 'suspended' | 'disqualified';
  } | null>(null);
  const [eligibilityReason, setEligibilityReason] = useState('');

  const [postponeTarget, setPostponeTarget] = useState<Match | null>(null);
  const [postponeReason, setPostponeReason] = useState('');

  const loadTournaments = useCallback(async () => {
    if (!currentUser) return;
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'tournaments'), limit(200)));
      const all = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tournament, 'id'>) }));
      const scoped = isSuperAdmin
        ? all
        : all.filter((t) => canManageTournament(t, rbacSubject));
      setTournaments(scoped);
      if (scoped.length > 0 && !scoped.some((t) => t.id === selectedTournamentId)) {
        setSelectedTournamentId(scoped[0].id);
      }
    } catch (err) {
      addToast(formatFirebaseError(err, 'Could not load your tournaments.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [currentUser, isSuperAdmin, rbacSubject, selectedTournamentId, addToast]);

  const loadTournamentDetails = useCallback(
    async (tid: string) => {
      if (!tid || !currentUser) {
        setParticipants([]);
        setMatches([]);
        setAnnouncements([]);
        return;
      }
      try {
        const [pSnap, mSnap, aSnap] = await Promise.all([
          getDocs(query(collection(db, 'tournamentParticipants'), where('tournamentId', '==', tid), limit(150))),
          getDocs(query(collection(db, 'matches'), where('tournamentId', '==', tid), limit(250))),
          getDocs(query(collection(db, 'announcements'), where('tournamentId', '==', tid), limit(60))),
        ]);
        setParticipants(
          pSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TournamentParticipant, 'id'>) }))
        );
        setMatches(
          mSnap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<Match, 'id'>) }))
            .filter((m) => !m.isBye)
            .sort((a, b) => (a.roundNumber || 0) - (b.roundNumber || 0))
        );
        setAnnouncements(
          aSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Announcement, 'id'>) }))
        );
      } catch (err) {
        addToast(formatFirebaseError(err, 'Could not load tournament details.'), 'error');
      }
    },
    [currentUser, addToast]
  );

  useEffect(() => {
    void loadTournaments();
  }, [loadTournaments]);

  useEffect(() => {
    if (selectedTournamentId) {
      void loadTournamentDetails(selectedTournamentId);
    }
  }, [selectedTournamentId, loadTournamentDetails]);

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === selectedTournamentId) || null,
    [tournaments, selectedTournamentId]
  );

  const disputes = useMemo(
    () =>
      matches.filter(
        (m) =>
          m.status === 'Disputed' ||
          m.status === 'Awaiting Verification' ||
          m.resultStatus === 'Disputed' ||
          m.resultStatus === 'Matched – Pending Verification' ||
          m.resultStatus === 'Under Organizer Review'
      ),
    [matches]
  );

  const stats = useMemo(() => {
    const approvedPlayers = participants.filter((p) => p.status === 'approved').length;
    const pendingPlayers = participants.filter((p) => p.status === 'pending').length;
    const disqualifiedPlayers = participants.filter(
      (p) => p.eligibilityStatus === 'disqualified' || p.eligibilityStatus === 'suspended'
    ).length;
    const completedMatches = matches.filter((m) => m.status === 'Completed').length;
    const disputedMatches = matches.filter(
      (m) => m.status === 'Disputed' || m.resultStatus === 'Disputed'
    ).length;
    const postponedMatches = matches.filter((m) => m.postponed).length;
    const completionPct = matches.length > 0 ? Math.round((completedMatches / matches.length) * 100) : 0;
    return {
      approvedPlayers,
      pendingPlayers,
      disqualifiedPlayers,
      totalMatches: matches.length,
      completedMatches,
      disputedMatches,
      postponedMatches,
      completionPct,
    };
  }, [participants, matches]);

  async function handleRegistrationDecision(
    p: TournamentParticipant,
    decision: 'approved' | 'rejected'
  ) {
    setBusyId(p.id);
    try {
      await updateDoc(doc(db, 'tournamentParticipants', p.id), {
        status: decision,
        updatedAt: serverTimestamp(),
      });
      addToast(`${p.username} ${decision}.`, decision === 'approved' ? 'success' : 'info');
      if (selectedTournamentId) await loadTournamentDetails(selectedTournamentId);
    } catch (err) {
      addToast(formatFirebaseError(err, 'Could not update player status.'), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveEligibility(e: React.FormEvent) {
    e.preventDefault();
    if (!eligibilityTarget || !selectedTournament || !currentUser || !userProfile) return;
    setBusyId(eligibilityTarget.participant.id);
    try {
      await setTournamentPlayerEligibility(
        eligibilityTarget.participant.id,
        selectedTournament,
        eligibilityTarget.participant.userId,
        eligibilityTarget.participant.username,
        eligibilityTarget.nextStatus,
        eligibilityReason,
        {
          uid: currentUser.uid,
          username: userProfile.username,
          email: userProfile.email,
          role: canonicalRole,
        }
      );
      addToast(
        `${eligibilityTarget.participant.username} updated to ${eligibilityTarget.nextStatus} in this tournament.`,
        'success'
      );
      setEligibilityTarget(null);
      setEligibilityReason('');
      await loadTournamentDetails(selectedTournament.id);
    } catch (err) {
      addToast(formatFirebaseError(err, 'Action failed.'), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleTogglePostpone(e: React.FormEvent) {
    e.preventDefault();
    if (!postponeTarget) return;
    setBusyId(postponeTarget.id);
    try {
      await setMatchPostponed(postponeTarget, !postponeTarget.postponed, postponeReason);
      addToast(
        postponeTarget.postponed ? 'Match unmarked as postponed.' : 'Match marked as postponed.',
        'success'
      );
      setPostponeTarget(null);
      setPostponeReason('');
      if (selectedTournamentId) await loadTournamentDetails(selectedTournamentId);
    } catch (err) {
      addToast(formatFirebaseError(err, 'Could not update match status.'), 'error');
    } finally {
      setBusyId(null);
    }
  }

  if (loading) return <Spinner text="Loading Organizer Hub..." />;

  const canCreate = isSuperAdmin || organizerRecord?.permissions?.canCreateTournaments !== false;
  const canAnnounce = isSuperAdmin || organizerRecord?.permissions?.canPublishAnnouncements !== false;
  const canVerify = isSuperAdmin || organizerRecord?.permissions?.canVerifyMatches !== false;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="border-b border-white/[0.14] pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#22d3ee] mb-1">
            <LayoutDashboard className="w-4 h-4" />
            <span>Tournament Organizer Dashboard</span>
          </p>
          <h1 className="font-display italic text-4xl font-extrabold uppercase text-white">
            Organizer Hub
          </h1>
          <p className="text-sm text-slate-300/85 mt-1 max-w-2xl">
            Manage only the tournaments you own or are assigned to — registrations, fixtures, match verification, disputes, and announcements.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              void loadTournaments();
              if (selectedTournamentId) void loadTournamentDetails(selectedTournamentId);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl btn-glass-secondary text-xs font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          {canCreate && (
            <Link
              to="/create-tournament"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold"
            >
              <PlusCircle className="w-4 h-4" /> New Tournament
            </Link>
          )}
        </div>
      </div>

      {/* Tournament Scope Selector */}
      {tournaments.length > 0 && (
        <div className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Trophy className="w-5 h-5 text-[#f5b82e] shrink-0" />
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">Active Scope</p>
              <select
                value={selectedTournamentId}
                onChange={(e) => setSelectedTournamentId(e.target.value)}
                className="bg-transparent text-white font-semibold text-sm focus:outline-none max-w-xs sm:max-w-md cursor-pointer"
              >
                {tournaments.map((t) => (
                  <option key={t.id} value={t.id} className="bg-[#0b1024] text-white">
                    {t.name} ({t.status}{t.isSuspended ? ' - Suspended' : ''})
                  </option>
                ))}
              </select>
            </div>
          </div>
          {selectedTournament?.isSuspended && (
            <p className="text-xs text-amber-300 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Suspended by Super Admin: {selectedTournament.suspendedReason || 'Under review'}
            </p>
          )}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="glass-card rounded-2xl p-4">
          <p className="text-xs text-slate-400">Managed Cups</p>
          <p className="font-display text-3xl font-bold text-white tabular-nums mt-1">
            {tournaments.length}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-xs text-slate-400">Approved Players</p>
          <p className="font-display text-3xl font-bold text-[#22d3ee] tabular-nums mt-1">
            {stats.approvedPlayers}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-xs text-slate-400">Pending Requests</p>
          <p className="font-display text-3xl font-bold text-[#f5b82e] tabular-nums mt-1">
            {stats.pendingPlayers}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-xs text-slate-400">Completed Matches</p>
          <p className="font-display text-3xl font-bold text-[#22c55e] tabular-nums mt-1">
            {stats.completedMatches}/{stats.totalMatches}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4 col-span-2 lg:col-span-1">
          <p className="text-xs text-slate-400">Open Disputes</p>
          <p className="font-display text-3xl font-bold text-rose-400 tabular-nums mt-1">
            {disputes.length}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1.5 glass-panel rounded-2xl w-fit">
        {[
          { key: 'tournaments', label: `My Tournaments (${tournaments.length})`, icon: Trophy },
          { key: 'players', label: `Players (${participants.length})`, icon: Users },
          { key: 'matches', label: `Matches (${matches.length})`, icon: Swords },
          { key: 'disputes', label: `Verify & Disputes (${disputes.length})`, icon: ClipboardCheck },
          { key: 'announcements', label: `Announcements (${announcements.length})`, icon: Megaphone },
          { key: 'analytics', label: 'Analytics', icon: BarChart3 },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key as OrgTab)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${
                tab === item.key
                  ? 'bg-white/[0.14] text-[#22d3ee] border border-[#22d3ee]/40'
                  : 'text-slate-300 border border-transparent hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* MY TOURNAMENTS TAB */}
      {tab === 'tournaments' && (
        <div className="space-y-4">
          {tournaments.length === 0 ? (
            <div className="glass-panel rounded-2xl p-10 text-center space-y-4">
              <Trophy className="w-10 h-10 text-slate-400 mx-auto" />
              <h2 className="font-display text-2xl font-bold text-white">No Managed Tournaments Yet</h2>
              <p className="text-sm text-slate-300/85 max-w-md mx-auto">
                Create your first DLS competition or wait for a Super Admin to assign an existing tournament to you.
              </p>
              {canCreate && (
                <Link
                  to="/create-tournament"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl btn-glass-primary text-sm font-bold"
                >
                  <PlusCircle className="w-4 h-4" /> Create Tournament
                </Link>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {tournaments.map((t) => (
                <div
                  key={t.id}
                  className={`glass-panel rounded-2xl p-5 space-y-4 ${
                    t.id === selectedTournamentId ? '!border-[#22d3ee]/50' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-display italic text-2xl font-bold text-white truncate">
                        {t.name}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {t.format} · {t.region} · {t.participantCount}/{t.maxParticipants} players
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      {t.isSuspended ? (
                        <span className="text-xs font-semibold text-amber-300">Suspended</span>
                      ) : (
                        <StatusText status={t.status} />
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-white/[0.1]">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTournamentId(t.id);
                        setTab('players');
                      }}
                      className="px-3 py-1.5 rounded-lg btn-glass-secondary text-xs font-semibold"
                    >
                      Manage Players
                    </button>
                    <Link
                      to={`/tournaments/${t.id}`}
                      className="px-3 py-1.5 rounded-lg btn-glass-primary text-xs font-bold"
                    >
                      Open Cup Page
                    </Link>
                    <Link
                      to={`/verification?tournamentId=${t.id}`}
                      className="px-3 py-1.5 rounded-lg border border-emerald-400/35 text-emerald-300 hover:bg-emerald-500/10 text-xs font-semibold"
                    >
                      Verify Scores
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PLAYERS TAB (TOURNAMENT-SCOPED ONLY) */}
      {tab === 'players' && (
        <div className="glass-panel rounded-2xl overflow-x-auto">
          {!selectedTournament ? (
            <p className="p-8 text-sm text-slate-400 text-center">Select a tournament above.</p>
          ) : participants.length === 0 ? (
            <p className="p-8 text-sm text-slate-400 text-center">
              No players have registered for {selectedTournament.name} yet.
            </p>
          ) : (
            <table className="w-full text-sm text-left">
              <thead className="border-b border-white/[0.12] text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Player</th>
                  <th className="px-4 py-3 font-medium">Country</th>
                  <th className="px-4 py-3 font-medium">Registration</th>
                  <th className="px-4 py-3 font-medium">Cup Eligibility</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.1]">
                {participants.map((p) => (
                  <tr key={p.id} className="hover:bg-white/[0.06]">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-white">{p.username}</div>
                      <div className="font-mono text-xs text-slate-400">{p.playerId}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-300">{p.country}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-semibold capitalize ${
                          p.status === 'approved'
                            ? 'text-[#22c55e]'
                            : p.status === 'rejected'
                            ? 'text-red-400'
                            : 'text-[#f5b82e]'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-semibold capitalize ${
                          !p.eligibilityStatus || p.eligibilityStatus === 'active'
                            ? 'text-[#22d3ee]'
                            : 'text-amber-300'
                        }`}
                      >
                        {p.eligibilityStatus || 'active'}
                      </span>
                      {p.disqualifiedReason && (
                        <p className="text-[11px] text-slate-400 mt-0.5">{p.disqualifiedReason}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                      {p.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => void handleRegistrationDecision(p, 'approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#22c55e] text-[#050814] text-xs font-bold"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                          </button>
                          <button
                            type="button"
                            disabled={busyId === p.id}
                            onClick={() => void handleRegistrationDecision(p, 'rejected')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-400/40 text-red-300 text-xs font-semibold"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Reject
                          </button>
                        </>
                      )}
                      {p.eligibilityStatus === 'disqualified' || p.eligibilityStatus === 'suspended' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEligibilityTarget({ participant: p, nextStatus: 'active' });
                            setEligibilityReason('');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-[#22d3ee]/40 text-[#22d3ee] text-xs font-semibold"
                        >
                          Reinstate
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEligibilityTarget({ participant: p, nextStatus: 'disqualified' });
                            setEligibilityReason('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-400/40 text-amber-300 text-xs font-semibold"
                        >
                          <ShieldBan className="w-3.5 h-3.5" /> Disqualify
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="px-4 py-3 border-t border-white/[0.1] text-xs text-slate-400">
            Organizer actions apply strictly to this tournament. Only a Super Admin can suspend a player account platform-wide.
          </div>
        </div>
      )}

      {/* MATCHES TAB */}
      {tab === 'matches' && (
        <div className="glass-panel rounded-2xl divide-y divide-white/[0.1]">
          {matches.length === 0 ? (
            <p className="p-8 text-sm text-slate-400 text-center">
              No fixtures generated yet for {selectedTournament?.name || 'this tournament'}.
            </p>
          ) : (
            matches.map((m) => (
              <div
                key={m.id}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>{m.round}</span>
                    <span aria-hidden="true">·</span>
                    <StatusText status={m.status} />
                    {m.postponed && (
                      <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
                        <CalendarClock className="w-3.5 h-3.5" /> Postponed
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-semibold text-white">
                    {m.player1Name} ({m.player1Score ?? '–'}) vs {m.player2Name} ({m.player2Score ?? '–'})
                  </p>
                  {m.postponedReason && (
                    <p className="text-xs text-amber-200/80">Note: {m.postponedReason}</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  {m.status !== 'Completed' && (
                    <button
                      type="button"
                      onClick={() => {
                        setPostponeTarget(m);
                        setPostponeReason(m.postponedReason || '');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-white/[0.16] text-xs font-semibold text-slate-200 hover:border-amber-400/50"
                    >
                      {m.postponed ? 'Clear Postponed' : 'Mark Postponed'}
                    </button>
                  )}
                  <Link
                    to={`/matches/${m.id}`}
                    className="px-3 py-1.5 rounded-lg btn-glass-primary text-xs font-bold"
                  >
                    Manage Match
                  </Link>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* DISPUTES & VERIFICATION TAB */}
      {tab === 'disputes' && (
        <div className="space-y-4">
          {!canVerify && (
            <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-4 text-xs text-amber-200">
              Match verification permission has been restricted on your organizer account by the Super Admin.
            </div>
          )}
          <div className="glass-panel rounded-2xl divide-y divide-white/[0.1]">
            {disputes.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-sm text-slate-300">No pending verifications or disputes in this tournament.</p>
                {selectedTournament && (
                  <Link
                    to={`/verification?tournamentId=${selectedTournament.id}`}
                    className="inline-block text-xs font-semibold text-[#22d3ee] hover:underline"
                  >
                    Open Full Verification Centre →
                  </Link>
                )}
              </div>
            ) : (
              disputes.map((m) => (
                <div
                  key={m.id}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-400 mb-1">
                      <StatusText status={m.status} />
                      <span aria-hidden="true">·</span>
                      <span>{m.resultStatus || m.round}</span>
                    </div>
                    <p className="font-semibold text-white text-sm">
                      {m.player1Name} ({m.player1Score ?? '–'}) vs {m.player2Name} ({m.player2Score ?? '–'})
                    </p>
                  </div>
                  <Link
                    to={`/verification?tournamentId=${m.tournamentId}`}
                    className="px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold whitespace-nowrap"
                  >
                    Review in Verification Centre
                  </Link>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ANNOUNCEMENTS TAB */}
      {tab === 'announcements' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-300">
              Published &amp; draft updates scoped to <strong className="text-white">{selectedTournament?.name || 'your tournament'}</strong>.
            </p>
            {canAnnounce && (
              <Link
                to="/announcements?manage=1"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold"
              >
                <Megaphone className="w-3.5 h-3.5" /> Manage Announcements
              </Link>
            )}
          </div>
          <div className="glass-panel rounded-2xl divide-y divide-white/[0.1]">
            {announcements.length === 0 ? (
              <p className="p-8 text-sm text-slate-400 text-center">No announcements posted for this tournament yet.</p>
            ) : (
              announcements.map((a) => (
                <div key={a.id} className="px-5 py-4 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-xs text-[#22d3ee] font-semibold">{a.category}</p>
                    <p className="text-sm font-semibold text-white truncate">{a.title}</p>
                  </div>
                  <span className="text-xs text-slate-300 shrink-0">
                    {a.isArchived ? 'Archived' : a.isPublished ? 'Published' : 'Draft'}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ANALYTICS TAB */}
      {tab === 'analytics' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="glass-panel rounded-2xl p-6 space-y-4">
            <h2 className="font-display italic text-2xl font-bold text-white">
              Tournament Progress
            </h2>
            <div>
              <div className="flex justify-between text-xs text-slate-300 mb-1.5">
                <span>Match Completion Rate</span>
                <span className="font-mono font-bold text-[#22d3ee]">{stats.completionPct}%</span>
              </div>
              <div className="h-3 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#22d3ee] to-[#a78bfa] transition-all"
                  style={{ width: `${stats.completionPct}%` }}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2 text-xs">
              <div className="rounded-xl bg-white/[0.05] p-3">
                <p className="text-slate-400">Approved Players</p>
                <p className="font-display text-2xl font-bold text-white mt-0.5">{stats.approvedPlayers}</p>
              </div>
              <div className="rounded-xl bg-white/[0.05] p-3">
                <p className="text-slate-400">Disqualified (Cup)</p>
                <p className="font-display text-2xl font-bold text-amber-300 mt-0.5">{stats.disqualifiedPlayers}</p>
              </div>
            </div>
          </div>

          <div className="glass-panel rounded-2xl p-6 space-y-4">
            <h2 className="font-display italic text-2xl font-bold text-white">
              Verification Health
            </h2>
            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between border-b border-white/[0.08] pb-2">
                <span className="text-slate-300">Total Fixtures</span>
                <span className="font-mono font-bold text-white">{stats.totalMatches}</span>
              </div>
              <div className="flex justify-between border-b border-white/[0.08] pb-2">
                <span className="text-slate-300">Verified &amp; Completed</span>
                <span className="font-mono font-bold text-[#22c55e]">{stats.completedMatches}</span>
              </div>
              <div className="flex justify-between border-b border-white/[0.08] pb-2">
                <span className="text-slate-300">Disputed</span>
                <span className="font-mono font-bold text-rose-400">{stats.disputedMatches}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-300">Postponed</span>
                <span className="font-mono font-bold text-amber-300">{stats.postponedMatches}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Eligibility Modal */}
      <Modal
        open={Boolean(eligibilityTarget)}
        onClose={() => setEligibilityTarget(null)}
        title={
          eligibilityTarget?.nextStatus === 'active'
            ? 'Reinstate Player in Tournament'
            : 'Disqualify Player (This Tournament Only)'
        }
      >
        <form onSubmit={handleSaveEligibility} className="space-y-4">
          <p className="text-sm text-slate-300">
            Update <strong className="text-white">{eligibilityTarget?.participant.username}</strong>&rsquo;s eligibility inside{' '}
            <strong className="text-[#22d3ee]">{selectedTournament?.name}</strong>. This does not suspend their global account.
          </p>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Reason *</label>
            <textarea
              required={eligibilityTarget?.nextStatus !== 'active'}
              rows={3}
              maxLength={400}
              value={eligibilityReason}
              onChange={(e) => setEligibilityReason(e.target.value)}
              placeholder="e.g. Repeated no-show or unverified match violation"
              className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setEligibilityTarget(null)}
              className="px-4 py-2 rounded-xl btn-glass-secondary text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId !== null}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#050814] text-xs font-bold disabled:opacity-50"
            >
              Confirm Update
            </button>
          </div>
        </form>
      </Modal>

      {/* Postpone Modal */}
      <Modal
        open={Boolean(postponeTarget)}
        onClose={() => setPostponeTarget(null)}
        title={postponeTarget?.postponed ? 'Clear Postponed Flag' : 'Mark Match Postponed'}
      >
        <form onSubmit={handleTogglePostpone} className="space-y-4">
          <p className="text-sm text-slate-300">
            {postponeTarget?.player1Name} vs {postponeTarget?.player2Name}
          </p>
          {!postponeTarget?.postponed && (
            <div>
              <label className="block text-xs text-slate-300 mb-1">Reason / New Schedule Note</label>
              <input
                type="text"
                maxLength={300}
                value={postponeReason}
                onChange={(e) => setPostponeReason(e.target.value)}
                placeholder="e.g. Rescheduled to Saturday 20:00 EAT"
                className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
              />
            </div>
          )}
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setPostponeTarget(null)}
              className="px-4 py-2 rounded-xl btn-glass-secondary text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId !== null}
              className="px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold disabled:opacity-50"
            >
              Save
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
