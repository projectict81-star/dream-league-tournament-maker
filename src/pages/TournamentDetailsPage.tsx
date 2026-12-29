import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { collection, getDocs, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  Check,
  ClipboardCheck,
  Edit3,
  FastForward,
  Flag,
  Lock,
  Megaphone,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { Match, Tournament, TournamentParticipant } from '../types';
import {
  advanceGroupToKnockout,
  endTournament,
  generateTournamentFixtures,
  getTournamentById,
  joinTournament,
  startTournament,
  updateParticipantStatus,
  updateTournament,
} from '../services/dbService';
import {
  calculateStandings,
  getChampionshipStages,
  getCurrentTournamentStage,
} from '../utils/tournamentEngine';
import { formatDate } from '../utils/constants';
import { isPrizeLockedStatus } from '../utils/subscription';
import { formatPhoneDisplay } from '../utils/phone';
import KnockoutBracket from '../components/KnockoutBracket';
import LeagueStandingsTable from '../components/LeagueStandingsTable';
import {
  ChampionshipTrophy,
  StageProgressBar,
  TeamCrest,
  sanitizeImageUrl,
} from '../components/ChampionshipVisuals';
import TournamentPrizePanel from '../components/TournamentPrizePanel';
import { Avatar, EmptyState, MatchCard, Modal, Spinner, StatusText } from '../components/UI';

export default function TournamentDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { userProfile, currentUser, isAdmin } = useAuth();
  const { addToast } = useToast();

  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [participants, setParticipants] = useState<TournamentParticipant[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'overview' | 'participants' | 'fixtures' | 'standings'>('overview');
  const [fixtureView, setFixtureView] = useState<'bracket' | 'list'>('bracket');
  const [listFilter, setListFilter] = useState<string>('ALL');
  const [favouriteTeamId, setFavouriteTeamId] = useState<string | null>(() => {
    if (!id) return null;
    try {
      return localStorage.getItem(`dls_fav_team_${id}`);
    } catch {
      return null;
    }
  });

  const [joinCode, setJoinCode] = useState('');
  const [joinModalOpen, setJoinModalOpen] = useState(false);
  const [sharePhoneOnJoin, setSharePhoneOnJoin] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    name: '',
    description: '',
    rules: '',
    maxParticipants: 16,
    registrationDeadline: '',
    startDate: '',
    endDate: '',
    logoUrl: '',
  });

  const handleToggleFavouriteTeam = useCallback(
    (teamId: string) => {
      if (!id) return;
      setFavouriteTeamId((prev) => {
        const next = !teamId || prev === teamId ? null : teamId;
        try {
          if (next) localStorage.setItem(`dls_fav_team_${id}`, next);
          else localStorage.removeItem(`dls_fav_team_${id}`);
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    [id]
  );

  const loadData = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const tData = await getTournamentById(id);
      setTournament(tData);
      if (tData) {
        setEditForm({
          name: tData.name,
          description: tData.description,
          rules: tData.rules,
          maxParticipants: tData.maxParticipants,
          registrationDeadline: tData.registrationDeadline,
          startDate: tData.startDate,
          endDate: tData.endDate || '',
          logoUrl: tData.logoUrl || '',
        });
      }

      // Only query participants and matches when signed in (Firestore rules require auth for those collections)
      if (currentUser && tData) {
        const [pSnap, mSnap] = await Promise.all([
          getDocs(
            query(collection(db, 'tournamentParticipants'), where('tournamentId', '==', id), limit(100))
          ),
          getDocs(query(collection(db, 'matches'), where('tournamentId', '==', id), limit(500))),
        ]);
        setParticipants(
          pSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TournamentParticipant, 'id'>) }))
        );
        const mList = mSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Match, 'id'>) }))
          .sort(
            (a, b) =>
              (a.roundNumber || 0) - (b.roundNumber || 0) || (a.bracketIndex || 0) - (b.bracketIndex || 0)
          );
        setMatches(mList);
      } else {
        setParticipants([]);
        setMatches([]);
      }
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Failed to load tournament.', 'error');
    } finally {
      setLoading(false);
    }
  }, [id, currentUser, addToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Real-time listener for participant join requests & approvals
  useEffect(() => {
    if (!id || !currentUser) return;
    const unsub = onSnapshot(
      query(collection(db, 'tournamentParticipants'), where('tournamentId', '==', id), limit(150)),
      (snap) => {
        setParticipants(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TournamentParticipant, 'id'>) }))
        );
      },
      () => {
        // Ignore transient listener errors; initial loadData handles user toast
      }
    );
    return () => unsub();
  }, [id, currentUser]);

  if (loading) return <Spinner text="Loading tournament details..." />;
  if (!tournament) {
    return (
      <EmptyState
        title="Tournament Not Found"
        description="This tournament may have been removed."
        action={
          <Link
            to="/tournaments"
            className="px-4 py-2 rounded-lg btn-glass-primary font-bold text-sm"
          >
            Back to Tournaments
          </Link>
        }
      />
    );
  }

  const isCreatorOrAdmin = Boolean(
    currentUser && (tournament.creatorId === currentUser.uid || isAdmin)
  );
  const myEntry = participants.find((p) => p.userId === currentUser?.uid);
  const approvedParticipants = participants.filter((p) => p.status === 'approved');
  const pendingParticipants = participants.filter((p) => p.status === 'pending');

  const prizeLocked = isPrizeLockedStatus(tournament.prizeStatus);
  const isAdminUser = isAdmin;

  const participantTotal = currentUser
    ? approvedParticipants.length
    : tournament.participantCount || 0;

  const canJoin =
    tournament.status === 'Registration Open' &&
    !myEntry &&
    participantTotal < tournament.maxParticipants;

  async function handleJoin(code = '') {
    if (!tournament || !userProfile) return;
    setBusy(true);
    try {
      await joinTournament(tournament, userProfile, code, {
        sharePhone: sharePhoneOnJoin && Boolean(userProfile.phoneNumber),
      });
      addToast(
        'Join request sent! The organizer has been notified and will approve or decline your spot.',
        'success'
      );
      setJoinModalOpen(false);
      setJoinCode('');
      setSharePhoneOnJoin(false);
      await loadData();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Failed to send join request.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runAction(fn: () => Promise<unknown>, successMsg: string) {
    setBusy(true);
    try {
      await fn();
      addToast(successMsg, 'success');
      await loadData();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Operation failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!tournament) return;
    await runAction(
      () =>
        updateTournament(
          tournament.id,
          {
            name: editForm.name.trim(),
            description: editForm.description.trim(),
            rules: editForm.rules.trim(),
            maxParticipants: Number(editForm.maxParticipants),
            registrationDeadline: editForm.registrationDeadline,
            startDate: editForm.startDate,
            endDate: editForm.endDate.trim(),
            logoUrl: sanitizeImageUrl(editForm.logoUrl),
          },
          {
            notifyParticipants: true,
            updateSummary: `${editForm.name.trim()} details or schedule have been updated by the organizer.`,
          }
        ),
      'Tournament details updated and participants notified.'
    );
    setEditModalOpen(false);
  }

  const groupMatches = matches.filter((m) => m.stage === 'group');
  const hasKnockoutMatches = matches.some((m) => m.stage === 'knockout');
  const allGroupCompleted =
    tournament.format === 'Group Stage followed by Knockout' &&
    groupMatches.length > 0 &&
    groupMatches.every((m) => m.status === 'Completed');

  const stages = getChampionshipStages(tournament, matches);
  const currentStage = getCurrentTournamentStage(tournament, matches);
  const safeLogoUrl = sanitizeImageUrl(tournament.logoUrl);
  const championParticipant = tournament.championId
    ? approvedParticipants.find((p) => p.userId === tournament.championId)
    : null;

  const listRounds = Array.from(
    new Set(matches.filter((m) => !m.isBye).map((m) => m.round || 'Match'))
  );
  const filteredListMatches = matches
    .filter((m) => !m.isBye)
    .filter((m) => (listFilter === 'ALL' ? true : (m.round || 'Match') === listFilter));

  return (
    <div className="space-y-8">
      {/* Championship Hero Header */}
      <div className="rounded-2xl border border-white/[0.14] bg-gradient-to-br from-[#0b1730]/90 via-white/[0.05] to-[#f5b82e]/[0.06] backdrop-blur-[16px] p-6 sm:p-8 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
          <div className="flex items-start gap-4 sm:gap-5 min-w-0">
            <div className="shrink-0 w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border border-[#f5b82e]/35 bg-[#091224]/80 flex items-center justify-center overflow-hidden">
              {safeLogoUrl ? (
                <img
                  src={safeLogoUrl}
                  alt={tournament.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <ChampionshipTrophy size="md" />
              )}
            </div>
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                <StatusText status={tournament.status} />
                <span aria-hidden="true">·</span>
                <span className="text-slate-200 font-medium">{tournament.format}</span>
                <span aria-hidden="true">·</span>
                <span>{tournament.region}</span>
                <span aria-hidden="true">·</span>
                <span className="text-[#22d3ee] font-semibold">Stage: {currentStage}</span>
                {tournament.visibility === 'private' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-[#F5B82E]">
                      <Lock className="w-3 h-3" /> Private
                    </span>
                  </>
                )}
              </div>
              <h1 className="font-display italic text-3xl sm:text-5xl font-extrabold uppercase text-white leading-tight break-words">
                {tournament.name}
              </h1>
              <p className="text-sm text-slate-400">
                Organized by <span className="text-white font-semibold">{tournament.creatorName}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              to={`/announcements?tournament=${tournament.id}`}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] text-xs font-semibold text-slate-100 hover:border-[#22d3ee]/60 hover:text-[#22d3ee] transition-colors whitespace-nowrap"
            >
              <Megaphone className="w-3.5 h-3.5" /> Announcements
            </Link>
            {!currentUser ? (
              <Link
                to="/register"
                className="px-6 py-2.5 rounded-lg btn-glass-primary font-bold text-sm transition-colors whitespace-nowrap"
              >
                Sign Up to Join
              </Link>
            ) : myEntry ? (
              <span
                className={`text-sm font-semibold ${
                  myEntry.status === 'approved'
                    ? 'text-[#22C55E]'
                    : myEntry.status === 'rejected'
                    ? 'text-red-400'
                    : 'text-[#F5B82E]'
                }`}
              >
                {myEntry.status === 'approved'
                  ? 'Approved Participant'
                  : myEntry.status === 'rejected'
                  ? 'Request Declined'
                  : 'Pending Approval'}
              </span>
            ) : canJoin ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (tournament.visibility === 'private' || userProfile?.phoneNumber) {
                    setSharePhoneOnJoin(Boolean(userProfile?.phoneConsentForOrganizers));
                    setJoinModalOpen(true);
                  } else {
                    void handleJoin();
                  }
                }}
                className="px-6 py-2.5 rounded-lg btn-glass-primary font-bold text-sm transition-colors disabled:opacity-50"
              >
                {busy ? 'Sending Request...' : 'Join Tournament'}
              </button>
            ) : (
              <span className="text-sm text-slate-400">
                {participantTotal >= tournament.maxParticipants
                  ? 'Full Capacity'
                  : tournament.status}
              </span>
            )}
          </div>
        </div>

        {/* Competition Journey Stage Progress */}
        <div className="pt-3 border-t border-white/[0.1]">
          <StageProgressBar stages={stages} currentStage={currentStage} />
        </div>

        {/* Key Metadata Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pt-2 text-sm">
          <div>
            <p className="text-xs text-slate-400">Participants</p>
            <p className="font-mono font-bold text-white tabular-nums mt-0.5">
              {participantTotal} / {tournament.maxParticipants}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Registration Deadline</p>
            <p className="font-medium text-white tabular-nums mt-0.5">
              {formatDate(tournament.registrationDeadline)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Schedule</p>
            <p className="font-medium text-white tabular-nums mt-0.5">
              {formatDate(tournament.startDate)}
              {tournament.endDate ? ` – ${formatDate(tournament.endDate)}` : ''}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Champion</p>
            <p className="font-semibold text-[#F5B82E] mt-0.5">
              {tournament.championName || 'TBD'}
            </p>
          </div>
        </div>

        {/* Champion Presentation Banner when Completed */}
        {tournament.championName && (
          <div className="rounded-xl border border-[#f5b82e]/50 bg-gradient-to-r from-[#f5b82e]/15 via-[#f5b82e]/[0.07] to-transparent px-5 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <ChampionshipTrophy size="md" />
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#f5b82e]">
                  Official Tournament Champion
                </p>
                <div className="flex items-center gap-2 mt-1">
                  <TeamCrest
                    name={tournament.championName}
                    photoURL={championParticipant?.photoURL}
                    size="sm"
                    isChampion
                  />
                  <span className="font-display italic text-2xl font-extrabold uppercase text-white">
                    {tournament.championName}
                  </span>
                </div>
              </div>
            </div>
            {hasKnockoutMatches && currentUser && (
              <button
                type="button"
                onClick={() => {
                  setTab('fixtures');
                  setFixtureView('bracket');
                }}
                className="px-4 py-2 rounded-lg border border-[#f5b82e]/45 text-xs font-semibold text-[#f5b82e] hover:bg-[#f5b82e]/15 transition-colors"
              >
                View Winning Bracket
              </button>
            )}
          </div>
        )}

        {/* Invite code for private creator */}
        {isCreatorOrAdmin && tournament.visibility === 'private' && tournament.inviteCode && (
          <div className="rounded-lg border border-[#F5B82E]/35 bg-white/[0.06] backdrop-blur-[15px] px-4 py-3 flex items-center justify-between text-sm">
            <span className="text-[#F5B82E] font-medium">Private Invitation Code</span>
            <span className="font-mono font-bold tracking-widest text-white">
              {tournament.inviteCode}
            </span>
          </div>
        )}

        {/* Organizer Toolbar */}
        {isCreatorOrAdmin && (
          <div className="flex flex-wrap gap-2 pt-2">
            {(!prizeLocked || isAdminUser) && (
              <button
                type="button"
                onClick={() => setEditModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] text-xs font-semibold text-slate-200 hover:border-[#22d3ee]/60"
              >
                <Edit3 className="w-3.5 h-3.5" /> Edit Info
              </button>
            )}
            <Link
              to={`/announcements?tournament=${tournament.id}&manage=1`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#22d3ee]/40 bg-[#22d3ee]/10 backdrop-blur-[15px] text-xs font-semibold text-[#22d3ee] hover:bg-[#22d3ee]/20 transition-colors"
            >
              <Megaphone className="w-3.5 h-3.5" /> Post Announcement
            </Link>
            <Link
              to={`/verification?tournament=${tournament.id}`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#22c55e]/40 bg-[#22c55e]/10 backdrop-blur-[15px] text-xs font-semibold text-[#22c55e] hover:bg-[#22c55e]/20 transition-colors"
            >
              <ClipboardCheck className="w-3.5 h-3.5" /> Verify &amp; Disputes
            </Link>
            {prizeLocked && !isAdminUser && (
              <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-[#22d3ee]">
                <Lock className="w-3.5 h-3.5" /> Rules &amp; Prize Locked by Escrow
              </span>
            )}

            {tournament.status === 'Registration Open' && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    () => updateTournament(tournament.id, { status: 'Registration Closed' }),
                    'Registration closed.'
                  )
                }
                className="px-3.5 py-2 rounded-lg border border-[#F5B82E]/40 bg-white/[0.06] backdrop-blur-[15px] text-[#F5B82E] text-xs font-semibold hover:bg-[#F5B82E]/10"
              >
                Close Registration
              </button>
            )}

            {['Registration Closed', 'Upcoming'].includes(tournament.status) && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    () => updateTournament(tournament.id, { status: 'Registration Open' }),
                    'Registration reopened.'
                  )
                }
                className="px-3.5 py-2 rounded-lg border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] text-slate-200 text-xs font-semibold hover:border-[#22d3ee]/60"
              >
                Reopen Registration
              </button>
            )}

            {!['Ongoing', 'Completed'].includes(tournament.status) && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      () => generateTournamentFixtures(tournament),
                      tournament.fixturesGenerated ? 'Fixtures regenerated.' : 'Fixtures generated.'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-sky-500/40 bg-white/[0.06] backdrop-blur-[15px] text-sky-300 text-xs font-semibold hover:bg-sky-500/10"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  {tournament.fixturesGenerated ? 'Regenerate Fixtures' : 'Generate Fixtures'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(() => startTournament(tournament), 'Tournament started.')
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg btn-glass-primary text-xs font-bold"
                >
                  <Play className="w-3.5 h-3.5" /> Start Tournament
                </button>
              </>
            )}

            {allGroupCompleted && !tournament.knockoutGenerated && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    () => advanceGroupToKnockout(tournament),
                    'Knockout stage generated.'
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg btn-glass-primary text-xs font-bold"
              >
                <FastForward className="w-3.5 h-3.5" /> Advance to Knockout
              </button>
            )}

            {tournament.status === 'Ongoing' && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(() => endTournament(tournament), 'Tournament marked completed.')
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] text-slate-200 text-xs font-semibold hover:border-[#22d3ee]/60"
              >
                <Flag className="w-3.5 h-3.5" /> End Tournament
              </button>
            )}
          </div>
        )}
      </div>

      {/* Interactive Tabs */}
      <div className="flex flex-wrap gap-1 p-1 bg-white/[0.06] backdrop-blur-[15px] border border-white/[0.14] rounded-lg w-fit">
        {[
          { key: 'overview', label: 'Overview' },
          ...(currentUser
            ? [
                { key: 'participants', label: `Participants (${participants.length})` },
                { key: 'fixtures', label: `Fixtures (${matches.length})` },
                ...(tournament.format !== 'Knockout'
                  ? [{ key: 'standings', label: 'Standings' }]
                  : []),
              ]
            : []),
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key as typeof tab)}
            className={`px-4 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === item.key
                ? 'bg-white/[0.08] backdrop-blur-[12px] text-[#22d3ee]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Tab Views */}
      {tab === 'overview' && (
        <div className="space-y-8">
          <TournamentPrizePanel tournament={tournament} onUpdated={loadData} />

          {/* Quick Jump to Bracket / Standings when live fixtures exist */}
          {currentUser && matches.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {hasKnockoutMatches && (
                <button
                  type="button"
                  onClick={() => {
                    setTab('fixtures');
                    setFixtureView('bracket');
                  }}
                  className="px-5 py-2.5 rounded-lg btn-glass-primary text-xs font-bold"
                >
                  Open Knockout Bracket
                </button>
              )}
              {tournament.format !== 'Knockout' && (
                <button
                  type="button"
                  onClick={() => setTab('standings')}
                  className="px-5 py-2.5 rounded-lg border border-white/[0.16] bg-white/[0.06] text-xs font-semibold text-white hover:border-[#22d3ee]/60 hover:text-[#22d3ee] transition-colors"
                >
                  View League / Group Tables
                </button>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="space-y-3">
              <h2 className="font-display italic text-2xl font-bold uppercase text-white">
                About This Tournament
              </h2>
              <p className="text-sm text-slate-300 whitespace-pre-line leading-relaxed">
                {tournament.description}
              </p>
            </div>
            <div className="space-y-3">
              <h2 className="font-display italic text-2xl font-bold uppercase text-white">
                Rules &amp; Fair Play
              </h2>
              <p className="text-sm text-slate-300 whitespace-pre-line leading-relaxed">
                {tournament.rules}
              </p>
            </div>
          </div>

          {!currentUser && (
            <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="font-display italic text-2xl font-bold uppercase text-white">
                  Sign in to view players, brackets &amp; live fixtures
                </h3>
                <p className="text-sm text-slate-400 mt-1">
                  Create a free player account to join this cup, chat with opponents, and track standings.
                </p>
              </div>
              <div className="flex gap-3 shrink-0">
                <Link
                  to="/login"
                  className="px-4 py-2.5 rounded-lg border border-white/[0.14] bg-white/[0.08] backdrop-blur-[12px] text-white text-sm font-semibold hover:border-[#22d3ee]/60"
                >
                  Sign In
                </Link>
                <Link
                  to="/register"
                  className="px-5 py-2.5 rounded-lg btn-glass-primary text-sm font-bold"
                >
                  Create Account
                </Link>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'participants' && currentUser && (
        <div className="space-y-8">
          {isCreatorOrAdmin && pendingParticipants.length > 0 && (
            <div className="space-y-3">
              <h3 className="font-display italic text-2xl font-bold uppercase text-[#F5B82E]">
                Pending Approvals ({pendingParticipants.length})
              </h3>
              <div className="rounded-xl border border-[#F5B82E]/30 bg-white/[0.06] backdrop-blur-[15px] divide-y divide-white/[0.12]">
                {pendingParticipants.map((p) => (
                  <div key={p.id} className="flex items-center justify-between px-4 py-3.5 gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={p.photoURL} name={p.username} size="sm" />
                      <div className="min-w-0">
                        <Link
                          to={`/profile/${p.userId}`}
                          className="font-semibold text-white hover:text-[#22d3ee] text-sm truncate block"
                        >
                          {p.username}
                        </Link>
                        <p className="text-xs text-slate-400">
                          {p.country} · <span className="font-mono">{p.playerId}</span>
                          {p.phoneConsent && p.contactPhone && (
                            <>
                              {' '}
                              · <span className="font-mono text-[#22d3ee]">{formatPhoneDisplay(p.contactPhone)}</span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busy || p.userId === currentUser?.uid}
                        onClick={() =>
                          void runAction(
                            () =>
                              updateParticipantStatus(tournament, p, 'approved', {
                                uid: currentUser?.uid,
                                isAdmin,
                              }),
                            `${p.username} approved and notified.`
                          )
                        }
                        aria-label="Approve participant"
                        className="px-3 py-1.5 rounded-lg bg-[#22C55E]/15 text-[#22C55E] hover:bg-[#22C55E]/25 inline-flex items-center gap-1 text-xs font-semibold disabled:opacity-40"
                      >
                        <Check className="w-3.5 h-3.5" /> Accept
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            () =>
                              updateParticipantStatus(tournament, p, 'rejected', {
                                uid: currentUser?.uid,
                                isAdmin,
                              }),
                            `${p.username} declined and notified.`
                          )
                        }
                        aria-label="Reject participant"
                        className="px-3 py-1.5 rounded-lg bg-red-500/15 text-red-300 hover:bg-red-500/25 inline-flex items-center gap-1 text-xs font-semibold disabled:opacity-40"
                      >
                        <X className="w-3.5 h-3.5" /> Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-3">
            <h3 className="font-display italic text-2xl font-bold uppercase text-white">
              Confirmed Competitors ({approvedParticipants.length})
            </h3>
            {approvedParticipants.length === 0 ? (
              <p className="text-sm text-slate-400">No confirmed participants yet.</p>
            ) : (
              <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="border-b border-white/[0.14] text-xs text-slate-400">
                    <tr>
                      <th className="px-4 py-3 font-medium">Player</th>
                      <th className="px-4 py-3 font-medium">Country</th>
                      <th className="px-4 py-3 font-medium">Player ID</th>
                      <th className="px-4 py-3 font-medium">Group</th>
                      {isCreatorOrAdmin && <th className="px-4 py-3 text-right font-medium">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.12]">
                    {approvedParticipants.map((p) => (
                      <tr key={p.id} className="hover:bg-white/[0.09] backdrop-blur-[12px]">
                        <td className="px-4 py-3">
                          <Link
                            to={`/profile/${p.userId}`}
                            className="flex items-center gap-3 font-semibold text-white hover:text-[#22d3ee]"
                          >
                            <Avatar src={p.photoURL} name={p.username} size="sm" />
                            <span>{p.username}</span>
                          </Link>
                        </td>
                        <td className="px-4 py-3 text-slate-300">{p.country}</td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-400">{p.playerId}</td>
                        <td className="px-4 py-3 text-slate-300">{p.groupName || '—'}</td>
                        {isCreatorOrAdmin && (
                          <td className="px-4 py-3 text-right">
                            {!['Ongoing', 'Completed'].includes(tournament.status) && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void runAction(
                                    () =>
                                      updateParticipantStatus(tournament, p, 'removed', {
                                        uid: currentUser?.uid,
                                        isAdmin,
                                      }),
                                    'Participant removed.'
                                  )
                                }
                                className="text-xs font-medium text-red-400 hover:text-red-300"
                              >
                                Remove
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'fixtures' && currentUser && (
        <div className="space-y-6">
          {matches.length === 0 ? (
            <EmptyState
              title="No Fixtures Yet"
              description="Fixtures will appear here once the tournament organizer generates the schedule."
            />
          ) : (
            <>
              {hasKnockoutMatches && (
                <div className="flex items-center justify-between flex-wrap gap-3">
                  <h2 className="font-display italic text-2xl font-bold uppercase text-white">
                    Knockout Bracket
                  </h2>
                  <div className="flex gap-1 p-1 bg-white/[0.06] backdrop-blur-[15px] border border-white/[0.14] rounded-lg">
                    <button
                      type="button"
                      onClick={() => setFixtureView('bracket')}
                      className={`px-3 py-1.5 rounded text-xs font-semibold ${
                        fixtureView === 'bracket' ? 'bg-white/[0.08] backdrop-blur-[12px] text-[#22d3ee]' : 'text-slate-400'
                      }`}
                    >
                      Bracket View
                    </button>
                    <button
                      type="button"
                      onClick={() => setFixtureView('list')}
                      className={`px-3 py-1.5 rounded text-xs font-semibold ${
                        fixtureView === 'list' ? 'bg-white/[0.08] backdrop-blur-[12px] text-[#22d3ee]' : 'text-slate-400'
                      }`}
                    >
                      List View
                    </button>
                  </div>
                </div>
              )}

              {hasKnockoutMatches && fixtureView === 'bracket' ? (
                <KnockoutBracket
                  matches={matches}
                  championId={tournament.championId}
                  championName={tournament.championName}
                  favouriteTeamId={favouriteTeamId}
                  onToggleFavouriteTeam={handleToggleFavouriteTeam}
                  showRoomCodes={isCreatorOrAdmin || Boolean(myEntry)}
                />
              ) : (
                <div className="space-y-4">
                  {listRounds.length > 1 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                      <button
                        type="button"
                        onClick={() => setListFilter('ALL')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap border ${
                          listFilter === 'ALL'
                            ? 'bg-[#22d3ee]/15 border-[#22d3ee]/60 text-[#22d3ee]'
                            : 'bg-white/[0.05] border-white/[0.12] text-slate-300'
                        }`}
                      >
                        All Rounds
                      </button>
                      {listRounds.map((rLabel) => (
                        <button
                          key={rLabel}
                          type="button"
                          onClick={() => setListFilter(rLabel)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap border ${
                            listFilter === rLabel
                              ? 'bg-[#22d3ee]/15 border-[#22d3ee]/60 text-[#22d3ee]'
                              : 'bg-white/[0.05] border-white/[0.12] text-slate-300'
                          }`}
                        >
                          {rLabel}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredListMatches.map((m) => (
                      <MatchCard key={m.id} match={m} />
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'standings' && currentUser && (
        <div className="space-y-6">
          {tournament.format === 'League' ? (
            <LeagueStandingsTable
              title="League Standings"
              subtitle="Calculated automatically from verified match results"
              rows={calculateStandings(approvedParticipants, matches)}
              showRelegation={approvedParticipants.length >= 6}
              favouriteTeamId={favouriteTeamId}
              onToggleFavouriteTeam={handleToggleFavouriteTeam}
            />
          ) : (tournament.groupAssignments || []).length === 0 ? (
            <EmptyState
              title="Groups Not Assigned"
              description="Generate fixtures to divide players into balanced groups."
            />
          ) : (
            (tournament.groupAssignments || []).map((g) => {
              const gPlayers = approvedParticipants.filter((p) => g.playerIds.includes(p.userId));
              return (
                <LeagueStandingsTable
                  key={g.name}
                  title={`${g.name} Standings`}
                  subtitle={
                    tournament.format === 'Group Stage followed by Knockout'
                      ? 'Top 2 advance to the Knockout Stage'
                      : 'Calculated automatically from verified match results'
                  }
                  rows={calculateStandings(gPlayers, matches, g.name)}
                  qualifyCount={
                    tournament.format === 'Group Stage followed by Knockout' ? 2 : 0
                  }
                  favouriteTeamId={favouriteTeamId}
                  onToggleFavouriteTeam={handleToggleFavouriteTeam}
                />
              );
            })
          )}
        </div>
      )}

      <Modal
        open={joinModalOpen}
        onClose={() => setJoinModalOpen(false)}
        title={
          tournament.visibility === 'private'
            ? 'Join Private Tournament'
            : 'Submit Tournament Join Request'
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleJoin(joinCode);
          }}
          className="space-y-4"
        >
          <p className="text-xs text-slate-300 leading-relaxed">
            Joining is free for players — no organizer free week or pass required. Your request will be sent to{' '}
            <span className="font-semibold text-white">{tournament.creatorName}</span> for approval.
          </p>
          {tournament.visibility === 'private' && (
            <div>
              <label className="block text-xs text-slate-300 mb-1">Private Invitation Code *</label>
              <input
                required
                type="text"
                maxLength={12}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="8-character code"
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-4 py-3 text-center font-mono uppercase text-white focus:border-[#22d3ee] focus:outline-none"
              />
            </div>
          )}
          {userProfile?.phoneNumber && (
            <label className="flex items-start gap-2.5 rounded-lg border border-white/[0.14] bg-white/[0.04] p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={sharePhoneOnJoin}
                onChange={(e) => setSharePhoneOnJoin(e.target.checked)}
                className="mt-0.5 accent-[#22d3ee]"
              />
              <span className="text-xs text-slate-300 leading-relaxed">
                Share my registered phone number (
                <span className="font-mono text-[#22d3ee]">
                  {formatPhoneDisplay(userProfile.phoneNumber)}
                </span>
                ) with this tournament organizer so they can coordinate fixtures.
              </span>
            </label>
          )}
          <button
            disabled={busy}
            type="submit"
            className="w-full py-2.5 rounded-lg btn-glass-primary font-bold text-sm"
          >
            {busy ? 'Sending Request...' : 'Send Join Request'}
          </button>
        </form>
      </Modal>

      <Modal open={editModalOpen} onClose={() => setEditModalOpen(false)} title="Edit Tournament">
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-300 mb-1">Tournament Name</label>
            <input
              required
              type="text"
              value={editForm.name}
              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Description</label>
            <textarea
              rows={3}
              value={editForm.description}
              onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Rules</label>
            <textarea
              rows={3}
              value={editForm.rules}
              onChange={(e) => setEditForm({ ...editForm, rules: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">Registration Deadline</label>
              <input
                type="date"
                value={editForm.registrationDeadline}
                onChange={(e) => setEditForm({ ...editForm, registrationDeadline: e.target.value })}
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Start Date</label>
              <input
                type="date"
                value={editForm.startDate}
                onChange={(e) => setEditForm({ ...editForm, startDate: e.target.value })}
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-sm text-white"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">End Date (Optional)</label>
              <input
                type="date"
                value={editForm.endDate}
                onChange={(e) => setEditForm({ ...editForm, endDate: e.target.value })}
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Competition Logo URL (https://)</label>
              <input
                type="url"
                placeholder="https://..."
                value={editForm.logoUrl}
                onChange={(e) => setEditForm({ ...editForm, logoUrl: e.target.value })}
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-sm text-white"
              />
            </div>
          </div>
          <button
            disabled={busy}
            type="submit"
            className="w-full py-2.5 rounded-lg btn-glass-primary font-bold text-sm"
          >
            Save Changes
          </button>
        </form>
      </Modal>
    </div>
  );
}
