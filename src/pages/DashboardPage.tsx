import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, getDocs, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  Award,
  Bell,
  CreditCard,
  Crown,
  FolderKanban,
  LayoutDashboard,
  Phone,
  Play,
  Plus,
  ShieldCheck,
  Swords,
  Trophy,
} from 'lucide-react';
import { db, formatFirebaseError } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { LeaderboardEntry, Match, Tournament, TournamentParticipant } from '../types';
import { acceptOrganizerInvite, acceptSuperAdminInvite } from '../services/rbacService';
import {
  getOrganizerAccessExpiry,
  getSubscriptionStateLabel,
  getTrialCountdown,
} from '../utils/subscription';
import { formatPhoneDisplay } from '../utils/phone';
import { Avatar, EmptyState, MatchCard, Spinner, TournamentCard } from '../components/UI';

export default function DashboardPage() {
  const {
    userProfile,
    currentUser,
    isSuperAdmin,
    isOrganizer,
    organizerTrial,
    serverTrialStatus,
    hasActiveOrganizerAccess,
    unreadCount,
    pendingSuperAdminInvite,
    pendingOrganizerInvite,
  } = useAuth();
  const { addToast } = useToast();
  const [acceptingInvite, setAcceptingInvite] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [myRequests, setMyRequests] = useState<TournamentParticipant[]>([]);
  const [upcomingMatches, setUpcomingMatches] = useState<Match[]>([]);
  const [recentResults, setRecentResults] = useState<Match[]>([]);
  const [topLeaders, setTopLeaders] = useState<LeaderboardEntry[]>([]);

  useEffect(() => {
    if (!currentUser) return;
    let active = true;

    async function load() {
      setLoading(true);
      try {
        const [tSnap, m1Snap, m2Snap, lbSnap] = await Promise.all([
          getDocs(query(collection(db, 'tournaments'), limit(30))),
          getDocs(
            query(collection(db, 'matches'), where('player1Id', '==', currentUser!.uid), limit(50))
          ),
          getDocs(
            query(collection(db, 'matches'), where('player2Id', '==', currentUser!.uid), limit(50))
          ),
          getDocs(query(collection(db, 'leaderboard'), limit(50))),
        ]);

        if (!active) return;

        const allTournaments = tSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Tournament, 'id'>) }))
          .filter((t) => t.status === 'Registration Open' || t.status === 'Ongoing');
        setTournaments(allTournaments.slice(0, 3));

        const matchMap = new Map<string, Match>();
        [...m1Snap.docs, ...m2Snap.docs].forEach((d) =>
          matchMap.set(d.id, { id: d.id, ...(d.data() as Omit<Match, 'id'>) })
        );
        const myMatches = Array.from(matchMap.values()).filter((m) => !m.isBye);

        setUpcomingMatches(
          myMatches
            .filter((m) =>
              ['Upcoming', 'In Progress', 'Awaiting Verification', 'Disputed'].includes(m.status)
            )
            .slice(0, 4)
        );
        setRecentResults(myMatches.filter((m) => m.status === 'Completed').slice(0, 4));

        const leaders = lbSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<LeaderboardEntry, 'id'>) }))
          .sort((a, b) => (b.totalPoints || 0) - (a.totalPoints || 0) || (b.wins || 0) - (a.wins || 0))
          .slice(0, 5);
        setTopLeaders(leaders);
      } catch (err) {
        console.error('Dashboard load error:', err);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    const unsubReqs = onSnapshot(
      query(
        collection(db, 'tournamentParticipants'),
        where('userId', '==', currentUser.uid),
        limit(30)
      ),
      (snap) => {
        setMyRequests(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TournamentParticipant, 'id'>) }))
        );
      },
      () => {}
    );
    return () => {
      active = false;
      unsubReqs();
    };
  }, [currentUser]);

  if (loading) return <Spinner text="Loading Club Hub..." />;

  const nextMatch = upcomingMatches[0] || null;
  const played = userProfile?.matchesPlayed || 0;
  const wins = userProfile?.wins || 0;
  const winRate = played > 0 ? Math.round((wins / played) * 100) : 0;

  const clubTiles = [
    { to: '/tournaments', label: 'Tournaments', desc: 'Join live cups', icon: Trophy, accent: 'text-[#22d3ee]' },
    { to: '/matches', label: 'Fixtures', desc: 'Room codes & chat', icon: Swords, accent: 'text-white' },
    { to: '/leaderboard', label: 'Rankings', desc: 'Global table', icon: Award, accent: 'text-[#f5b82e]' },
    { to: '/create-tournament', label: 'Host Cup', desc: 'Create bracket', icon: Plus, accent: 'text-[#a78bfa]' },
    { to: '/my-tournaments', label: 'My Cups', desc: 'Entered & hosted', icon: FolderKanban, accent: 'text-sky-300' },
    { to: '/subscription', label: 'Arena Plans', desc: 'Trial & MoMo', icon: CreditCard, accent: 'text-[#f5b82e]' },
  ];

  async function handleAcceptInvite(type: 'super_admin' | 'organizer') {
    if (!currentUser || !userProfile) return;
    setAcceptingInvite(true);
    try {
      if (type === 'super_admin' && pendingSuperAdminInvite) {
        await acceptSuperAdminInvite(pendingSuperAdminInvite, userProfile, currentUser.emailVerified);
        addToast('Super Admin invitation accepted. Welcome to platform leadership.', 'success');
      } else if (type === 'organizer' && pendingOrganizerInvite) {
        await acceptOrganizerInvite(pendingOrganizerInvite, userProfile, currentUser.emailVerified);
        addToast('Organizer invitation accepted. You can now open the Organizer Hub.', 'success');
      }
    } catch (err) {
      addToast(formatFirebaseError(err, 'Could not accept invitation.'), 'error');
    } finally {
      setAcceptingInvite(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Pending Role Invitations Banner */}
      {(pendingSuperAdminInvite || pendingOrganizerInvite) && (
        <section className="glass-panel !border-[#f5b82e]/50 rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_0_24px_rgba(245,184,46,0.16)]">
          <div className="flex items-start gap-3">
            <Crown className="w-5 h-5 text-[#f5b82e] mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-bold text-white">
                {pendingSuperAdminInvite
                  ? 'You have a pending Super Admin invitation'
                  : 'You have a pending Tournament Organizer invitation'}
              </p>
              <p className="text-xs text-slate-300 mt-0.5">
                Invited by{' '}
                {(pendingSuperAdminInvite || pendingOrganizerInvite)?.invitedByName}.{' '}
                {!currentUser?.emailVerified && 'Please verify your email address before accepting.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={acceptingInvite}
            onClick={() =>
              void handleAcceptInvite(pendingSuperAdminInvite ? 'super_admin' : 'organizer')
            }
            className="px-4 py-2 rounded-xl bg-[#f5b82e] hover:brightness-110 text-[#050814] text-xs font-bold whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {acceptingInvite ? 'Accepting...' : 'Accept Role'}
          </button>
        </section>
      )}

      {/* Role-Specific Dashboard Shortcuts (Hidden from regular players) */}
      {(isSuperAdmin || isOrganizer) && (
        <section className="flex flex-wrap gap-3">
          {isOrganizer && (
            <Link
              to="/organizer"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl glass-card !border-[#22d3ee]/40 text-xs font-bold text-[#22d3ee]"
            >
              <LayoutDashboard className="w-4 h-4" /> Open Organizer Hub →
            </Link>
          )}
          {isSuperAdmin && (
            <Link
              to="/admin"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl glass-card !border-[#f5b82e]/40 text-xs font-bold text-[#f5b82e]"
            >
              <ShieldCheck className="w-4 h-4" /> Open Super Admin Dashboard →
            </Link>
          )}
        </section>
      )}

      {/* Glass Club Hub Top Hero Row: Manager Club Card + Featured Next Match */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 glass-panel rounded-3xl p-6 flex flex-col justify-between gap-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <Avatar src={userProfile?.photoURL} name={userProfile?.username} size="lg" />
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-widest text-[#22d3ee]">
                  Club Hub
                </p>
                <h1 className="font-display italic text-4xl font-extrabold uppercase text-white leading-none mt-1 truncate">
                  {userProfile?.username || 'Player'}
                </h1>
                <p className="text-xs text-slate-300/80 mt-1.5 flex flex-wrap items-center gap-2">
                  <span>{userProfile?.country || 'Uganda'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-white/90">{userProfile?.playerId || 'ID Pending'}</span>
                </p>
              </div>
            </div>

            <div className="sm:text-right shrink-0">
              <p className="text-xs uppercase tracking-wider text-slate-300/75">Club Points</p>
              <p className="font-display italic text-5xl font-extrabold text-[#f5b82e] leading-none tabular-nums">
                {userProfile?.totalPoints || 0}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3 pt-4 border-t border-white/[0.12] tabular-nums">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-300/75">Played</p>
              <p className="font-display text-2xl font-bold text-white">{played}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-300/75">Wins</p>
              <p className="font-display text-2xl font-bold text-[#22c55e]">{wins}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-300/75">Losses</p>
              <p className="font-display text-2xl font-bold text-white">{userProfile?.losses || 0}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-300/75">Win Rate</p>
              <p className="font-display text-2xl font-bold text-[#22d3ee]">{winRate}%</p>
            </div>
          </div>
        </div>

        {/* Featured Next Match / Play Now Card */}
        <div className="lg:col-span-5 glass-panel !border-[#22d3ee]/35 rounded-3xl p-6 flex flex-col justify-between gap-5 shadow-[0_0_32px_rgba(34,211,238,0.12)]">
          {nextMatch ? (
            <>
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-widest text-[#22d3ee]">
                  Next Fixture · {nextMatch.round}
                </p>
                <p className="font-display italic text-2xl font-extrabold uppercase text-white line-clamp-1">
                  {nextMatch.tournamentName}
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 py-3 px-4 rounded-2xl bg-white/[0.06] border border-white/[0.14]">
                <span className="text-sm font-semibold text-white truncate flex-1">
                  {nextMatch.player1Name}
                </span>
                <span className="font-mono text-xs font-bold text-[#f5b82e] px-2.5 py-1 rounded-lg bg-white/[0.08] border border-white/[0.12] shrink-0">
                  {nextMatch.player1Score !== null && nextMatch.player2Score !== null
                    ? `${nextMatch.player1Score} - ${nextMatch.player2Score}`
                    : 'VS'}
                </span>
                <span className="text-sm font-semibold text-white truncate flex-1 text-right">
                  {nextMatch.player2Name}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                {nextMatch.dlsRoomCode ? (
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-slate-300/75">DLS Code</p>
                    <p className="font-mono text-lg font-bold text-[#f5b82e] tracking-widest">
                      {nextMatch.dlsRoomCode}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-300/80">{nextMatch.status}</p>
                )}
                <Link
                  to={`/matches/${nextMatch.id}`}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl btn-glass-primary font-bold text-sm whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" /> Open Match
                </Link>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-widest text-[#22d3ee]">
                  Ready for Kickoff
                </p>
                <h2 className="font-display italic text-3xl font-extrabold uppercase text-white leading-tight">
                  Enter a Live Cup
                </h2>
                <p className="text-sm text-slate-300/85 leading-relaxed">
                  Join an open knockout bracket or round-robin league and compete for verified points and trophies.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link
                  to="/tournaments"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl btn-glass-primary font-bold text-sm whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" /> Play Cups
                </Link>
                <Link
                  to="/create-tournament"
                  className="px-4 py-2.5 rounded-xl btn-glass-secondary font-semibold text-sm whitespace-nowrap"
                >
                  Host Cup
                </Link>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Glass Menu Action Tiles */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {clubTiles.map((tile) => {
          const Icon = tile.icon;
          return (
            <Link
              key={tile.to}
              to={tile.to}
              className="group glass-card rounded-2xl p-4"
            >
              <Icon className={`w-5 h-5 mb-2.5 ${tile.accent}`} />
              <p className="font-display italic text-lg font-bold uppercase text-white leading-none">
                {tile.label}
              </p>
              <p className="text-[11px] text-slate-300/75 mt-1">{tile.desc}</p>
            </Link>
          );
        })}
      </section>

      {/* Clear Player vs Organizer Plan Strip */}
      {userProfile && (
        <section className="glass-panel rounded-2xl px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            {isOrganizer || isSuperAdmin ? (
              userProfile.email?.toLowerCase() === 'projectict81@gmail.com' ? (
                <p className="text-sm text-slate-200">
                  Organizer Hosting Access:{' '}
                  <span className="font-semibold text-[#22c55e]">Super Admin Unlimited</span>
                </p>
              ) : hasActiveOrganizerAccess ? (
                <p className="text-sm text-slate-200">
                  Organizer Plan:{' '}
                  <span className="font-semibold text-[#22c55e]">
                    {getSubscriptionStateLabel(userProfile, organizerTrial, serverTrialStatus)}
                  </span>
                  {(() => {
                    const exp = getOrganizerAccessExpiry(
                      userProfile,
                      organizerTrial,
                      serverTrialStatus
                    );
                    return exp ? (
                      <span className="font-mono text-xs text-slate-300/80 ml-2 tabular-nums">
                        · {getTrialCountdown(exp).label}
                      </span>
                    ) : null;
                  })()}
                </p>
              ) : (
                <p className="text-sm text-slate-200">
                  <span className="font-semibold text-[#f5b82e]">
                    {organizerTrial || userProfile.freeTrialUsed
                      ? 'Organizer pass inactive.'
                      : 'Organizer Free Week available.'}
                  </span>{' '}
                  Activate your 7-day hosting trial or MTN pass to create new tournaments.
                </p>
              )
            ) : (
              <p className="text-sm text-slate-200">
                <span className="font-semibold text-[#22c55e]">Free Player Access:</span>{' '}
                Join any open tournament for free — no free week or subscription required.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-[#22d3ee]" />
                {userProfile.phoneNumber
                  ? formatPhoneDisplay(userProfile.phoneNumber)
                  : 'No phone linked yet'}
              </span>
              <Link to="/notifications" className="inline-flex items-center gap-1.5 hover:text-[#22d3ee]">
                <Bell className="w-3.5 h-3.5 text-[#f5b82e]" />
                {unreadCount > 0 ? `${unreadCount} unread alerts` : 'All alerts read'}
              </Link>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            {!userProfile.phoneNumber && (
              <Link
                to="/profile"
                className="px-3.5 py-2 rounded-xl btn-glass-secondary text-xs font-semibold whitespace-nowrap"
              >
                Link Phone (+256)
              </Link>
            )}
            {isOrganizer || isSuperAdmin ? (
              <Link
                to="/subscription"
                className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 text-center transition-all ${
                  hasActiveOrganizerAccess
                    ? 'btn-glass-secondary'
                    : 'bg-[#f5b82e] hover:bg-[#dfa621] text-[#050814] shadow-[0_6px_18px_rgba(245,184,46,0.28)]'
                }`}
              >
                {hasActiveOrganizerAccess
                  ? 'Manage Hosting Plan'
                  : organizerTrial || userProfile.freeTrialUsed
                  ? 'Renew Organizer Pass'
                  : 'Start Organizer Free Week'}
              </Link>
            ) : (
              <Link
                to="/tournaments"
                className="px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold whitespace-nowrap"
              >
                Browse &amp; Join Cups
              </Link>
            )}
          </div>
        </section>
      )}

      {/* My Tournament Join Requests (Real-Time) */}
      {myRequests.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display italic text-2xl font-extrabold uppercase text-white">
              My Tournament Requests
            </h2>
            <Link to="/my-tournaments" className="text-xs font-semibold text-[#22d3ee] hover:underline">
              View All →
            </Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {myRequests.slice(0, 6).map((req) => (
              <Link
                key={req.id}
                to={`/tournaments/${req.tournamentId}`}
                className="glass-card rounded-2xl p-4 flex items-center justify-between gap-3 hover:border-[#22d3ee]/45"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-white text-sm truncate">{req.tournamentName}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {req.status === 'approved'
                      ? 'Approved to play'
                      : req.status === 'rejected'
                      ? 'Request declined'
                      : 'Pending organizer approval'}
                  </p>
                </div>
                <span
                  className={`text-xs font-bold shrink-0 ${
                    req.status === 'approved'
                      ? 'text-[#22c55e]'
                      : req.status === 'rejected'
                      ? 'text-red-400'
                      : 'text-[#f5b82e]'
                  }`}
                >
                  {req.status === 'approved'
                    ? 'Approved'
                    : req.status === 'rejected'
                    ? 'Declined'
                    : 'Pending'}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Matches + Leaderboard Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div className="lg:col-span-2 space-y-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display italic text-2xl font-extrabold uppercase text-white">
                Upcoming &amp; Active Fixtures
              </h2>
              <Link to="/matches" className="text-xs font-semibold text-[#22d3ee] hover:underline">
                All Fixtures →
              </Link>
            </div>
            {upcomingMatches.length === 0 ? (
              <EmptyState
                icon={Swords}
                title="No Upcoming Fixtures"
                description="Join an open tournament or wait for fixtures to be generated."
                action={
                  <Link
                    to="/tournaments"
                    className="px-4 py-2 rounded-xl btn-glass-primary text-sm font-bold"
                  >
                    Find Tournaments
                  </Link>
                }
              />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {upcomingMatches.map((m) => (
                  <MatchCard key={m.id} match={m} />
                ))}
              </div>
            )}
          </div>

          {recentResults.length > 0 && (
            <div className="space-y-4 pt-2">
              <h2 className="font-display italic text-2xl font-extrabold uppercase text-white">
                Recent Verified Results
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {recentResults.map((m) => (
                  <MatchCard key={m.id} match={m} />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Glass Leaderboard Preview */}
        <aside className="glass-panel rounded-2xl overflow-hidden h-fit">
          <div className="px-5 py-4 border-b border-white/[0.12] flex items-center justify-between">
            <h2 className="font-display italic text-2xl font-extrabold uppercase text-white">
              Top Clubs
            </h2>
            <Link to="/leaderboard" className="text-xs font-semibold text-[#22d3ee] hover:underline">
              Full Table →
            </Link>
          </div>
          {topLeaders.length === 0 ? (
            <p className="p-6 text-sm text-slate-300/80">No ranked players yet.</p>
          ) : (
            <div className="divide-y divide-white/[0.1]">
              {topLeaders.map((p, idx) => (
                <Link
                  key={p.id}
                  to={`/profile/${p.id}`}
                  className="flex items-center justify-between px-5 py-3.5 hover:bg-white/[0.08] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`font-mono text-sm font-bold w-6 tabular-nums ${
                        idx === 0 ? 'text-[#f5b82e]' : 'text-[#22d3ee]'
                      }`}
                    >
                      {idx + 1}.
                    </span>
                    <Avatar src={p.photoURL} name={p.username} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{p.username}</p>
                      <p className="text-xs text-slate-300/75">{p.country}</p>
                    </div>
                  </div>
                  <div className="text-right tabular-nums shrink-0 pl-2">
                    <p className="font-mono text-sm font-bold text-white">{p.totalPoints || 0} pts</p>
                    <p className="text-xs text-slate-300/75">{p.wins || 0}W</p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </aside>
      </div>

      {/* Available Tournaments */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display italic text-2xl font-extrabold uppercase text-white">
            Open Tournaments
          </h2>
          <Link to="/tournaments" className="text-xs font-semibold text-[#22d3ee] hover:underline">
            Explore All →
          </Link>
        </div>
        {tournaments.length === 0 ? (
          <EmptyState
            icon={Trophy}
            title="No Tournaments Open Yet"
            description="Launch the first Dream League Soccer tournament for your community."
            action={
              <Link
                to="/create-tournament"
                className="px-4 py-2 rounded-xl btn-glass-primary text-sm font-bold"
              >
                Create Tournament
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {tournaments.map((t) => (
              <TournamentCard key={t.id} tournament={t} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
