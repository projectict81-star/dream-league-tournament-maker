import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  CheckCircle2,
  Crown,
  History,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldOff,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import type {
  AdminAuditLog,
  AdminInvitation,
  Match,
  OrganizerPermissions,
  OrganizerRecord,
  PlatformSettings,
  SuperAdminRecord,
  Tournament,
  UserProfile,
} from '../types';
import {
  DEFAULT_ORGANIZER_PERMISSIONS,
  normalizeRole,
  ROOT_OWNER_EMAIL,
} from '../utils/rbac';
import { formatDateTime } from '../utils/constants';
import { formatUgxExact, getPrizeStatusLabel, isPrizeLockedStatus } from '../utils/subscription';
import { Modal, StatusText } from './UI';

// -------------------- 1. PLATFORM OVERVIEW --------------------
export function SuperAdminOverviewPanel({
  users,
  organizers,
  tournaments,
  flaggedMatches,
  auditLogs,
  pendingFinancialCount,
  onJumpTab,
}: {
  users: UserProfile[];
  organizers: OrganizerRecord[];
  tournaments: Tournament[];
  flaggedMatches: Match[];
  auditLogs: AdminAuditLog[];
  pendingFinancialCount: number;
  onJumpTab: (tab: string) => void;
}) {
  const playerCount = users.filter((u) => normalizeRole(u.role) === 'player').length;
  const activeOrgCount = organizers.filter((o) => o.status === 'active').length;
  const pendingOrgApps = organizers.filter((o) => o.status === 'pending').length;
  const activeTournaments = tournaments.filter(
    (t) => !t.isSuspended && (t.status === 'Registration Open' || t.status === 'Ongoing')
  ).length;
  const completedTournaments = tournaments.filter((t) => t.status === 'Completed').length;
  const suspendedTournaments = tournaments.filter((t) => t.isSuspended).length;
  const pendingDisputes = flaggedMatches.filter(
    (m) => m.status === 'Disputed' || m.resultStatus === 'Disputed'
  ).length;

  const cards = [
    { label: 'Total Users', value: users.length, accent: 'text-white', tab: 'users' },
    { label: 'Players', value: playerCount, accent: 'text-[#22d3ee]', tab: 'users' },
    { label: 'Active Organizers', value: activeOrgCount, accent: 'text-[#a78bfa]', tab: 'organizers' },
    { label: 'Total Tournaments', value: tournaments.length, accent: 'text-white', tab: 'tournaments' },
    { label: 'Active Cups', value: activeTournaments, accent: 'text-[#22c55e]', tab: 'tournaments' },
    { label: 'Completed Cups', value: completedTournaments, accent: 'text-sky-300', tab: 'tournaments' },
    { label: 'Suspended Cups', value: suspendedTournaments, accent: 'text-amber-300', tab: 'tournaments' },
    { label: 'Pending Disputes', value: pendingDisputes, accent: 'text-rose-400', tab: 'disputes' },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {cards.map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={() => onJumpTab(c.tab)}
            className="glass-card rounded-2xl p-5 text-left transition-transform hover:-translate-y-0.5"
          >
            <p className="text-xs text-slate-400">{c.label}</p>
            <p className={`font-display text-4xl font-bold tabular-nums mt-1 ${c.accent}`}>
              {c.value}
            </p>
          </button>
        ))}
      </div>

      {(pendingOrgApps > 0 || pendingFinancialCount > 0 || pendingDisputes > 0) && (
        <div className="glass-panel !border-[#f5b82e]/35 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <ShieldAlert className="w-5 h-5 text-[#f5b82e] shrink-0" />
            <div className="text-sm text-slate-200">
              Action queue:{' '}
              <strong className="text-white">{pendingOrgApps}</strong> organizer applications ·{' '}
              <strong className="text-white">{pendingFinancialCount}</strong> payment/escrow checks ·{' '}
              <strong className="text-white">{pendingDisputes}</strong> open disputes
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              onJumpTab(pendingOrgApps > 0 ? 'organizers' : pendingDisputes > 0 ? 'disputes' : 'payments')
            }
            className="px-4 py-2 rounded-xl bg-[#f5b82e] text-[#050814] text-xs font-bold"
          >
            Review Queue
          </button>
        </div>
      )}

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.12] flex items-center justify-between">
          <h2 className="font-display italic text-2xl font-bold text-white flex items-center gap-2">
            <Activity className="w-5 h-5 text-[#22d3ee]" /> Recent Platform Activity
          </h2>
          <button
            type="button"
            onClick={() => onJumpTab('audit')}
            className="text-xs font-semibold text-[#22d3ee] hover:underline"
          >
            Full Audit Log →
          </button>
        </div>
        {auditLogs.length === 0 ? (
          <p className="p-6 text-sm text-slate-400">
            No administrative actions logged yet. Sensitive actions appear here permanently.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.08]">
            {auditLogs.slice(0, 8).map((log) => (
              <div key={log.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span className="font-mono text-[#22d3ee] font-semibold mr-2">{log.action}</span>
                  <span className="text-white font-semibold">{log.targetLabel}</span>
                  {log.reason && <span className="text-slate-400"> — {log.reason}</span>}
                </div>
                <div className="text-slate-400 shrink-0 whitespace-nowrap">
                  {log.actorName} · {formatDateTime(log.createdAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// -------------------- 2. ORGANIZER MANAGEMENT --------------------
export function SuperAdminOrganizersPanel({
  organizers,
  invitations,
  tournaments,
  users,
  busyId,
  onInviteOrganizer,
  onApproveOrganizer,
  onUpdatePermissions,
  onSetStatus,
  onRevokeInvitation,
}: {
  organizers: OrganizerRecord[];
  invitations: AdminInvitation[];
  tournaments: Tournament[];
  users: UserProfile[];
  busyId: string | null;
  onInviteOrganizer: (email: string, note: string, permissions: OrganizerPermissions) => Promise<void>;
  onApproveOrganizer: (org: { uid: string; email: string; username: string }, perms: OrganizerPermissions) => Promise<void>;
  onUpdatePermissions: (org: OrganizerRecord, perms: OrganizerPermissions) => Promise<void>;
  onSetStatus: (org: OrganizerRecord, nextStatus: 'active' | 'suspended' | 'revoked', reason: string) => Promise<void>;
  onRevokeInvitation: (invite: AdminInvitation) => Promise<void>;
}) {
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteNote, setInviteNote] = useState('');
  const [invitePerms, setInvitePerms] = useState<OrganizerPermissions>({ ...DEFAULT_ORGANIZER_PERMISSIONS });
  const [statusModal, setStatusModal] = useState<{
    org: OrganizerRecord;
    nextStatus: 'active' | 'suspended' | 'revoked';
  } | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [permModal, setPermModal] = useState<OrganizerRecord | null>(null);
  const [editPerms, setEditPerms] = useState<OrganizerPermissions>({ ...DEFAULT_ORGANIZER_PERMISSIONS });

  const pendingApps = organizers.filter((o) => o.status === 'pending');
  const orgInvites = invitations.filter((i) => i.roleType === 'organizer' && i.status === 'pending');

  // Include legacy creators who don't yet have an organizers doc
  const existingOrgIds = new Set(organizers.map((o) => o.uid));
  const legacyCreators = users.filter((u) => normalizeRole(u.role) === 'organizer' && !existingOrgIds.has(u.uid));

  async function submitInvite(e: React.FormEvent) {
    e.preventDefault();
    await onInviteOrganizer(inviteEmail, inviteNote, invitePerms);
    setInviteEmail('');
    setInviteNote('');
  }

  return (
    <div className="space-y-6">
      {/* Invite Organizer Form */}
      <form onSubmit={submitInvite} className="glass-panel rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <UserPlus className="w-5 h-5 text-[#22d3ee]" />
          <h2 className="font-display italic text-2xl font-bold text-white">Invite New Organizer</h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input
            required
            type="email"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder="organizer@example.com"
            className="rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
          />
          <input
            type="text"
            maxLength={200}
            value={inviteNote}
            onChange={(e) => setInviteNote(e.target.value)}
            placeholder="Invitation note (optional)"
            className="rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-4 text-xs text-slate-300">
          {(
            [
              ['canCreateTournaments', 'Create Tournaments'],
              ['canManagePlayers', 'Manage Players'],
              ['canVerifyMatches', 'Verify Results'],
              ['canPublishAnnouncements', 'Publish Announcements'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={invitePerms[key]}
                onChange={(e) => setInvitePerms({ ...invitePerms, [key]: e.target.checked })}
                className="rounded border-white/20"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <button
          type="submit"
          disabled={busyId === 'invite-org'}
          className="px-5 py-2 rounded-xl btn-glass-primary text-xs font-bold disabled:opacity-50"
        >
          {busyId === 'invite-org' ? 'Sending...' : 'Send Organizer Invitation'}
        </button>
      </form>

      {/* Pending Applications */}
      {pendingApps.length > 0 && (
        <div className="glass-panel !border-[#f5b82e]/35 rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-white/[0.12] text-sm font-bold text-[#f5b82e]">
            Pending Organizer Applications ({pendingApps.length})
          </div>
          <div className="divide-y divide-white/[0.1]">
            {pendingApps.map((org) => (
              <div key={org.uid} className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="font-semibold text-white">{org.username} <span className="text-xs text-slate-400">({org.email})</span></p>
                  <p className="text-xs text-slate-300 mt-1">{org.applicationNote || 'No note provided.'}</p>
                </div>
                <div className="flex gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === org.uid}
                    onClick={() => void onApproveOrganizer(org, org.permissions || DEFAULT_ORGANIZER_PERMISSIONS)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#22c55e] text-[#050814] text-xs font-bold"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStatusModal({ org, nextStatus: 'revoked' });
                      setStatusReason('');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-400/40 text-red-300 text-xs font-semibold"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pending Email Invitations */}
      {orgInvites.length > 0 && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-white/[0.12] text-sm font-semibold text-slate-200">
            Pending Organizer Invitations ({orgInvites.length})
          </div>
          <div className="divide-y divide-white/[0.08]">
            {orgInvites.map((inv) => (
              <div key={inv.id} className="px-5 py-3 flex items-center justify-between gap-4 text-xs">
                <div>
                  <span className="font-mono text-[#22d3ee]">{inv.email}</span>
                  <span className="text-slate-400 ml-2">by {inv.invitedByName}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void onRevokeInvitation(inv)}
                  className="text-red-300 hover:underline font-semibold"
                >
                  Revoke Invite
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* All Organizers Table */}
      <div className="glass-panel rounded-2xl overflow-x-auto">
        <div className="px-5 py-4 border-b border-white/[0.12] flex items-center justify-between">
          <h3 className="font-semibold text-white">Organizer Accounts ({organizers.length + legacyCreators.length})</h3>
          <span className="text-xs text-slate-400">Suspending or removing an organizer never deletes their tournament history.</span>
        </div>
        <table className="w-full text-sm text-left">
          <thead className="border-b border-white/[0.12] text-xs text-slate-400">
            <tr>
              <th className="px-4 py-3 font-medium">Organizer</th>
              <th className="px-4 py-3 font-medium">Tournaments Owned</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.1]">
            {organizers.map((org) => {
              const ownedCount = tournaments.filter(
                (t) => t.creatorId === org.uid || t.ownerOrganizerId === org.uid
              ).length;
              return (
                <tr key={org.uid} className="hover:bg-white/[0.06]">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-white">{org.username}</div>
                    <div className="text-xs text-slate-400">{org.email}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[#22d3ee]">{ownedCount}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`text-xs font-semibold capitalize ${
                        org.status === 'active'
                          ? 'text-[#22c55e]'
                          : org.status === 'suspended'
                          ? 'text-amber-300'
                          : org.status === 'pending'
                          ? 'text-[#f5b82e]'
                          : 'text-red-400'
                      }`}
                    >
                      {org.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap space-x-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPermModal(org);
                        setEditPerms(org.permissions || { ...DEFAULT_ORGANIZER_PERMISSIONS });
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-white/[0.15] text-xs text-slate-200 hover:border-[#22d3ee]/50"
                    >
                      Permissions
                    </button>
                    {org.status === 'active' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setStatusModal({ org, nextStatus: 'suspended' });
                            setStatusReason('');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-amber-400/40 text-amber-300 text-xs font-semibold"
                        >
                          Suspend
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStatusModal({ org, nextStatus: 'revoked' });
                            setStatusReason('');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-red-400/40 text-red-300 text-xs font-semibold"
                        >
                          Revoke
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setStatusModal({ org, nextStatus: 'active' });
                          setStatusReason('');
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-[#22c55e]/40 text-[#22c55e] text-xs font-semibold"
                      >
                        Reactivate
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {legacyCreators.map((u) => {
              const ownedCount = tournaments.filter((t) => t.creatorId === u.uid).length;
              return (
                <tr key={u.uid} className="hover:bg-white/[0.06]">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-white">{u.username} <span className="text-[11px] text-slate-400">(legacy creator)</span></div>
                    <div className="text-xs text-slate-400">{u.email}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-[#22d3ee]">{ownedCount}</td>
                  <td className="px-4 py-3 text-xs font-semibold text-[#22c55e]">active</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => void onApproveOrganizer(u, DEFAULT_ORGANIZER_PERMISSIONS)}
                      className="px-2.5 py-1.5 rounded-lg border border-[#22d3ee]/40 text-[#22d3ee] text-xs font-semibold"
                    >
                      Formalize Record
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Status Modal */}
      <Modal
        open={Boolean(statusModal)}
        onClose={() => setStatusModal(null)}
        title={`Set Organizer ${statusModal?.nextStatus === 'active' ? 'Active' : statusModal?.nextStatus === 'suspended' ? 'Suspended' : 'Revoked'}`}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!statusModal) return;
            await onSetStatus(statusModal.org, statusModal.nextStatus, statusReason);
            setStatusModal(null);
          }}
          className="space-y-4"
        >
          <p className="text-sm text-slate-300">
            Target: <strong className="text-white">{statusModal?.org.username}</strong>. Existing tournaments and match history are preserved.
          </p>
          <textarea
            required={statusModal?.nextStatus !== 'active'}
            rows={3}
            maxLength={500}
            value={statusReason}
            onChange={(e) => setStatusReason(e.target.value)}
            placeholder="Reason for audit log..."
            className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setStatusModal(null)} className="px-4 py-2 rounded-xl btn-glass-secondary text-xs">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#f5b82e] text-[#050814] text-xs font-bold">
              Confirm
            </button>
          </div>
        </form>
      </Modal>

      {/* Permissions Modal */}
      <Modal open={Boolean(permModal)} onClose={() => setPermModal(null)} title={`Permissions: ${permModal?.username || ''}`}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!permModal) return;
            await onUpdatePermissions(permModal, editPerms);
            setPermModal(null);
          }}
          className="space-y-4"
        >
          <div className="space-y-3 text-sm text-slate-200">
            {(
              [
                ['canCreateTournaments', 'Can create new tournaments'],
                ['canManagePlayers', 'Can approve/disqualify tournament players'],
                ['canVerifyMatches', 'Can verify match results & resolve disputes'],
                ['canPublishAnnouncements', 'Can publish tournament announcements'],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editPerms[k]}
                  onChange={(e) => setEditPerms({ ...editPerms, [k]: e.target.checked })}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPermModal(null)} className="px-4 py-2 rounded-xl btn-glass-secondary text-xs">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold">
              Save Permissions
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// -------------------- 3. GLOBAL TOURNAMENTS PANEL --------------------
export function SuperAdminTournamentsPanel({
  tournaments,
  users,
  onSuspend,
  onTransfer,
  onAssignManager,
  onProtectedDelete,
}: {
  tournaments: Tournament[];
  users: UserProfile[];
  onSuspend: (t: Tournament, suspend: boolean, reason: string) => Promise<void>;
  onTransfer: (t: Tournament, newOwner: UserProfile, reason: string) => Promise<void>;
  onAssignManager: (t: Tournament, manager: UserProfile) => Promise<void>;
  onProtectedDelete: (t: Tournament, confirmName: string, reason: string) => Promise<void>;
}) {
  const [suspendTarget, setSuspendTarget] = useState<Tournament | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [transferTarget, setTransferTarget] = useState<Tournament | null>(null);
  const [newOwnerUid, setNewOwnerUid] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [managerTarget, setManagerTarget] = useState<Tournament | null>(null);
  const [managerUid, setManagerUid] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Tournament | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [deleteReason, setDeleteReason] = useState('');

  const eligibleUsers = users.filter((u) => !u.suspended);

  return (
    <div className="space-y-4">
      <div className="glass-panel rounded-2xl overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b border-white/[0.12] text-xs text-slate-400">
            <tr>
              <th className="px-4 py-3 font-medium">Tournament</th>
              <th className="px-4 py-3 font-medium">Owner</th>
              <th className="px-4 py-3 font-medium">Prize Pool</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.1]">
            {tournaments.map((t) => {
              const locked = isPrizeLockedStatus(t.prizeStatus);
              return (
                <tr key={t.id} className="hover:bg-white/[0.06]">
                  <td className="px-4 py-3">
                    <Link to={`/tournaments/${t.id}`} className="font-semibold text-white hover:text-[#22d3ee]">
                      {t.name}
                    </Link>
                    <div className="text-xs text-slate-400">
                      {t.format} · {t.participantCount}/{t.maxParticipants} players
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-300">{t.creatorName}</td>
                  <td className="px-4 py-3 text-xs whitespace-nowrap">
                    {(t.prizePoolUgx || 0) > 0 ? (
                      <div>
                        <span className="font-mono font-bold text-[#f5b82e]">
                          {formatUgxExact(t.prizePoolUgx || 0)}
                        </span>
                        <div className={locked ? 'text-[#22c55e]' : 'text-slate-400'}>
                          {getPrizeStatusLabel(t.prizeStatus)}
                        </div>
                      </div>
                    ) : (
                      <span className="text-slate-500">None</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {t.isSuspended ? (
                      <span className="text-xs font-semibold text-amber-300">Suspended</span>
                    ) : (
                      <StatusText status={t.status} />
                    )}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setManagerTarget(t);
                        setManagerUid('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-white/[0.15] text-xs text-slate-200 hover:border-[#22d3ee]/50"
                    >
                      +Manager
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTransferTarget(t);
                        setNewOwnerUid('');
                        setTransferReason('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-[#a78bfa]/40 text-[#c4b5fd] text-xs font-semibold"
                    >
                      Transfer
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSuspendTarget(t);
                        setSuspendReason('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-amber-400/40 text-amber-300 text-xs font-semibold"
                    >
                      {t.isSuspended ? 'Reactivate' : 'Suspend'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteTarget(t);
                        setDeleteConfirmName('');
                        setDeleteReason('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-500/40 text-red-300 text-xs font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Suspend / Reactivate Modal */}
      <Modal open={Boolean(suspendTarget)} onClose={() => setSuspendTarget(null)} title={suspendTarget?.isSuspended ? 'Reactivate Tournament' : 'Suspend Tournament'}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!suspendTarget) return;
            await onSuspend(suspendTarget, !suspendTarget.isSuspended, suspendReason);
            setSuspendTarget(null);
          }}
          className="space-y-4"
        >
          <p className="text-sm text-slate-300">{suspendTarget?.name}</p>
          <textarea
            required={!suspendTarget?.isSuspended}
            rows={3}
            value={suspendReason}
            onChange={(e) => setSuspendReason(e.target.value)}
            placeholder="Reason recorded in audit log..."
            className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSuspendTarget(null)} className="px-4 py-2 rounded-xl btn-glass-secondary text-xs">Cancel</button>
            <button type="submit" className="px-4 py-2 rounded-xl bg-amber-500 text-[#050814] text-xs font-bold">Confirm</button>
          </div>
        </form>
      </Modal>

      {/* Transfer Ownership Modal */}
      <Modal open={Boolean(transferTarget)} onClose={() => setTransferTarget(null)} title="Transfer Tournament Ownership">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!transferTarget) return;
            const user = eligibleUsers.find((u) => u.uid === newOwnerUid);
            if (!user) return;
            await onTransfer(transferTarget, user, transferReason);
            setTransferTarget(null);
          }}
          className="space-y-4"
        >
          <p className="text-sm text-slate-300">
            Transfer <strong className="text-white">{transferTarget?.name}</strong> from <strong className="text-[#22d3ee]">{transferTarget?.creatorName}</strong> to another active account. History stays intact.
          </p>
          <select
            required
            value={newOwnerUid}
            onChange={(e) => setNewOwnerUid(e.target.value)}
            className="w-full rounded-xl bg-[#0b1024] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white"
          >
            <option value="">Select new owner...</option>
            {eligibleUsers.map((u) => (
              <option key={u.uid} value={u.uid}>{u.username} ({u.email})</option>
            ))}
          </select>
          <input
            required
            type="text"
            value={transferReason}
            onChange={(e) => setTransferReason(e.target.value)}
            placeholder="Reason for transfer..."
            className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTransferTarget(null)} className="px-4 py-2 rounded-xl btn-glass-secondary text-xs">Cancel</button>
            <button type="submit" className="px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold">Transfer Ownership</button>
          </div>
        </form>
      </Modal>

      {/* Assign Co-Manager Modal */}
      <Modal open={Boolean(managerTarget)} onClose={() => setManagerTarget(null)} title="Assign Co-Manager">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!managerTarget) return;
            const user = eligibleUsers.find((u) => u.uid === managerUid);
            if (!user) return;
            await onAssignManager(managerTarget, user);
            setManagerTarget(null);
          }}
          className="space-y-4"
        >
          <select
            required
            value={managerUid}
            onChange={(e) => setManagerUid(e.target.value)}
            className="w-full rounded-xl bg-[#0b1024] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white"
          >
            <option value="">Select user to assign...</option>
            {eligibleUsers.map((u) => (
              <option key={u.uid} value={u.uid}>{u.username} ({u.email})</option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setManagerTarget(null)} className="px-4 py-2 rounded-xl btn-glass-secondary text-xs">Cancel</button>
            <button type="submit" className="px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold">Assign</button>
          </div>
        </form>
      </Modal>

      {/* Protected Delete Modal */}
      <Modal open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Protected Tournament Deletion">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!deleteTarget) return;
            await onProtectedDelete(deleteTarget, deleteConfirmName, deleteReason);
            setDeleteTarget(null);
          }}
          className="space-y-4"
        >
          <p className="text-sm text-slate-300">
            Type <strong className="text-white">{deleteTarget?.name}</strong> exactly to confirm permanent deletion.
          </p>
          <input
            required
            type="text"
            value={deleteConfirmName}
            onChange={(e) => setDeleteConfirmName(e.target.value)}
            placeholder="Exact tournament name"
            className="w-full rounded-xl bg-white/[0.08] border border-red-400/40 px-3.5 py-2 text-sm text-white"
          />
          <textarea
            required
            rows={2}
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.target.value)}
            placeholder="Mandatory deletion reason (logged permanently)"
            className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDeleteTarget(null)} className="px-4 py-2 rounded-xl btn-glass-secondary text-xs">Cancel</button>
            <button type="submit" className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold">Delete Permanently</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// -------------------- 4. CO-ADMINS (ADDITIONAL SUPER ADMINS) --------------------
export function SuperAdminCoAdminsPanel({
  superAdmins,
  invitations,
  isRootOwner,
  onInviteSuperAdmin,
  onRevokeSuperAdmin,
  onRevokeInvitation,
}: {
  superAdmins: SuperAdminRecord[];
  invitations: AdminInvitation[];
  isRootOwner: boolean;
  onInviteSuperAdmin: (email: string, note: string) => Promise<void>;
  onRevokeSuperAdmin: (target: SuperAdminRecord, reason: string) => Promise<void>;
  onRevokeInvitation: (invite: AdminInvitation) => Promise<void>;
}) {
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [revokeTarget, setRevokeTarget] = useState<SuperAdminRecord | null>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const pending = invitations.filter((i) => i.roleType === 'super_admin' && i.status === 'pending');

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Crown className="w-5 h-5 text-[#f5b82e]" />
          <h2 className="font-display italic text-2xl font-bold text-white">Appoint Additional Super Admin</h2>
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">
          Invitations require email verification before acceptance. The platform owner (<span className="font-mono text-[#22d3ee]">{ROOT_OWNER_EMAIL}</span>) can never be revoked or suspended.
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await onInviteSuperAdmin(email, note);
            setEmail('');
            setNote('');
          }}
          className="grid grid-cols-1 md:grid-cols-3 gap-3"
        >
          <input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="trusted-admin@example.com"
            className="rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white"
          />
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Appointment note (optional)"
            className="rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white"
          />
          <button type="submit" className="px-4 py-2.5 rounded-xl bg-[#f5b82e] text-[#050814] text-xs font-bold">
            Send Super Admin Invite
          </button>
        </form>
      </div>

      {pending.length > 0 && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <div className="px-5 py-3 border-b border-white/[0.12] text-xs font-bold text-[#f5b82e]">
            Pending Super Admin Invitations ({pending.length})
          </div>
          <div className="divide-y divide-white/[0.08]">
            {pending.map((inv) => (
              <div key={inv.id} className="px-5 py-3 flex items-center justify-between text-xs">
                <div>
                  <span className="font-mono text-white">{inv.email}</span>
                  <span className="text-slate-400 ml-2">invited by {inv.invitedByEmail}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void onRevokeInvitation(inv)}
                  className="text-red-300 hover:underline font-semibold"
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="glass-panel rounded-2xl overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="border-b border-white/[0.12] text-xs text-slate-400">
            <tr>
              <th className="px-4 py-3 font-medium">Administrator</th>
              <th className="px-4 py-3 font-medium">Appointed By</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.1]">
            <tr>
              <td className="px-4 py-3">
                <div className="font-semibold text-white flex items-center gap-1.5">
                  <Crown className="w-4 h-4 text-[#f5b82e]" /> Platform Owner
                </div>
                <div className="font-mono text-xs text-slate-400">{ROOT_OWNER_EMAIL}</div>
              </td>
              <td className="px-4 py-3 text-xs text-slate-300">Permanent Root Owner</td>
              <td className="px-4 py-3 text-xs font-semibold text-[#22c55e]">Active (Protected)</td>
              <td className="px-4 py-3 text-right text-xs text-slate-500">Cannot be revoked</td>
            </tr>
            {superAdmins.map((sa) => (
              <tr key={sa.uid} className="hover:bg-white/[0.06]">
                <td className="px-4 py-3">
                  <div className="font-semibold text-white">{sa.username}</div>
                  <div className="font-mono text-xs text-slate-400">{sa.email}</div>
                </td>
                <td className="px-4 py-3 text-xs text-slate-300">
                  {sa.appointedByEmail}
                  <div className="text-slate-500">{formatDateTime(sa.appointedAt)}</div>
                </td>
                <td className="px-4 py-3 text-xs font-semibold capitalize">
                  <span className={sa.status === 'active' ? 'text-[#22c55e]' : 'text-red-400'}>
                    {sa.status}
                  </span>
                </td>
                <td className="px-4 py-3 text-right">
                  {sa.status === 'active' && sa.email.toLowerCase() !== ROOT_OWNER_EMAIL && (isRootOwner || true) ? (
                    <button
                      type="button"
                      onClick={() => {
                        setRevokeTarget(sa);
                        setRevokeReason('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-400/40 text-red-300 text-xs font-semibold"
                    >
                      <ShieldOff className="w-3.5 h-3.5" /> Revoke Access
                    </button>
                  ) : (
                    <span className="text-xs text-slate-500">{sa.revokedReason || '—'}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={Boolean(revokeTarget)} onClose={() => setRevokeTarget(null)} title="Revoke Super Admin Access">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!revokeTarget) return;
            await onRevokeSuperAdmin(revokeTarget, revokeReason);
            setRevokeTarget(null);
          }}
          className="space-y-4"
        >
          <p className="text-sm text-slate-300">
            Revoke administrator access for <strong className="text-white">{revokeTarget?.email}</strong>. This action is permanently logged.
          </p>
          <textarea
            required
            rows={3}
            value={revokeReason}
            onChange={(e) => setRevokeReason(e.target.value)}
            placeholder="Reason for revocation..."
            className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRevokeTarget(null)} className="px-4 py-2 rounded-xl btn-glass-secondary text-xs">Cancel</button>
            <button type="submit" className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-bold">Revoke</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// -------------------- 5. GLOBAL PLATFORM SETTINGS --------------------
export function SuperAdminSettingsForm({
  settings,
  onChange,
  onSave,
  saving,
}: {
  settings: PlatformSettings;
  onChange: (next: PlatformSettings) => void;
  onSave: (e: React.FormEvent) => Promise<void>;
  saving: boolean;
}) {
  return (
    <form onSubmit={onSave} className="max-w-2xl glass-panel rounded-2xl p-6 sm:p-8 space-y-5">
      <div className="border-b border-white/[0.12] pb-4 flex items-center gap-2">
        <Settings className="w-5 h-5 text-[#22d3ee]" />
        <div>
          <h2 className="font-display italic text-2xl font-bold text-white">Global Platform Settings</h2>
          <p className="text-xs text-slate-400">Super Admin only. Tournament organizers cannot modify these controls.</p>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs text-slate-300 mb-1">Platform Branding Name</label>
          <input
            type="text"
            maxLength={60}
            value={settings.platformName}
            onChange={(e) => onChange({ ...settings, platformName: e.target.value })}
            className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
          />
        </div>
        <div>
          <label className="block text-xs text-slate-300 mb-1">Public Support Email</label>
          <input
            type="email"
            maxLength={120}
            value={settings.supportEmail}
            onChange={(e) => onChange({ ...settings, supportEmail: e.target.value })}
            placeholder="support@example.com"
            className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
          />
        </div>
      </div>
      <div>
        <label className="block text-xs text-slate-300 mb-1">Global Platform Announcement Banner</label>
        <input
          type="text"
          maxLength={260}
          value={settings.globalBannerText}
          onChange={(e) => onChange({ ...settings, globalBannerText: e.target.value })}
          placeholder="Optional notice displayed across the platform..."
          className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-slate-200">
        {(
          [
            ['globalBannerEnabled', 'Show global banner'],
            ['allowOrganizerApplications', 'Allow organizer applications'],
            ['requireEmailVerification', 'Require email verification for roles'],
            ['defaultAutoPublishOnMatch', 'Default auto-publish on matched scores'],
            ['maintenanceMode', 'Maintenance notice mode'],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={settings[k]}
              onChange={(e) => onChange({ ...settings, [k]: e.target.checked })}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <button
        type="submit"
        disabled={saving}
        className="px-6 py-2.5 rounded-xl btn-glass-primary text-sm font-bold disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save Platform Settings'}
      </button>
    </form>
  );
}

// -------------------- 6. IMMUTABLE AUDIT LOGS PANEL --------------------
export function SuperAdminAuditLogsPanel({
  logs,
  onRefresh,
}: {
  logs: AdminAuditLog[];
  onRefresh: () => void;
}) {
  const [filter, setFilter] = useState('');
  const filtered = filter
    ? logs.filter((l) => l.action === filter)
    : logs;
  const actionTypes = Array.from(new Set(logs.map((l) => l.action))).sort();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <History className="w-5 h-5 text-[#22d3ee]" />
          <h2 className="font-display italic text-2xl font-bold text-white">Permanent Audit Logs ({filtered.length})</h2>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="rounded-xl bg-[#0b1024] border border-white/[0.14] px-3 py-2 text-xs text-white"
          >
            <option value="">All Actions</option>
            {actionTypes.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl btn-glass-secondary text-xs font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      <div className="glass-panel rounded-2xl overflow-x-auto">
        {filtered.length === 0 ? (
          <p className="p-8 text-sm text-slate-400 text-center">No audit entries recorded yet.</p>
        ) : (
          <table className="w-full text-xs text-left">
            <thead className="border-b border-white/[0.12] text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Actor</th>
                <th className="px-4 py-3 font-medium">Action</th>
                <th className="px-4 py-3 font-medium">Target</th>
                <th className="px-4 py-3 font-medium">Reason / Change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.08]">
              {filtered.map((log) => (
                <tr key={log.id} className="hover:bg-white/[0.05]">
                  <td className="px-4 py-3 whitespace-nowrap text-slate-400">{formatDateTime(log.createdAt)}</td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="text-white font-semibold">{log.actorName}</div>
                    <div className="text-slate-500">{log.actorRole}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-[#22d3ee] whitespace-nowrap">{log.action}</td>
                  <td className="px-4 py-3 text-white">{log.targetLabel}</td>
                  <td className="px-4 py-3 text-slate-300 max-w-md">
                    {log.reason}
                    {(log.previousValue || log.newValue) && (
                      <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                        {log.previousValue ? `${log.previousValue} -> ` : ''}{log.newValue}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
