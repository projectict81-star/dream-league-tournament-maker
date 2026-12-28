import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  XCircle,
} from 'lucide-react';
import { auth, db, formatFirebaseError } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type {
  CreatorDonation,
  Match,
  OrganizerPermissions,
  OrganizerRecord,
  PlatformConfig,
  PlatformSettings,
  PrizeDeposit,
  PrizePayout,
  SubscriptionPayment,
  SuperAdminRecord,
  Tournament,
  UserProfile,
  AdminAuditLog,
  AdminInvitation,
} from '../types';
import {
  completePrizePayout,
  DEFAULT_PLATFORM_CONFIG,
  getPlatformConfig,
  reviewCreatorDonation,
  reviewPrizeDeposit,
  reviewSubscriptionPayment,
  sendPrivateAdminReply,
  updatePlatformConfig,
} from '../services/dbService';
import {
  approveOrganizer,
  assignTournamentManager,
  fetchAdminAuditLogs,
  fetchAdminInvitations,
  fetchOrganizers,
  fetchSuperAdmins,
  getPlatformSettings,
  inviteOrganizer,
  inviteSuperAdmin,
  overrideMatchDecision,
  protectedDeleteTournament,
  revokeInvitation,
  revokeSuperAdmin,
  savePlatformSettings,
  setGlobalPlayerSuspended,
  setOrganizerStatus,
  setTournamentSuspended,
  transferTournamentOwnership,
  updateOrganizerPermissions,
  type AuditActor,
} from '../services/rbacService';
import { DEFAULT_PLATFORM_SETTINGS, getRoleLabel, normalizeRole, ROOT_OWNER_EMAIL } from '../utils/rbac';
import {
  SuperAdminAuditLogsPanel,
  SuperAdminCoAdminsPanel,
  SuperAdminOrganizersPanel,
  SuperAdminOverviewPanel,
  SuperAdminSettingsForm,
  SuperAdminTournamentsPanel,
} from '../components/SuperAdminPanels';
import { formatDateTime, getTimestampSeconds } from '../utils/constants';
import {
  formatUgx,
  formatUgxExact,
  getDaysRemaining,
  getPlanName,
  getPrizeStatusLabel,
  getSubscriptionStateLabel,
  hasActiveSubscription,
  isPrizeLockedStatus,
} from '../utils/subscription';
import AdminSecurityPanel from '../components/AdminSecurityPanel';
import { Modal, Spinner, StatusText } from '../components/UI';

type AdminTab =
  | 'overview'
  | 'organizers'
  | 'tournaments'
  | 'users'
  | 'disputes'
  | 'coadmins'
  | 'payments'
  | 'prizes'
  | 'tips'
  | 'settings'
  | 'audit'
  | 'security'
  | 'rules';

export default function AdminDashboardPage() {
  const { userProfile, rbacSubject, isRootOwner } = useAuth();
  const { addToast } = useToast();

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<string>('all');
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [flaggedMatches, setFlaggedMatches] = useState<Match[]>([]);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [prizeDeposits, setPrizeDeposits] = useState<PrizeDeposit[]>([]);
  const [prizePayouts, setPrizePayouts] = useState<PrizePayout[]>([]);
  const [donations, setDonations] = useState<CreatorDonation[]>([]);
  const [organizers, setOrganizers] = useState<OrganizerRecord[]>([]);
  const [superAdmins, setSuperAdmins] = useState<SuperAdminRecord[]>([]);
  const [invitations, setInvitations] = useState<AdminInvitation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings>(DEFAULT_PLATFORM_SETTINGS);
  const [savingPlatformSettings, setSavingPlatformSettings] = useState(false);

  const [sectionErrors, setSectionErrors] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);

  const [confirmDelete, setConfirmDelete] = useState<Tournament | null>(null);
  const [confirmSuspendUser, setConfirmSuspendUser] = useState<UserProfile | null>(null);
  const [suspendUserReason, setSuspendUserReason] = useState('');

  const [overrideMatch, setOverrideMatch] = useState<Match | null>(null);
  const [overrideP1, setOverrideP1] = useState(0);
  const [overrideP2, setOverrideP2] = useState(0);
  const [overrideReason, setOverrideReason] = useState('');

  const [reviewingPayment, setReviewingPayment] = useState<SubscriptionPayment | null>(null);
  const [reviewingDeposit, setReviewingDeposit] = useState<PrizeDeposit | null>(null);
  const [reviewingDonation, setReviewingDonation] = useState<CreatorDonation | null>(null);
  const [rejectNote, setRejectNote] = useState('');

  const [payingTicket, setPayingTicket] = useState<PrizePayout | null>(null);
  const [payoutTxId, setPayoutTxId] = useState('');
  const [payoutNote, setPayoutNote] = useState('');

  const [replyTarget, setReplyTarget] = useState<UserProfile | null>(null);
  const [replyTitle, setReplyTitle] = useState('Private MTN Payment Instructions');
  const [replyBody, setReplyBody] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);

  const [siteConfig, setSiteConfig] = useState<PlatformConfig>(DEFAULT_PLATFORM_CONFIG);
  const [savingConfig, setSavingConfig] = useState(false);

  const actor: AuditActor | null = userProfile
    ? {
        uid: userProfile.uid,
        username: userProfile.username || 'Super Admin',
        email: userProfile.email || '',
        role: 'super_admin',
      }
    : null;

  const [rulesText, setRulesText] = useState('');
  const [rulesMeta, setRulesMeta] = useState<{ lines: number; bytes: number } | null>(null);
  const [rulesLoading, setRulesLoading] = useState(false);
  const [rulesError, setRulesError] = useState('');
  const [rulesCopied, setRulesCopied] = useState(false);
  const rulesRef = React.useRef<HTMLTextAreaElement | null>(null);

  const loadRules = useCallback(async () => {
    setRulesLoading(true);
    setRulesError('');
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Please sign in again to load Firebase rules.');
      const resp = await fetch('/api/admin/firestore-rules', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await resp.json()) as {
        rules?: string;
        lines?: number;
        bytes?: number;
        error?: string;
      };
      if (!resp.ok || !data.rules) {
        throw new Error(data.error || 'Could not load Firebase rules.');
      }
      setRulesText(data.rules);
      setRulesMeta({
        lines: data.lines || data.rules.split('\n').length,
        bytes: data.bytes || data.rules.length,
      });
    } catch (err) {
      setRulesError(err instanceof Error ? err.message : 'Failed to load Firebase rules.');
    } finally {
      setRulesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'rules' && !rulesText && !rulesLoading) {
      void loadRules();
    }
  }, [tab, rulesText, rulesLoading, loadRules]);

  async function handleCopyRules() {
    if (!rulesText) return;
    try {
      await navigator.clipboard.writeText(rulesText);
    } catch {
      const el = rulesRef.current;
      if (el) {
        el.focus();
        el.select();
        el.setSelectionRange(0, rulesText.length);
        document.execCommand('copy');
      }
    }
    setRulesCopied(true);
    addToast('All Firebase rules copied to clipboard.', 'success');
    window.setTimeout(() => setRulesCopied(false), 3000);
  }

  function handleDownloadRules() {
    if (!rulesText) return;
    const blob = new Blob([rulesText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'firestore.rules';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    addToast('Downloaded firestore.rules.', 'success');
  }

  const loadAll = useCallback(async () => {
    setLoading(true);
    const errors: Record<string, string> = {};

    try {
      const [uSnap, tSnap, mSnap, cfg] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(250))),
        getDocs(query(collection(db, 'tournaments'), limit(250))),
        getDocs(query(collection(db, 'matches'), limit(300))),
        getPlatformConfig(),
      ]);
      setUsers(uSnap.docs.map((d) => ({ ...(d.data() as UserProfile), uid: d.id, id: d.id })));
      setTournaments(
        tSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tournament, 'id'>) }))
      );
      setFlaggedMatches(
        mSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Match, 'id'>) }))
          .filter((m) => ['Disputed', 'Awaiting Verification'].includes(m.status))
      );
      setSiteConfig(cfg);
    } catch (err) {
      addToast(formatFirebaseError(err, 'Failed to load admin console.'), 'error');
    }

    // Isolated optional financial/escrow collection fetches
    try {
      const pSnap = await getDocs(query(collection(db, 'subscriptionPayments'), limit(200)));
      const pList = pSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionPayment, 'id'>) }))
        .sort((a, b) => {
          if (a.status === 'pending' && b.status !== 'pending') return -1;
          if (b.status === 'pending' && a.status !== 'pending') return 1;
          return getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt);
        });
      setPayments(pList);
    } catch (err) {
      errors.payments = formatFirebaseError(err, 'Publish firestore.rules to manage payments.');
      setPayments([]);
    }

    try {
      const [dSnap, poSnap] = await Promise.all([
        getDocs(query(collection(db, 'prizeDeposits'), limit(200))),
        getDocs(query(collection(db, 'prizePayouts'), limit(200))),
      ]);
      setPrizeDeposits(
        dSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<PrizeDeposit, 'id'>) }))
          .sort((a, b) => {
            if (a.status === 'pending' && b.status !== 'pending') return -1;
            if (b.status === 'pending' && a.status !== 'pending') return 1;
            return getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt);
          })
      );
      setPrizePayouts(
        poSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<PrizePayout, 'id'>) }))
          .sort((a, b) => {
            if (a.status !== 'paid' && b.status === 'paid') return -1;
            if (b.status !== 'paid' && a.status === 'paid') return 1;
            return getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt);
          })
      );
    } catch (err) {
      errors.prizes = formatFirebaseError(
        err,
        'Publish the updated firestore.rules (prizeDeposits & prizePayouts) to manage prize escrow.'
      );
      setPrizeDeposits([]);
      setPrizePayouts([]);
    }

    try {
      const tipSnap = await getDocs(query(collection(db, 'donations'), limit(200)));
      setDonations(
        tipSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CreatorDonation, 'id'>) }))
          .sort((a, b) => {
            if (a.status === 'pending' && b.status !== 'pending') return -1;
            if (b.status === 'pending' && a.status !== 'pending') return 1;
            return getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt);
          })
      );
    } catch (err) {
      errors.tips = formatFirebaseError(
        err,
        'Publish the updated firestore.rules (donations) to manage creator tips.'
      );
      setDonations([]);
    }

    // Load new RBAC collections gracefully so older published rules never crash the dashboard
    try {
      const [orgList, saList, invList, logList, gSettings] = await Promise.all([
        fetchOrganizers().catch(() => []),
        fetchSuperAdmins().catch(() => []),
        fetchAdminInvitations().catch(() => []),
        fetchAdminAuditLogs(150).catch(() => []),
        getPlatformSettings(),
      ]);
      setOrganizers(orgList);
      setSuperAdmins(saList);
      setInvitations(invList);
      setAuditLogs(logList);
      setPlatformSettings(gSettings);
    } catch {
      // Optional RBAC collections fallback gracefully until new rules are published
    }

    setSectionErrors(errors);
    setLoading(false);
  }, [addToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Cross-check duplicate Transaction IDs across payments, deposits, and donations
  const duplicateTxIds = useMemo(() => {
    const counts = new Map<string, number>();
    const record = (txId: string, status: string) => {
      if (!txId || status === 'rejected') return;
      counts.set(txId, (counts.get(txId) || 0) + 1);
    };
    payments.forEach((p) => record(p.transactionId, p.status));
    prizeDeposits.forEach((d) => record(d.transactionId, d.status));
    donations.forEach((t) => record(t.transactionId, t.status));
    const dups = new Set<string>();
    counts.forEach((count, tx) => {
      if (count > 1) dups.add(tx);
    });
    return dups;
  }, [payments, prizeDeposits, donations]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (userRoleFilter === 'suspended' && !u.suspended) return false;
      if (
        userRoleFilter !== 'all' &&
        userRoleFilter !== 'suspended' &&
        normalizeRole(u.role) !== userRoleFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        u.username?.toLowerCase().includes(q) ||
        u.email?.toLowerCase().includes(q) ||
        u.playerId?.toLowerCase().includes(q) ||
        u.country?.toLowerCase().includes(q)
      );
    });
  }, [users, userSearch, userRoleFilter]);

  async function executeToggleSuspend(u: UserProfile) {
    if (!actor) return;
    try {
      await setGlobalPlayerSuspended(u, !u.suspended, suspendUserReason, actor);
      addToast(`${u.username} ${u.suspended ? 'reactivated' : 'suspended'} platform-wide.`, 'info');
      setConfirmSuspendUser(null);
      setSuspendUserReason('');
      void loadAll();
    } catch (err) {
      addToast(formatFirebaseError(err, 'Action failed.'), 'error');
    }
  }

  async function handleSaveGlobalSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!actor) return;
    setSavingPlatformSettings(true);
    try {
      await savePlatformSettings(platformSettings, actor);
      addToast('Global platform settings saved and audited.', 'success');
      void loadAll();
    } catch (err) {
      addToast(formatFirebaseError(err, 'Failed to save global settings.'), 'error');
    } finally {
      setSavingPlatformSettings(false);
    }
  }

  async function handleOverrideSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!overrideMatch || !actor || !userProfile) return;
    setBusyId(overrideMatch.id);
    try {
      await overrideMatchDecision({
        match: overrideMatch,
        player1Score: overrideP1,
        player2Score: overrideP2,
        reason: overrideReason,
        actor,
        reviewerProfile: userProfile,
      });
      addToast('Match result overridden and permanently logged.', 'success');
      setOverrideMatch(null);
      setOverrideReason('');
      await loadAll();
    } catch (err) {
      addToast(formatFirebaseError(err, 'Override failed.'), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handlePaymentDecision(
    payment: SubscriptionPayment,
    decision: 'approved' | 'rejected',
    adminNote = ''
  ) {
    if (!userProfile) return;
    setBusyId(payment.id);
    try {
      await reviewSubscriptionPayment({
        payment,
        reviewerProfile: userProfile,
        decision,
        adminNote,
      });
      addToast(
        decision === 'approved'
          ? `Approved ${payment.username}'s ${getPlanName(payment.plan)}.`
          : `Rejected ${payment.username}'s payment request.`,
        decision === 'approved' ? 'success' : 'info'
      );
      setReviewingPayment(null);
      setRejectNote('');
      await loadAll();
    } catch (err) {
      addToast(formatFirebaseError(err, 'Payment review failed.'), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDepositDecision(
    deposit: PrizeDeposit,
    decision: 'approved' | 'rejected',
    adminNote = ''
  ) {
    if (!userProfile) return;
    setBusyId(deposit.id);
    try {
      await reviewPrizeDeposit({
        deposit,
        reviewerProfile: userProfile,
        decision,
        adminNote,
      });
      addToast(
        decision === 'approved'
          ? `Prize pool verified and locked for ${deposit.tournamentName}.`
          : `Prize deposit rejected for ${deposit.tournamentName}.`,
        decision === 'approved' ? 'success' : 'info'
      );
      setReviewingDeposit(null);
      setRejectNote('');
      await loadAll();
    } catch (err) {
      addToast(formatFirebaseError(err, 'Prize deposit review failed.'), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleCompletePayout(e: React.FormEvent) {
    e.preventDefault();
    if (!userProfile || !payingTicket) return;
    setBusyId(payingTicket.id);
    try {
      await completePrizePayout({
        payout: payingTicket,
        reviewerProfile: userProfile,
        payoutTxId,
        adminNote: payoutNote,
      });
      addToast(`Marked payout #${payingTicket.rank} as paid with receipt proof.`, 'success');
      setPayingTicket(null);
      setPayoutTxId('');
      setPayoutNote('');
      await loadAll();
    } catch (err) {
      addToast(formatFirebaseError(err, 'Failed to record payout.'), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDonationDecision(
    donation: CreatorDonation,
    decision: 'approved' | 'rejected',
    adminNote = ''
  ) {
    if (!userProfile) return;
    setBusyId(donation.id);
    try {
      await reviewCreatorDonation({
        donation,
        reviewerProfile: userProfile,
        decision,
        adminNote,
      });
      addToast(
        decision === 'approved'
          ? `Verified tip from ${donation.username}.`
          : `Marked tip from ${donation.username} as rejected.`,
        decision === 'approved' ? 'success' : 'info'
      );
      setReviewingDonation(null);
      setRejectNote('');
      await loadAll();
    } catch (err) {
      addToast(formatFirebaseError(err, 'Tip review failed.'), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSendPrivateReply(e: React.FormEvent) {
    e.preventDefault();
    if (!replyTarget) return;
    setSendingReply(true);
    try {
      await sendPrivateAdminReply({
        targetUserId: replyTarget.uid,
        title: replyTitle,
        message: replyBody,
        link: '/subscription',
      });
      addToast(`Private message delivered to ${replyTarget.username}.`, 'success');
      setReplyTarget(null);
      setReplyBody('');
    } catch (err) {
      addToast(formatFirebaseError(err, 'Could not send private reply.'), 'error');
    } finally {
      setSendingReply(false);
    }
  }

  async function handleSaveSiteConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingConfig(true);
    try {
      await updatePlatformConfig({
        creatorName: siteConfig.creatorName,
        creatorTitle: siteConfig.creatorTitle,
        creatorBio: siteConfig.creatorBio,
        location: siteConfig.location,
      });
      addToast('About page creator details saved.', 'success');
    } catch (err) {
      addToast(formatFirebaseError(err, 'Failed to save creator details.'), 'error');
    } finally {
      setSavingConfig(false);
    }
  }

  async function executeRemoveTournament() {
    if (!confirmDelete) return;
    try {
      await deleteDoc(doc(db, 'tournaments', confirmDelete.id));
      addToast('Tournament removed.', 'info');
      setConfirmDelete(null);
      void loadAll();
    } catch (err) {
      addToast(formatFirebaseError(err, 'Deletion failed.'), 'error');
    }
  }

  if (loading) return <Spinner text="Loading administrator console..." />;

  const pendingPaymentsCount = payments.filter((p) => p.status === 'pending').length;
  const pendingDepositsCount = prizeDeposits.filter((d) => d.status === 'pending').length;
  const pendingPayoutsCount = prizePayouts.filter((p) => p.status !== 'paid').length;
  const pendingTipsCount = donations.filter((d) => d.status === 'pending').length;
  const verifiedTipsTotal = donations
    .filter((d) => d.status === 'approved')
    .reduce((sum, d) => sum + (d.amountUgx || 0), 0);

  return (
    <div className="space-y-8">
      <div className="border-b border-white/[0.14] pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#f5b82e] mb-1">
            <ShieldCheck className="w-4 h-4" />
            <span>Platform Owner · Super Admin Console</span>
          </p>
          <h1 className="font-display italic text-4xl font-extrabold uppercase text-white">
            Super Admin Dashboard
          </h1>
          <p className="text-sm text-slate-300/85 mt-1">
            Full platform governance — organizers, tournaments, global players, dispute overrides, co-admins, MTN escrow, settings, and permanent audit logs.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <Link
            to="/organizer"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#22d3ee]/40 bg-white/[0.06] text-xs font-semibold text-[#22d3ee] hover:bg-white/[0.1]"
          >
            Open Organizer Hub →
          </Link>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] hover:border-[#22d3ee]/60 text-xs font-semibold text-slate-200 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh Data
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 p-1.5 glass-panel rounded-2xl w-full">
        {[
          { key: 'overview', label: 'Overview' },
          { key: 'organizers', label: `Organizers (${organizers.length})` },
          { key: 'tournaments', label: `Tournaments (${tournaments.length})` },
          { key: 'users', label: `Players (${users.length})` },
          { key: 'disputes', label: `Disputes & Overrides (${flaggedMatches.length})` },
          { key: 'coadmins', label: `Co-Admins (${superAdmins.length + 1})` },
          { key: 'payments', label: `Subscriptions (${pendingPaymentsCount})` },
          { key: 'prizes', label: `Prize Escrow (${pendingDepositsCount + pendingPayoutsCount})` },
          { key: 'tips', label: `Creator Tips (${pendingTipsCount})` },
          { key: 'settings', label: 'Platform Settings' },
          { key: 'audit', label: `Audit Logs (${auditLogs.length})` },
          { key: 'security', label: 'Security & Fraud' },
          { key: 'rules', label: 'Firebase Rules' },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key as AdminTab)}
            className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all whitespace-nowrap ${
              tab === t.key
                ? 'bg-white/[0.14] text-[#f5b82e] border border-[#f5b82e]/40'
                : 'text-slate-300 border border-transparent hover:text-white hover:bg-white/[0.06]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* OVERVIEW TAB */}
      {tab === 'overview' && (
        <SuperAdminOverviewPanel
          users={users}
          organizers={organizers}
          tournaments={tournaments}
          flaggedMatches={flaggedMatches}
          auditLogs={auditLogs}
          pendingFinancialCount={
            pendingPaymentsCount + pendingDepositsCount + pendingPayoutsCount + pendingTipsCount
          }
          onJumpTab={(next) => setTab(next as AdminTab)}
        />
      )}

      {/* SECURITY & FRAUD TAB */}
      {tab === 'security' && <AdminSecurityPanel />}

      {/* ORGANIZERS TAB */}
      {tab === 'organizers' && actor && (
        <SuperAdminOrganizersPanel
          organizers={organizers}
          invitations={invitations}
          tournaments={tournaments}
          users={users}
          busyId={busyId}
          onInviteOrganizer={async (email, note, perms: OrganizerPermissions) => {
            setBusyId('invite-org');
            try {
              await inviteOrganizer(email, note, perms, actor);
              addToast(`Organizer invitation sent to ${email}.`, 'success');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Invite failed.'), 'error');
            } finally {
              setBusyId(null);
            }
          }}
          onApproveOrganizer={async (org, perms) => {
            setBusyId(org.uid);
            try {
              await approveOrganizer(org, perms, actor);
              addToast(`${org.username} approved as Tournament Organizer.`, 'success');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Approval failed.'), 'error');
            } finally {
              setBusyId(null);
            }
          }}
          onUpdatePermissions={async (org, perms) => {
            try {
              await updateOrganizerPermissions(org, perms, actor);
              addToast(`Updated permissions for ${org.username}.`, 'success');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Update failed.'), 'error');
            }
          }}
          onSetStatus={async (org, nextStatus, reason) => {
            try {
              await setOrganizerStatus(org, nextStatus, reason, actor);
              addToast(`${org.username} set to ${nextStatus}. Tournament history preserved.`, 'info');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Status change failed.'), 'error');
            }
          }}
          onRevokeInvitation={async (inv) => {
            try {
              await revokeInvitation(inv, actor);
              addToast('Invitation revoked.', 'info');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Could not revoke invitation.'), 'error');
            }
          }}
        />
      )}

      {/* CO-ADMINS TAB */}
      {tab === 'coadmins' && actor && rbacSubject && (
        <SuperAdminCoAdminsPanel
          superAdmins={superAdmins}
          invitations={invitations}
          isRootOwner={isRootOwner}
          onInviteSuperAdmin={async (email, note) => {
            try {
              await inviteSuperAdmin(email, note, actor);
              addToast(`Super Admin invitation created for ${email}.`, 'success');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Invitation failed.'), 'error');
            }
          }}
          onRevokeSuperAdmin={async (target, reason) => {
            try {
              await revokeSuperAdmin(target, reason, actor, rbacSubject);
              addToast(`Revoked Super Admin access for ${target.email}.`, 'info');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Revoke failed.'), 'error');
            }
          }}
          onRevokeInvitation={async (inv) => {
            try {
              await revokeInvitation(inv, actor);
              addToast('Invitation revoked.', 'info');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Could not revoke invitation.'), 'error');
            }
          }}
        />
      )}

      {/* AUDIT LOGS TAB */}
      {tab === 'audit' && (
        <SuperAdminAuditLogsPanel logs={auditLogs} onRefresh={() => void loadAll()} />
      )}

      {/* USERS TAB */}
      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative max-w-sm flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search username, email, ID, or country..."
                className="w-full rounded-lg bg-white/[0.06] backdrop-blur-[15px] border border-white/[0.14] pl-9 pr-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
              />
            </div>
            <select
              value={userRoleFilter}
              onChange={(e) => setUserRoleFilter(e.target.value)}
              className="rounded-lg bg-[#0b1024] border border-white/[0.14] px-3 py-2 text-xs text-white"
            >
              <option value="all">All Roles</option>
              <option value="player">Players</option>
              <option value="organizer">Organizers</option>
              <option value="super_admin">Super Admins</option>
              <option value="suspended">Suspended Only</option>
            </select>
          </div>

          <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="border-b border-white/[0.14] text-xs text-slate-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Player</th>
                  <th className="px-4 py-3 font-medium">Country / ID</th>
                  <th className="px-4 py-3 font-medium">Plan</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.12]">
                {filteredUsers.map((u) => {
                  const subActive = hasActiveSubscription(u);
                  const days = getDaysRemaining(u);
                  const isSelf = u.uid === userProfile?.uid;
                  return (
                    <tr key={u.uid} className="hover:bg-white/[0.09] backdrop-blur-[12px]">
                      <td className="px-4 py-3">
                        <Link
                          to={`/profile/${u.uid}`}
                          className="font-semibold text-white hover:text-[#22d3ee]"
                        >
                          {u.username} {isSelf && <span className="text-xs text-slate-400">(You)</span>}
                        </Link>
                        <div className="text-xs text-slate-400">{u.email}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-300">
                        {u.country}
                        <div className="font-mono text-slate-500">{u.playerId}</div>
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        <div className={subActive ? 'font-semibold text-[#22C55E]' : 'text-slate-400'}>
                          {getSubscriptionStateLabel(u)}
                        </div>
                        {u.email?.toLowerCase() !== 'projectict81@gmail.com' && subActive && (
                          <div className="text-slate-400 font-mono tabular-nums">{days}d left</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            normalizeRole(u.role) === 'super_admin' || u.email?.toLowerCase() === ROOT_OWNER_EMAIL
                              ? 'text-[#f5b82e]'
                              : normalizeRole(u.role) === 'organizer'
                              ? 'text-[#a78bfa]'
                              : 'text-slate-300'
                          }`}
                        >
                          {u.email?.toLowerCase() === ROOT_OWNER_EMAIL
                            ? 'Platform Owner'
                            : getRoleLabel(u.role)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold">
                        {u.suspended ? (
                          <span className="text-red-400">Suspended</span>
                        ) : (
                          <span className="text-[#22d3ee]">Active</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setReplyTarget(u);
                              setReplyTitle('Private MTN Payment Instructions');
                              setReplyBody('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#F5B82E]/40 text-[#F5B82E] hover:bg-[#F5B82E]/10 text-xs font-semibold"
                          >
                            <Send className="w-3.5 h-3.5" /> Reply Privately
                          </button>
                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => setConfirmSuspendUser(u)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
                                u.suspended
                                  ? 'border-[#22d3ee]/40 text-[#22d3ee] hover:bg-[#22d3ee]/15'
                                  : 'border-red-500/40 text-red-300 hover:bg-red-500/10'
                              }`}
                            >
                              {u.suspended ? (
                                <>
                                  <UserCheck className="w-3.5 h-3.5" /> Reactivate
                                </>
                              ) : (
                                <>
                                  <UserX className="w-3.5 h-3.5" /> Suspend
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBSCRIPTION PAYMENTS TAB */}
      {tab === 'payments' && (
        <div className="space-y-3">
          {sectionErrors.payments ? (
            <RulesErrorBanner message={sectionErrors.payments} onRetry={() => void loadAll()} />
          ) : payments.length === 0 ? (
            <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-8 text-center text-sm text-slate-400">
              No MTN Mobile Money subscription payments have been submitted yet.
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b border-white/[0.14] text-xs text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Player</th>
                    <th className="px-4 py-3 font-medium">Plan &amp; Amount</th>
                    <th className="px-4 py-3 font-medium">MTN Sender / Tx ID</th>
                    <th className="px-4 py-3 font-medium">Submitted</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.12] tabular-nums">
                  {payments.map((p) => {
                    const isDup = duplicateTxIds.has(p.transactionId);
                    return (
                      <tr key={p.id} className="hover:bg-white/[0.09] backdrop-blur-[12px]">
                        <td className="px-4 py-3">
                          <Link
                            to={`/profile/${p.userId}`}
                            className="font-semibold text-white hover:text-[#22d3ee]"
                          >
                            {p.username}
                          </Link>
                          <div className="text-xs text-slate-400">{p.userEmail}</div>
                          {p.note && <div className="text-xs text-slate-300 mt-0.5">Note: {p.note}</div>}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-semibold text-white">{getPlanName(p.plan)}</div>
                          <div className="font-mono text-xs text-[#F5B82E]">
                            {formatUgx(p.amountUgx)} · {p.durationDays}d
                          </div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-mono text-xs text-[#22d3ee] flex items-center gap-1.5">
                            {p.transactionId}
                            {isDup && (
                              <span
                                title="Duplicate Transaction ID detected across records"
                                className="inline-flex items-center gap-1 text-[#EF4444] font-sans font-semibold"
                              >
                                <AlertTriangle className="w-3.5 h-3.5" /> Duplicate
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-xs text-slate-400">From {p.senderPhone}</div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-400 whitespace-nowrap">
                          {formatDateTime(p.createdAt)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <StatusBadge status={p.status} />
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {p.status === 'pending' ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() => void handlePaymentDecision(p, 'approved')}
                                className="px-3 py-1.5 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#050814] text-xs font-bold disabled:opacity-50"
                              >
                                {busyId === p.id ? 'Saving...' : 'Approve'}
                              </button>
                              <button
                                type="button"
                                disabled={busyId === p.id}
                                onClick={() => {
                                  setReviewingPayment(p);
                                  setRejectNote('');
                                }}
                                className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-300 hover:bg-red-500/10 text-xs font-semibold disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-500">{p.adminNote || 'Reviewed'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* PRIZE ESCROW TAB */}
      {tab === 'prizes' && (
        <div className="space-y-8">
          {sectionErrors.prizes ? (
            <RulesErrorBanner message={sectionErrors.prizes} onRetry={() => void loadAll()} />
          ) : (
            <>
              <div className="space-y-3">
                <h2 className="font-display text-2xl font-bold text-white">
                  Organizer Prize Escrow Deposits ({prizeDeposits.length})
                </h2>
                {prizeDeposits.length === 0 ? (
                  <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-6 text-sm text-slate-400">
                    No tournament prize pool deposits submitted yet.
                  </div>
                ) : (
                  <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-white/[0.14] text-xs text-slate-400">
                        <tr>
                          <th className="px-4 py-3 font-medium">Tournament &amp; Organizer</th>
                          <th className="px-4 py-3 font-medium">Amount / Split</th>
                          <th className="px-4 py-3 font-medium">Sender / Tx ID</th>
                          <th className="px-4 py-3 font-medium">Status</th>
                          <th className="px-4 py-3 text-right font-medium">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.12] tabular-nums">
                        {prizeDeposits.map((d) => {
                          const isDup = duplicateTxIds.has(d.transactionId);
                          return (
                            <tr key={d.id} className="hover:bg-white/[0.09] backdrop-blur-[12px]">
                              <td className="px-4 py-3">
                                <Link
                                  to={`/tournaments/${d.tournamentId}`}
                                  className="font-semibold text-white hover:text-[#22d3ee]"
                                >
                                  {d.tournamentName}
                                </Link>
                                <div className="text-xs text-slate-400">By {d.organizerName}</div>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <div className="font-mono font-bold text-[#F5B82E]">
                                  {formatUgxExact(d.amountUgx)}
                                </div>
                                <div className="text-xs text-slate-400">
                                  {d.prizeSplit === 'top_three' ? 'Top 3 (60/25/15)' : 'Winner Only'}
                                </div>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <div className="font-mono text-xs text-[#22d3ee] flex items-center gap-1.5">
                                  {d.transactionId}
                                  {isDup && (
                                    <span className="inline-flex items-center gap-1 text-[#EF4444] font-sans font-semibold">
                                      <AlertTriangle className="w-3.5 h-3.5" /> Duplicate
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-xs text-slate-400">From {d.senderPhone}</div>
                              </td>
                              <td className="px-4 py-3 whitespace-nowrap">
                                <StatusBadge status={d.status} />
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap">
                                {d.status === 'pending' ? (
                                  <div className="inline-flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={busyId === d.id}
                                      onClick={() => void handleDepositDecision(d, 'approved')}
                                      className="px-3 py-1.5 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#050814] text-xs font-bold disabled:opacity-50"
                                    >
                                      Verify &amp; Lock
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyId === d.id}
                                      onClick={() => {
                                        setReviewingDeposit(d);
                                        setRejectNote('');
                                      }}
                                      className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-300 hover:bg-red-500/10 text-xs font-semibold"
                                    >
                                      Reject
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-xs text-slate-500">{d.adminNote || 'Reviewed'}</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <h2 className="font-display text-2xl font-bold text-white">
                  Winner Payout Tickets ({prizePayouts.length})
                </h2>
                {prizePayouts.length === 0 ? (
                  <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-6 text-sm text-slate-400">
                    No winner payout tickets generated yet. They appear automatically when a funded tournament completes.
                  </div>
                ) : (
                  <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-white/[0.14] text-xs text-slate-400">
                        <tr>
                          <th className="px-4 py-3 font-medium">Tournament &amp; Winner</th>
                          <th className="px-4 py-3 font-medium">Prize</th>
                          <th className="px-4 py-3 font-medium">Winner MTN Details</th>
                          <th className="px-4 py-3 font-medium">Status</th>
                          <th className="px-4 py-3 text-right font-medium">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.12] tabular-nums">
                        {prizePayouts.map((po) => (
                          <tr key={po.id} className="hover:bg-white/[0.09] backdrop-blur-[12px]">
                            <td className="px-4 py-3">
                              <Link
                                to={`/tournaments/${po.tournamentId}`}
                                className="font-semibold text-white hover:text-[#22d3ee]"
                              >
                                {po.tournamentName}
                              </Link>
                              <div className="text-xs text-slate-300">
                                #{po.rank} · {po.winnerName}
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono font-bold text-[#F5B82E] whitespace-nowrap">
                              {formatUgxExact(po.amountUgx)}
                            </td>
                            <td className="px-4 py-3 text-xs whitespace-nowrap">
                              {po.payoutPhone ? (
                                <>
                                  <div className="font-mono text-white">{po.payoutPhone}</div>
                                  <div className="text-slate-400">{po.payoutName}</div>
                                </>
                              ) : (
                                <span className="text-slate-500">Winner has not claimed yet</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-xs whitespace-nowrap">
                              {po.status === 'paid' ? (
                                <span className="inline-flex items-center gap-1 text-[#22C55E] font-semibold">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Paid ({po.payoutTxId})
                                </span>
                              ) : po.status === 'ready_for_payout' ? (
                                <span className="inline-flex items-center gap-1 text-[#22d3ee] font-semibold">
                                  <Clock className="w-3.5 h-3.5" /> Ready to Send
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[#F5B82E] font-semibold">
                                  <Clock className="w-3.5 h-3.5" /> Awaiting Claim
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {po.status !== 'paid' && po.payoutPhone ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPayingTicket(po);
                                    setPayoutTxId('');
                                    setPayoutNote('');
                                  }}
                                  className="px-3 py-1.5 rounded-lg btn-glass-primary text-xs font-bold"
                                >
                                  Record Payout Receipt
                                </button>
                              ) : po.status === 'paid' ? (
                                <span className="text-xs text-slate-500">Completed</span>
                              ) : (
                                <span className="text-xs text-slate-500">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* CREATOR TIPS TAB */}
      {tab === 'tips' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-300">
              Total Verified Tips:{' '}
              <span className="font-mono font-bold text-[#22C55E] tabular-nums">
                {formatUgxExact(verifiedTipsTotal)}
              </span>
            </p>
          </div>

          {sectionErrors.tips ? (
            <RulesErrorBanner message={sectionErrors.tips} onRetry={() => void loadAll()} />
          ) : donations.length === 0 ? (
            <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-8 text-center text-sm text-slate-400">
              No creator tips submitted yet from the About page.
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b border-white/[0.14] text-xs text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Supporter</th>
                    <th className="px-4 py-3 font-medium">Amount</th>
                    <th className="px-4 py-3 font-medium">Sender / Tx ID</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.12] tabular-nums">
                  {donations.map((tip) => {
                    const isDup = duplicateTxIds.has(tip.transactionId);
                    return (
                      <tr key={tip.id} className="hover:bg-white/[0.09] backdrop-blur-[12px]">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-white">{tip.username}</div>
                          <div className="text-xs text-slate-400">{tip.userEmail}</div>
                          {tip.message && (
                            <div className="text-xs text-slate-300 mt-1">&ldquo;{tip.message}&rdquo;</div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-[#F5B82E] whitespace-nowrap">
                          {formatUgxExact(tip.amountUgx)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-mono text-xs text-[#22d3ee] flex items-center gap-1.5">
                            {tip.transactionId}
                            {isDup && (
                              <span className="inline-flex items-center gap-1 text-[#EF4444] font-sans font-semibold">
                                <AlertTriangle className="w-3.5 h-3.5" /> Duplicate
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-xs text-slate-400">From {tip.senderPhone}</div>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <StatusBadge status={tip.status} />
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          {tip.status === 'pending' ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={busyId === tip.id}
                                onClick={() => void handleDonationDecision(tip, 'approved')}
                                className="px-3 py-1.5 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#050814] text-xs font-bold"
                              >
                                Verify
                              </button>
                              <button
                                type="button"
                                disabled={busyId === tip.id}
                                onClick={() => {
                                  setReviewingDonation(tip);
                                  setRejectNote('');
                                }}
                                className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-300 hover:bg-red-500/10 text-xs font-semibold"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-500">{tip.adminNote || 'Reviewed'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TOURNAMENTS TAB */}
      {tab === 'tournaments' && actor && rbacSubject && (
        <SuperAdminTournamentsPanel
          tournaments={tournaments}
          users={users}
          onSuspend={async (t, suspend, reason) => {
            try {
              await setTournamentSuspended(t, suspend, reason, actor);
              addToast(`${t.name} ${suspend ? 'suspended' : 'reactivated'}.`, 'info');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Action failed.'), 'error');
            }
          }}
          onTransfer={async (t, newOwner, reason) => {
            try {
              const orgRec = organizers.find((o) => o.uid === newOwner.uid) || null;
              await transferTournamentOwnership(t, newOwner, actor, rbacSubject, orgRec, reason);
              addToast(`Transferred ownership of ${t.name} to ${newOwner.username}.`, 'success');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Transfer failed.'), 'error');
            }
          }}
          onAssignManager={async (t, manager) => {
            try {
              await assignTournamentManager(t, manager, actor);
              addToast(`${manager.username} assigned as co-manager.`, 'success');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Assignment failed.'), 'error');
            }
          }}
          onProtectedDelete={async (t, confirmName, reason) => {
            try {
              await protectedDeleteTournament(t, confirmName, reason, actor);
              addToast('Tournament deleted and recorded in audit log.', 'info');
              await loadAll();
            } catch (err) {
              addToast(formatFirebaseError(err, 'Protected delete blocked.'), 'error');
            }
          }}
        />
      )}

      {/* MATCH REVIEWS & OVERRIDES TAB */}
      {tab === 'disputes' && (
        <div className="space-y-3">
          {flaggedMatches.length === 0 ? (
            <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-8 text-center text-sm text-slate-400">
              No pending verifications or disputed matches right now.
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] divide-y divide-white/[0.12]">
              {flaggedMatches.map((m) => (
                <div
                  key={m.id}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center gap-3 text-xs text-slate-400 mb-1">
                      <StatusText status={m.status} />
                      <span aria-hidden="true">·</span>
                      <span>
                        {m.tournamentName} · {m.round}
                      </span>
                    </div>
                    <p className="font-semibold text-white text-sm">
                      {m.player1Name} ({m.player1Score ?? '–'}) vs {m.player2Name} (
                      {m.player2Score ?? '–'})
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setOverrideMatch(m);
                        setOverrideP1(m.player1Score ?? 0);
                        setOverrideP2(m.player2Score ?? 0);
                        setOverrideReason('');
                      }}
                      className="px-3.5 py-2 rounded-lg border border-[#f5b82e]/45 text-[#f5b82e] hover:bg-[#f5b82e]/10 font-bold text-xs whitespace-nowrap"
                    >
                      Super Admin Override
                    </button>
                    <Link
                      to={`/matches/${m.id}`}
                      className="px-4 py-2 rounded-lg btn-glass-primary font-bold text-xs text-center whitespace-nowrap"
                    >
                      Review &amp; Resolve
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PLATFORM SETTINGS & CREATOR PROFILE TAB */}
      {tab === 'settings' && (
        <div className="space-y-8">
          <SuperAdminSettingsForm
            settings={platformSettings}
            onChange={setPlatformSettings}
            onSave={handleSaveGlobalSettings}
            saving={savingPlatformSettings}
          />
          <form
            onSubmit={handleSaveSiteConfig}
            className="max-w-2xl rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-6 sm:p-8 space-y-5"
          >
          <div className="border-b border-white/[0.14] pb-4">
            <h2 className="font-display text-2xl font-bold text-white">About Page Creator Profile</h2>
            <p className="text-xs text-slate-400 mt-1">
              Set the creator name, title, bio, and location displayed publicly on the <Link to="/about" className="text-[#22d3ee] hover:underline">/about</Link> page. Do not put your private phone number here.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-300 mb-1">Creator Name *</label>
              <input
                required
                type="text"
                maxLength={80}
                value={siteConfig.creatorName}
                onChange={(e) => setSiteConfig({ ...siteConfig, creatorName: e.target.value })}
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Title / Role</label>
              <input
                type="text"
                maxLength={100}
                value={siteConfig.creatorTitle}
                onChange={(e) => setSiteConfig({ ...siteConfig, creatorTitle: e.target.value })}
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Location</label>
            <input
              type="text"
              maxLength={80}
              value={siteConfig.location}
              onChange={(e) => setSiteConfig({ ...siteConfig, location: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Bio / Story</label>
            <textarea
              rows={4}
              maxLength={800}
              value={siteConfig.creatorBio}
              onChange={(e) => setSiteConfig({ ...siteConfig, creatorBio: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={savingConfig}
            className="px-6 py-2.5 rounded-lg btn-glass-primary font-bold text-sm disabled:opacity-50"
          >
            {savingConfig ? 'Saving...' : 'Save Creator Profile'}
          </button>
        </form>
        </div>
      )}

      {/* FIREBASE RULES COPY TAB */}
      {tab === 'rules' && (
        <div className="max-w-4xl rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-6 sm:p-8 space-y-5">
          <div className="border-b border-white/[0.14] pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-bold text-white">Firestore Security Rules</h2>
              <p className="text-xs text-slate-400 mt-1">
                One-click copy or download the complete file. In Firebase Console → Firestore Database → Rules, press <strong className="text-slate-200">Ctrl+A</strong>, delete the old rules, paste, and click <strong className="text-slate-200">Publish</strong>.
              </p>
              {rulesMeta && (
                <p className="text-xs text-[#22C55E] font-mono mt-1.5">
                  {rulesMeta.lines} lines · {(rulesMeta.bytes / 1024).toFixed(1)} KB
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                disabled={!rulesText || rulesLoading}
                onClick={() => void handleCopyRules()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg btn-glass-primary font-bold text-sm disabled:opacity-50"
              >
                {rulesCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{rulesCopied ? 'Copied!' : 'Copy All Rules'}</span>
              </button>
              <button
                type="button"
                disabled={!rulesText || rulesLoading}
                onClick={handleDownloadRules}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-white/[0.14] bg-white/[0.08] backdrop-blur-[12px] hover:border-[#22d3ee]/60 text-white font-semibold text-sm disabled:opacity-50"
              >
                <Download className="w-4 h-4" />
                <span>Download File</span>
              </button>
            </div>
          </div>

          {rulesError && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200 flex items-center justify-between gap-3">
              <span>{rulesError}</span>
              <button
                type="button"
                onClick={() => void loadRules()}
                className="px-3 py-1 rounded bg-red-500/20 hover:bg-red-500/30 font-semibold whitespace-nowrap"
              >
                Retry
              </button>
            </div>
          )}

          {rulesLoading ? (
            <Spinner text="Loading Firestore rules..." />
          ) : (
            <textarea
              ref={rulesRef}
              readOnly
              value={rulesText}
              onFocus={(e) => e.currentTarget.select()}
              rows={18}
              spellCheck={false}
              className="w-full rounded-lg bg-[#050814] border border-white/[0.14] p-4 font-mono text-xs text-slate-200 leading-relaxed focus:border-[#22d3ee] focus:outline-none"
            />
          )}
        </div>
      )}

      {/* MODALS */}
      <Modal
        open={Boolean(replyTarget)}
        onClose={() => setReplyTarget(null)}
        title={`Private Reply to ${replyTarget?.username || ''}`}
      >
        <form onSubmit={handleSendPrivateReply} className="space-y-4">
          <p className="text-xs text-slate-400">
            Sent as a private notification visible only to <strong className="text-white">{replyTarget?.username}</strong>. Use this to share your MTN MoMo details securely without ever posting them publicly.
          </p>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Subject</label>
            <input
              required
              type="text"
              maxLength={120}
              value={replyTitle}
              onChange={(e) => setReplyTitle(e.target.value)}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Private Message</label>
            <textarea
              required
              rows={4}
              maxLength={500}
              value={replyBody}
              onChange={(e) => setReplyBody(e.target.value)}
              placeholder="Write your official MTN MoMo instructions for this player..."
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              className="px-4 py-2 rounded-lg border border-white/[0.14] text-sm text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={sendingReply}
              className="px-4 py-2 rounded-lg bg-[#F5B82E] hover:brightness-110 text-[#050814] text-sm font-bold disabled:opacity-50"
            >
              {sendingReply ? 'Sending...' : 'Send Privately'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(payingTicket)}
        onClose={() => setPayingTicket(null)}
        title="Record Prize Payout Receipt"
      >
        <form onSubmit={handleCompletePayout} className="space-y-4">
          <p className="text-sm text-slate-300">
            Confirm you have sent{' '}
            <strong className="font-mono text-[#F5B82E]">
              {payingTicket ? formatUgxExact(payingTicket.amountUgx) : ''}
            </strong>{' '}
            to <strong className="text-white">{payingTicket?.winnerName}</strong> (
            <span className="font-mono text-white">{payingTicket?.payoutPhone}</span>).
          </p>
          <div>
            <label className="block text-xs text-slate-300 mb-1">MTN Payout Transaction ID *</label>
            <input
              required
              type="text"
              maxLength={40}
              value={payoutTxId}
              onChange={(e) => setPayoutTxId(e.target.value.toUpperCase())}
              placeholder="Official receipt ID from MTN SMS"
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm font-mono uppercase text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Note (Optional)</label>
            <input
              type="text"
              maxLength={300}
              value={payoutNote}
              onChange={(e) => setPayoutNote(e.target.value)}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setPayingTicket(null)}
              className="px-4 py-2 rounded-lg border border-white/[0.14] text-sm text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId === payingTicket?.id}
              className="px-4 py-2 rounded-lg bg-[#22C55E] text-[#050814] text-sm font-bold disabled:opacity-50"
            >
              Mark as Paid
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(reviewingPayment || reviewingDeposit || reviewingDonation)}
        onClose={() => {
          setReviewingPayment(null);
          setReviewingDeposit(null);
          setReviewingDonation(null);
        }}
        title="Reject Submission"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-300">
            Provide a clear reason for rejecting Transaction ID{' '}
            <span className="font-mono text-[#22d3ee]">
              {reviewingPayment?.transactionId ||
                reviewingDeposit?.transactionId ||
                reviewingDonation?.transactionId}
            </span>
            .
          </p>
          <input
            type="text"
            maxLength={300}
            value={rejectNote}
            onChange={(e) => setRejectNote(e.target.value)}
            placeholder="e.g. Transaction ID not found in MTN MoMo statement"
            className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500"
          />
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => {
                setReviewingPayment(null);
                setReviewingDeposit(null);
                setReviewingDonation(null);
              }}
              className="px-4 py-2 rounded-lg border border-white/[0.14] text-sm text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (reviewingPayment)
                  void handlePaymentDecision(reviewingPayment, 'rejected', rejectNote);
                else if (reviewingDeposit)
                  void handleDepositDecision(reviewingDeposit, 'rejected', rejectNote);
                else if (reviewingDonation)
                  void handleDonationDecision(reviewingDonation, 'rejected', rejectNote);
              }}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-sm font-bold"
            >
              Confirm Rejection
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(overrideMatch)}
        onClose={() => setOverrideMatch(null)}
        title="Super Admin Match Result Override"
      >
        <form onSubmit={handleOverrideSubmit} className="space-y-4">
          <p className="text-xs text-slate-300">
            Override the final verified score for{' '}
            <strong className="text-white">
              {overrideMatch?.player1Name} vs {overrideMatch?.player2Name}
            </strong>
            . Both the match verification audit history and permanent platform audit log will record this decision.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">{overrideMatch?.player1Name} Goals</label>
              <input
                required
                type="number"
                min={0}
                max={99}
                value={overrideP1}
                onChange={(e) => setOverrideP1(Number(e.target.value))}
                className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">{overrideMatch?.player2Name} Goals</label>
              <input
                required
                type="number"
                min={0}
                max={99}
                value={overrideP2}
                onChange={(e) => setOverrideP2(Number(e.target.value))}
                className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3 py-2 text-sm text-white"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Mandatory Override Reason *</label>
            <textarea
              required
              rows={3}
              maxLength={500}
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="Explain why this result is being overridden..."
              className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOverrideMatch(null)}
              className="px-4 py-2 rounded-xl btn-glass-secondary text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId !== null}
              className="px-4 py-2 rounded-xl bg-[#f5b82e] text-[#050814] text-xs font-bold disabled:opacity-50"
            >
              Confirm Override
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(confirmSuspendUser)}
        onClose={() => setConfirmSuspendUser(null)}
        title={confirmSuspendUser?.suspended ? 'Reactivate Account' : 'Suspend Account (Platform-Wide)'}
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-300">
            Are you sure you want to {confirmSuspendUser?.suspended ? 'reactivate' : 'suspend'}{' '}
            <strong className="text-white">{confirmSuspendUser?.username}</strong> across the entire platform?
          </p>
          <input
            type="text"
            maxLength={300}
            value={suspendUserReason}
            onChange={(e) => setSuspendUserReason(e.target.value)}
            placeholder="Reason recorded in audit log..."
            className="w-full rounded-xl bg-white/[0.08] border border-white/[0.14] px-3.5 py-2 text-sm text-white"
          />
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setConfirmSuspendUser(null)}
              className="px-4 py-2 rounded-lg border border-white/[0.14] text-sm text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => confirmSuspendUser && void executeToggleSuspend(confirmSuspendUser)}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-sm font-bold"
            >
              Confirm
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        title="Remove Tournament"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-300">
            Are you sure you want to permanently remove{' '}
            <strong className="text-white">{confirmDelete?.name}</strong>?
            {confirmDelete && isPrizeLockedStatus(confirmDelete.prizeStatus) && (
              <span className="block text-red-400 mt-2">
                Warning: This tournament has an escrow-locked prize pool ({formatUgxExact(confirmDelete.prizePoolUgx || 0)}).
              </span>
            )}
          </p>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              className="px-4 py-2 rounded-lg border border-white/[0.14] text-sm text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void executeRemoveTournament()}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-sm font-bold"
            >
              Remove Permanently
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#22C55E]">
        <CheckCircle2 className="w-3.5 h-3.5" /> Approved
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EF4444]">
        <XCircle className="w-3.5 h-3.5" /> Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F5B82E]">
      <Clock className="w-3.5 h-3.5" /> Pending
    </span>
  );
}

function RulesErrorBanner({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rounded-xl border border-[#F5B82E]/40 bg-white/[0.06] backdrop-blur-[15px] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="space-y-1">
        <p className="text-sm font-semibold text-[#F5B82E]">Firestore Rules Update Needed</p>
        <p className="text-xs text-slate-300 leading-relaxed max-w-2xl">{message}</p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="px-4 py-2 rounded-lg border border-[#F5B82E]/50 text-[#F5B82E] hover:bg-[#F5B82E]/10 text-xs font-bold whitespace-nowrap shrink-0"
      >
        Retry
      </button>
    </div>
  );
}
