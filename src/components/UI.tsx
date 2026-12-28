import React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Globe,
  Lock,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type { Match, Tournament } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { formatDate } from '../utils/constants';
import { formatUgxExact, isPrizeLockedStatus } from '../utils/subscription';
import { ChampionshipTrophy, sanitizeImageUrl } from './ChampionshipVisuals';

export function Spinner({ text = 'Loading arena data...' }: { text?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-3">
      <div className="w-9 h-9 rounded-full border-2 border-white/15 border-t-[#22d3ee] border-r-[#8b5cf6] animate-spin" />
      <p className="text-sm text-slate-300">{text}</p>
    </div>
  );
}

export function EmptyState({
  icon: Icon = Trophy,
  title,
  description,
  action,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="glass-panel rounded-2xl border-dashed border-white/20 p-10 text-center flex flex-col items-center">
      <Icon className="w-7 h-7 text-[#22d3ee] mb-3 opacity-85" />
      <h3 className="font-display italic text-2xl font-bold uppercase text-white mb-1">{title}</h3>
      <p className="text-sm text-slate-300/80 max-w-md mb-5 leading-relaxed">{description}</p>
      {action}
    </div>
  );
}

export function StatusText({ status }: { status: string }) {
  let colorClass = 'text-slate-300';
  let Icon = Clock;

  switch (status) {
    case 'Registration Open':
    case 'Ongoing':
    case 'In Progress':
    case 'approved':
    case 'Verified':
      colorClass = 'text-[#22c55e]';
      Icon = CheckCircle2;
      break;
    case 'Matched – Pending Verification':
      colorClass = 'text-[#22d3ee]';
      Icon = CheckCircle2;
      break;
    case 'Registration Closed':
    case 'Awaiting Verification':
    case 'Awaiting Opponent Confirmation':
    case 'pending':
      colorClass = 'text-[#f5b82e]';
      Icon = Clock;
      break;
    case 'Awaiting Player Response':
      colorClass = 'text-orange-300';
      Icon = AlertTriangle;
      break;
    case 'Under Organizer Review':
      colorClass = 'text-[#a78bfa]';
      Icon = Clock;
      break;
    case 'Upcoming':
    case 'Awaiting Results':
      colorClass = 'text-[#22d3ee]';
      Icon = Calendar;
      break;
    case 'Completed':
      colorClass = 'text-slate-200';
      Icon = CheckCircle2;
      break;
    case 'Disputed':
    case 'Rejected':
      colorClass = 'text-[#ef4444]';
      Icon = AlertTriangle;
      break;
    default:
      break;
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${colorClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{status}</span>
    </span>
  );
}

export function Avatar({
  src,
  name,
  size = 'md',
}: {
  src?: string;
  name?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [imgFailed, setImgFailed] = React.useState(false);

  const sizeClass =
    size === 'lg'
      ? 'w-20 h-20 text-2xl rounded-2xl'
      : size === 'sm'
      ? 'w-8 h-8 text-xs rounded-xl'
      : 'w-11 h-11 text-sm rounded-xl';

  if (src && !imgFailed) {
    return (
      <img
        src={src}
        alt={name || 'Player avatar'}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} object-cover border border-white/20 shrink-0 bg-white/[0.08]`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} bg-gradient-to-br from-[#22d3ee]/25 to-[#8b5cf6]/25 border border-white/20 flex items-center justify-center font-display italic font-extrabold text-white shrink-0 uppercase backdrop-blur-md`}
      aria-label={name || 'Player avatar'}
    >
      {(name || 'P').slice(0, 2)}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#030612]/70 backdrop-blur-md p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="w-full max-w-lg glass-nav rounded-2xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-white/[0.14]">
          <h3 className="font-display italic text-2xl font-bold uppercase text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="text-slate-300 hover:text-white p-1.5 rounded-xl hover:bg-white/[0.1] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function TournamentCard({ tournament }: { tournament: Tournament }) {
  const slotsText = `${tournament.participantCount || 0}/${tournament.maxParticipants}`;
  const safeLogo = sanitizeImageUrl(tournament.logoUrl);
  return (
    <Link
      to={`/tournaments/${tournament.id}`}
      className="group glass-card rounded-2xl overflow-hidden flex flex-col"
    >
      <div className="h-[2px] w-full bg-gradient-to-r from-[#22d3ee]/40 via-[#3b82f6]/40 to-[#8b5cf6]/40 group-hover:from-[#22d3ee] group-hover:via-[#3b82f6] group-hover:to-[#8b5cf6] transition-all" />
      <div className="p-5 flex flex-col flex-1">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-300/80 mb-3">
          <StatusText status={tournament.status} />
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            {tournament.visibility === 'private' ? (
              <>
                <Lock className="w-3 h-3 text-[#f5b82e]" />
                <span className="text-[#f5b82e]">Private</span>
              </>
            ) : (
              <>
                <Globe className="w-3 h-3 text-slate-300/80" />
                <span>Public</span>
              </>
            )}
          </span>
        </div>

        <div className="flex items-start gap-3 mb-2">
          <div className="w-10 h-10 rounded-xl border border-[#f5b82e]/30 bg-[#091224]/75 flex items-center justify-center overflow-hidden shrink-0">
            {safeLogo ? (
              <img
                src={safeLogo}
                alt={tournament.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <ChampionshipTrophy size="sm" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="font-display italic text-2xl font-extrabold uppercase text-white group-hover:text-[#22d3ee] transition-colors line-clamp-1 leading-tight">
              {tournament.name}
            </h3>
            <p className="text-xs text-slate-300/75 mt-0.5 flex items-center gap-1.5 flex-wrap">
              <span className="text-white/90 font-medium">{tournament.format}</span>
              <span aria-hidden="true">·</span>
              <span>{tournament.region}</span>
            </p>
          </div>
        </div>

        <p className="text-sm text-slate-300/80 line-clamp-2 mb-4 flex-1 leading-relaxed">
          {tournament.description}
        </p>

        {tournament.championName && (
          <div className="mb-3 px-3 py-1.5 rounded-lg bg-[#f5b82e]/[0.08] border border-[#f5b82e]/25 text-xs flex items-center gap-2 text-[#f5b82e]">
            <Trophy className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              Champion: <span className="font-bold text-white">{tournament.championName}</span>
            </span>
          </div>
        )}

        {(tournament.prizePoolUgx || 0) > 0 && (
          <div className="mb-4 px-3 py-2 rounded-xl bg-white/[0.06] border border-[#f5b82e]/30 text-xs flex items-center justify-between gap-2 text-[#f5b82e]">
            <span className="inline-flex items-center gap-1.5 font-mono font-bold tabular-nums">
              <Trophy className="w-3.5 h-3.5 shrink-0" />
              {formatUgxExact(tournament.prizePoolUgx || 0)}
            </span>
            <span
              className={
                isPrizeLockedStatus(tournament.prizeStatus)
                  ? 'text-[#22c55e] font-semibold'
                  : 'text-slate-300/80'
              }
            >
              {tournament.prizeStatus === 'paid_out'
                ? 'Paid Out'
                : isPrizeLockedStatus(tournament.prizeStatus)
                ? 'Locked'
                : 'Pending Deposit'}
            </span>
          </div>
        )}

        <div className="pt-3 border-t border-white/[0.12] flex items-center justify-between gap-2 text-xs text-slate-300/80">
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-white">
            <Users className="w-3.5 h-3.5 text-[#22d3ee]" />
            {slotsText}
          </span>
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Calendar className="w-3.5 h-3.5 text-slate-300/75" />
            {formatDate(tournament.startDate)}
          </span>
        </div>
      </div>
    </Link>
  );
}

export function MatchCard({ match }: { match: Match }) {
  const { currentUser } = useAuth();
  const showScore = match.player1Score !== null && match.player2Score !== null;
  const isParticipant = Boolean(
    currentUser && (currentUser.uid === match.player1Id || currentUser.uid === match.player2Id)
  );
  const showRoomCode =
    isParticipant &&
    Boolean(match.dlsRoomCode) &&
    (match.status === 'Upcoming' || match.status === 'In Progress');
  return (
    <Link to={`/matches/${match.id}`} className="group block glass-card rounded-2xl p-4">
      <div className="flex items-center justify-between gap-2 mb-3 text-xs text-slate-300/80">
        <div className="truncate">
          <span className="text-white/90 font-medium">{match.tournamentName}</span>
          <span className="mx-1.5" aria-hidden="true">·</span>
          <span>{match.round}</span>
        </div>
        <StatusText status={match.resultStatus || match.status} />
      </div>

      <div className="flex items-center justify-between gap-3 py-2">
        <div className="flex items-center gap-2.5 flex-1 min-w-0">
          <Avatar src={match.player1Avatar} name={match.player1Name} size="sm" />
          <span
            className={`text-sm font-semibold truncate ${
              match.winnerId && match.winnerId === match.player1Id ? 'text-[#22c55e]' : 'text-white'
            }`}
          >
            {match.player1Name}
          </span>
        </div>

        <div className="px-3 py-1.5 rounded-xl bg-white/[0.08] border border-white/[0.15] font-mono tabular-nums text-sm font-bold text-white shrink-0">
          {showScore ? `${match.player1Score} - ${match.player2Score}` : 'VS'}
        </div>

        <div className="flex items-center justify-end gap-2.5 flex-1 min-w-0">
          <span
            className={`text-sm font-semibold truncate text-right ${
              match.winnerId && match.winnerId === match.player2Id ? 'text-[#22c55e]' : 'text-white'
            }`}
          >
            {match.player2Name}
          </span>
          <Avatar src={match.player2Avatar} name={match.player2Name} size="sm" />
        </div>
      </div>

      <div className="mt-2 pt-2.5 border-t border-white/[0.12] flex items-center justify-between gap-2 text-xs text-slate-300/80">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="tabular-nums">{formatDate(match.scheduledDate)}</span>
          {match.reportingDeadline && match.status !== 'Completed' && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[#f5b82e]/90 tabular-nums whitespace-nowrap">
                Due {formatDate(match.reportingDeadline)}
              </span>
            </>
          )}
          {showRoomCode && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[#f5b82e] font-semibold tabular-nums whitespace-nowrap">
                Code {match.dlsRoomCode}
              </span>
            </>
          )}
        </div>
        <span className="text-slate-200 group-hover:text-[#22d3ee] font-semibold transition-colors whitespace-nowrap shrink-0">
          Matchday →
        </span>
      </div>
    </Link>
  );
}
