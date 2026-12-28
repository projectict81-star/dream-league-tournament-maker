import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { Lock, Plus, Search, Trophy } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { Tournament } from '../types';
import {
  getTimestampSeconds,
  TOURNAMENT_FORMATS,
  TOURNAMENT_STATUSES,
} from '../utils/constants';
import { joinTournament } from '../services/dbService';
import { EmptyState, Modal, Spinner, TournamentCard } from '../components/UI';

export default function TournamentDiscoveryPage() {
  const { currentUser, userProfile } = useAuth();
  const { addToast } = useToast();

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [formatFilter, setFormatFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');

  const [privateModalOpen, setPrivateModalOpen] = useState(false);
  const [inviteCode, setInviteCode] = useState('');
  const [joiningPrivate, setJoiningPrivate] = useState(false);

  async function fetchTournaments() {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'tournaments'), limit(100)));
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Tournament, 'id'>) }))
        .sort((a, b) => getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt));
      setTournaments(list);
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not load tournaments.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchTournaments();
  }, []);

  const filtered = tournaments.filter((t) => {
    const q = search.toLowerCase();
    const matchSearch =
      t.name.toLowerCase().includes(q) || (t.region || '').toLowerCase().includes(q);
    const matchFormat = formatFilter === 'All' || t.format === formatFilter;
    const matchStatus = statusFilter === 'All' || t.status === statusFilter;
    return matchSearch && matchFormat && matchStatus;
  });

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault();
    if (!userProfile) {
      addToast('Sign in first to join a private tournament.', 'info');
      return;
    }
    const code = inviteCode.trim().toUpperCase();
    const target = tournaments.find((t) => t.visibility === 'private' && t.inviteCode === code);
    if (!target) {
      return addToast('No private tournament matches that invitation code.', 'error');
    }
    setJoiningPrivate(true);
    try {
      const status = await joinTournament(target, userProfile, code);
      addToast(
        status === 'approved'
          ? `Joined ${target.name}.`
          : 'Registration submitted for organizer approval.',
        'success'
      );
      setPrivateModalOpen(false);
      setInviteCode('');
      void fetchTournaments();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Failed to join tournament.', 'error');
    } finally {
      setJoiningPrivate(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.14] pb-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#22d3ee] mb-1">
            Live Competitions
          </p>
          <h1 className="font-display italic text-4xl sm:text-5xl font-extrabold uppercase text-white leading-none">
            Tournaments
          </h1>
          <p className="text-sm text-slate-400 mt-1.5">
            Browse Dream League Soccer cups and leagues in Uganda and worldwide.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          {currentUser ? (
            <>
              <button
                type="button"
                onClick={() => setPrivateModalOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] text-sm font-semibold text-[#F5B82E] hover:border-[#F5B82E]/60 transition-colors whitespace-nowrap"
              >
                <Lock className="w-4 h-4" /> Invite Code
              </button>
              <Link
                to="/create-tournament"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg btn-glass-primary font-bold text-sm transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" /> Host Cup
              </Link>
            </>
          ) : (
            <Link
              to="/register"
              className="px-5 py-2.5 rounded-lg btn-glass-primary font-bold text-sm transition-colors whitespace-nowrap"
            >
              Join Arena to Play
            </Link>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="md:col-span-2 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by tournament name or country..."
            className="w-full rounded-lg bg-white/[0.06] backdrop-blur-[15px] border border-white/[0.14] pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
          />
        </div>
        <select
          aria-label="Filter by tournament format"
          value={formatFilter}
          onChange={(e) => setFormatFilter(e.target.value)}
          className="rounded-lg bg-white/[0.06] backdrop-blur-[15px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
        >
          <option value="All">All Formats</option>
          {TOURNAMENT_FORMATS.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by tournament status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg bg-white/[0.06] backdrop-blur-[15px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
        >
          <option value="All">All Statuses</option>
          {TOURNAMENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <Spinner text="Loading tournaments..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Trophy}
          title="No Matching Tournaments"
          description={
            currentUser
              ? 'Try clearing your search filters or host a new tournament.'
              : 'No public tournaments match right now. Sign up to host the first cup!'
          }
          action={
            <Link
              to={currentUser ? '/create-tournament' : '/register'}
              className="px-4 py-2 rounded-lg btn-glass-primary text-sm font-bold"
            >
              {currentUser ? 'Host Tournament' : 'Create Account'}
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((t) => (
            <TournamentCard key={t.id} tournament={t} />
          ))}
        </div>
      )}

      <Modal
        open={privateModalOpen}
        onClose={() => setPrivateModalOpen(false)}
        title="Join Private Tournament"
      >
        <form onSubmit={handleJoinByCode} className="space-y-4">
          <p className="text-sm text-slate-400">
            Enter the 8-character invitation code provided by the tournament organizer.
          </p>
          <input
            required
            type="text"
            maxLength={12}
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            placeholder="UG8K2P9Q"
            className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-4 py-3 text-center font-mono text-lg tracking-widest uppercase text-white focus:border-[#22d3ee] focus:outline-none"
          />
          <button
            disabled={joiningPrivate}
            type="submit"
            className="w-full py-2.5 rounded-lg btn-glass-primary font-bold text-sm"
          >
            {joiningPrivate ? 'Joining...' : 'Join Tournament'}
          </button>
        </form>
      </Modal>
    </div>
  );
}
