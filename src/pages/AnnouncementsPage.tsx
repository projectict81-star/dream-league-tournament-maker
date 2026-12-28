import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { collection, getDocs, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  Archive,
  Bell,
  BellOff,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Image as ImageIcon,
  Layers,
  Megaphone,
  Paperclip,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Trash2,
} from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { Announcement, AnnouncementCategory, Tournament } from '../types';
import {
  ANNOUNCEMENT_CATEGORIES,
  detectAttachmentType,
  formatScheduleLabel,
  getCategoryMeta,
  isAnnouncementExpired,
  isAnnouncementImportant,
  isAnnouncementNew,
  isAnnouncementScheduledFuture,
  isValidHttpsUrl,
} from '../utils/announcements';
import {
  createAnnouncement,
  deleteAnnouncement,
  getNotificationPrefs,
  markAnnouncementRead,
  saveNotificationPrefs,
  syncAnnouncementAudience,
  updateAnnouncement,
} from '../services/announcementService';
import { formatDateTime, getTimestampSeconds } from '../utils/constants';
import { EmptyState, Modal, Spinner } from '../components/UI';

type FeedStatusFilter = 'active' | 'unread' | 'important' | 'expired' | 'archived' | 'all';

const EMPTY_FORM = {
  tournamentId: '',
  title: '',
  message: '',
  category: 'General News' as AnnouncementCategory,
  attachmentUrl: '',
  attachmentName: '',
  visibility: 'tournament' as 'public' | 'tournament',
  isPinned: false,
  isPublished: true,
  scheduledAt: '',
  expiresAt: '',
};

export default function AnnouncementsPage() {
  const { currentUser, userProfile, isAdmin } = useAuth();
  const { addToast } = useToast();
  const [searchParams] = useSearchParams();

  const initialTournament = searchParams.get('tournament') || 'All';
  const initialManage = searchParams.get('manage') === '1';

  const [publicItems, setPublicItems] = useState<Announcement[]>([]);
  const [audienceItems, setAudienceItems] = useState<Announcement[]>([]);
  const [ownedItems, setOwnedItems] = useState<Announcement[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  const [rulesBlocked, setRulesBlocked] = useState(false);

  const [viewMode, setViewMode] = useState<'feed' | 'manage'>('feed');
  const [search, setSearch] = useState('');
  const [tournamentFilter, setTournamentFilter] = useState(initialTournament);
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<FeedStatusFilter>('active');
  const [groupByTournament, setGroupByTournament] = useState(false);

  const [selected, setSelected] = useState<Announcement | null>(null);
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Announcement | null>(null);

  const [prefsOpen, setPrefsOpen] = useState(false);
  const [emailAlerts, setEmailAlerts] = useState(true);
  const [pushAlerts, setPushAlerts] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);

  // Load tournaments (to know which ones the user manages)
  useEffect(() => {
    getDocs(query(collection(db, 'tournaments'), limit(100)))
      .then((snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tournament, 'id'>) }));
        setTournaments(list);
      })
      .catch(() => {
        // Non-fatal
      });
  }, []);

  const manageableTournaments = useMemo(() => {
    if (!currentUser) return [];
    if (isAdmin) return tournaments;
    return tournaments.filter((t) => t.creatorId === currentUser.uid);
  }, [currentUser, isAdmin, tournaments]);

  const canManage = isAdmin || manageableTournaments.length > 0;

  useEffect(() => {
    if (initialManage && canManage) {
      setViewMode('manage');
    }
  }, [initialManage, canManage]);

  // Default tournament selector inside Organizer Studio
  useEffect(() => {
    if (!form.tournamentId && canManage && !editing) {
      if (initialTournament !== 'All' && manageableTournaments.some((t) => t.id === initialTournament)) {
        setForm((f) => ({ ...f, tournamentId: initialTournament, visibility: 'tournament' }));
      } else if (manageableTournaments[0]) {
        setForm((f) => ({ ...f, tournamentId: manageableTournaments[0].id, visibility: 'tournament' }));
      } else if (isAdmin) {
        setForm((f) => ({ ...f, tournamentId: 'global', visibility: 'public' }));
      }
    }
  }, [canManage, editing, form.tournamentId, initialTournament, isAdmin, manageableTournaments]);

  // Load notification preferences
  useEffect(() => {
    if (!currentUser) return;
    getNotificationPrefs(currentUser.uid).then((prefs) => {
      setEmailAlerts(prefs.emailAlerts);
      setPushAlerts(prefs.pushAlerts);
    });
  }, [currentUser]);

  // Real-time Firestore listeners for announcements & read tracking
  useEffect(() => {
    setLoading(true);
    setRulesBlocked(false);

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'announcements'),
          where('visibility', '==', 'public'),
          where('isPublished', '==', true),
          where('isArchived', '==', false),
          limit(60)
        ),
        (snap) => {
          setPublicItems(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Announcement, 'id'>) })));
          setLoading(false);
        },
        (err) => {
          console.error('Public announcements error:', err);
          if (err.code === 'permission-denied') setRulesBlocked(true);
          setLoading(false);
        }
      )
    );

    if (currentUser) {
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'announcements'),
            where('audienceIds', 'array-contains', currentUser.uid),
            where('isPublished', '==', true),
            limit(80)
          ),
          (snap) => {
            setAudienceItems(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Announcement, 'id'>) }))
            );
          },
          (err) => {
            console.error('Audience announcements error:', err);
            if (err.code === 'permission-denied') setRulesBlocked(true);
          }
        )
      );

      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'announcementReads'),
            where('userId', '==', currentUser.uid),
            limit(200)
          ),
          (snap) => {
            const set = new Set<string>();
            snap.docs.forEach((d) => {
              const data = d.data() as { announcementId?: string };
              if (data.announcementId) set.add(data.announcementId);
            });
            setReadIds(set);
          },
          (err) => {
            console.warn('Read receipts listener warning:', err);
          }
        )
      );

      const managedQuery = isAdmin
        ? query(collection(db, 'announcements'), limit(120))
        : query(
            collection(db, 'announcements'),
            where('organizerId', '==', currentUser.uid),
            limit(80)
          );

      unsubs.push(
        onSnapshot(
          managedQuery,
          (snap) => {
            setOwnedItems(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Announcement, 'id'>) }))
            );
          },
          () => {
            // Non-organizers may not have any authored docs; silently ignore
          }
        )
      );
    } else {
      setAudienceItems([]);
      setOwnedItems([]);
      setReadIds(new Set());
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [currentUser, isAdmin]);

  // Combined deduplicated player feed
  const feedItems = useMemo(() => {
    const map = new Map<string, Announcement>();
    [...publicItems, ...audienceItems].forEach((a) => {
      if (!a.isPublished) return;
      if (isAnnouncementScheduledFuture(a)) return;
      map.set(a.id, a);
    });
    return Array.from(map.values()).sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt);
    });
  }, [publicItems, audienceItems]);

  const managedList = useMemo(() => {
    return [...ownedItems].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt);
    });
  }, [ownedItems]);

  const feedTournamentOptions = useMemo(() => {
    const map = new Map<string, string>();
    feedItems.forEach((a) => map.set(a.tournamentId, a.tournamentName));
    return Array.from(map.entries());
  }, [feedItems]);

  const unreadCount = useMemo(() => {
    if (!currentUser) return 0;
    return feedItems.filter(
      (a) => !a.isArchived && !isAnnouncementExpired(a) && !readIds.has(a.id)
    ).length;
  }, [currentUser, feedItems, readIds]);

  const filteredFeed = useMemo(() => {
    const q = search.trim().toLowerCase();
    return feedItems.filter((a) => {
      const expired = isAnnouncementExpired(a);
      if (statusFilter === 'active' && (a.isArchived || expired)) return false;
      if (statusFilter === 'unread' && (a.isArchived || expired || readIds.has(a.id))) return false;
      if (statusFilter === 'important' && (a.isArchived || !isAnnouncementImportant(a))) return false;
      if (statusFilter === 'expired' && !expired) return false;
      if (statusFilter === 'archived' && !a.isArchived) return false;
      if (tournamentFilter !== 'All' && a.tournamentId !== tournamentFilter) return false;
      if (categoryFilter !== 'All' && a.category !== categoryFilter) return false;
      if (q) {
        const hay = `${a.title} ${a.message} ${a.tournamentName} ${a.organizerName} ${a.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [feedItems, search, statusFilter, tournamentFilter, categoryFilter, readIds]);

  const groupedFeed = useMemo(() => {
    const map = new Map<string, { name: string; items: Announcement[] }>();
    filteredFeed.forEach((a) => {
      const entry = map.get(a.tournamentId) || { name: a.tournamentName, items: [] };
      entry.items.push(a);
      map.set(a.tournamentId, entry);
    });
    return Array.from(map.entries());
  }, [filteredFeed]);

  async function handleOpenAnnouncement(a: Announcement) {
    setSelected(a);
    if (currentUser && !readIds.has(a.id)) {
      setReadIds((prev) => new Set(prev).add(a.id));
      await markAnnouncementRead(a.id, currentUser.uid);
    }
  }

  function startEdit(a: Announcement) {
    setEditing(a);
    setForm({
      tournamentId: a.tournamentId,
      title: a.title,
      message: a.message,
      category: a.category,
      attachmentUrl: a.attachmentUrl || '',
      attachmentName: a.attachmentName || '',
      visibility: a.visibility,
      isPinned: a.isPinned,
      isPublished: a.isPublished,
      scheduledAt: a.scheduledAt || '',
      expiresAt: a.expiresAt || '',
    });
    setViewMode('manage');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function resetForm() {
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      tournamentId: manageableTournaments[0]?.id || (isAdmin ? 'global' : ''),
      visibility: manageableTournaments[0] ? 'tournament' : 'public',
    });
  }

  async function handleSubmitForm(e: React.FormEvent) {
    e.preventDefault();
    if (!currentUser || !canManage) return;
    if (form.attachmentUrl.trim() && !isValidHttpsUrl(form.attachmentUrl)) {
      return addToast('Attachment URL must start with https://', 'error');
    }

    const chosenTournament = tournaments.find((t) => t.id === form.tournamentId);
    const tournamentName =
      form.tournamentId === 'global'
        ? 'Platform Broadcast'
        : chosenTournament?.name || editing?.tournamentName || 'Tournament';

    setSaving(true);
    try {
      if (editing) {
        await updateAnnouncement(editing, {
          title: form.title,
          message: form.message,
          category: form.category,
          attachmentUrl: form.attachmentUrl,
          attachmentName: form.attachmentName,
          visibility: form.visibility,
          isPinned: form.isPinned,
          isPublished: form.isPublished,
          scheduledAt: form.scheduledAt,
          expiresAt: form.expiresAt,
        });
        addToast('Announcement updated.', 'success');
      } else {
        await createAnnouncement({
          tournamentId: form.tournamentId || 'global',
          tournamentName,
          organizerId: currentUser.uid,
          organizerName: userProfile?.username || currentUser.displayName || 'Organizer',
          title: form.title,
          message: form.message,
          category: form.category,
          attachmentUrl: form.attachmentUrl,
          attachmentName: form.attachmentName,
          visibility: form.tournamentId === 'global' ? 'public' : form.visibility,
          isPinned: form.isPinned,
          isPublished: form.isPublished,
          scheduledAt: form.scheduledAt,
          expiresAt: form.expiresAt,
        });
        addToast(
          form.isPublished
            ? form.scheduledAt && Date.parse(form.scheduledAt) > Date.now()
              ? 'Announcement scheduled.'
              : 'Announcement published to players.'
            : 'Announcement saved as draft.',
          'success'
        );
      }
      resetForm();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not save announcement.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickToggle(a: Announcement, patch: Partial<Announcement>, msg: string) {
    setBusyId(a.id);
    try {
      await updateAnnouncement(a, patch);
      addToast(msg, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSyncAudience(a: Announcement) {
    setBusyId(a.id);
    try {
      const count = await syncAnnouncementAudience(a);
      addToast(`Synced audience: ${count} tournament member(s) can now view.`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Sync failed.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      await deleteAnnouncement(deleteTarget.id);
      addToast('Announcement deleted.', 'info');
      setDeleteTarget(null);
      if (editing?.id === deleteTarget.id) resetForm();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not delete announcement.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSavePreferences(e: React.FormEvent) {
    e.preventDefault();
    if (!currentUser) return;
    setSavingPrefs(true);
    try {
      let finalPush = pushAlerts;
      if (pushAlerts && typeof window !== 'undefined' && 'Notification' in window) {
        if (Notification.permission === 'default') {
          const res = await Notification.requestPermission();
          if (res !== 'granted') {
            finalPush = false;
            setPushAlerts(false);
            addToast('Browser notification permission was denied.', 'info');
          }
        } else if (Notification.permission === 'denied') {
          finalPush = false;
          setPushAlerts(false);
          addToast('Enable notifications in your browser settings to use push alerts.', 'info');
        }
      }
      await saveNotificationPrefs(currentUser.uid, {
        emailAlerts,
        pushAlerts: finalPush,
      });
      addToast('Notification preferences saved.', 'success');
      setPrefsOpen(false);
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not save preferences.', 'error');
    } finally {
      setSavingPrefs(false);
    }
  }

  function renderAnnouncementCard(a: Announcement) {
    const meta = getCategoryMeta(a.category);
    const CatIcon = meta.icon;
    const unread = Boolean(currentUser && !readIds.has(a.id) && !a.isArchived && !isAnnouncementExpired(a));
    const expired = isAnnouncementExpired(a);
    const isNew = !expired && isAnnouncementNew(a);
    const important = isAnnouncementImportant(a);

    return (
      <button
        key={a.id}
        type="button"
        onClick={() => void handleOpenAnnouncement(a)}
        className={`w-full text-left glass-card rounded-2xl p-5 space-y-3 ${
          a.isPinned
            ? '!border-[#f5c542]/50 shadow-[0_0_24px_rgba(245,197,66,0.12)]'
            : unread
            ? '!border-[#22d3ee]/45'
            : ''
        } ${expired || a.isArchived ? 'opacity-75' : ''}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className={`inline-flex items-center gap-1.5 font-semibold ${meta.textColor}`}>
            <CatIcon className="w-3.5 h-3.5 shrink-0" />
            <span>{a.category}</span>
          </span>

          <div className="flex flex-wrap items-center gap-2 font-semibold">
            {a.isPinned && (
              <span className="inline-flex items-center gap-1 text-[#f5c542]">
                <Pin className="w-3 h-3" /> Pinned
              </span>
            )}
            {unread && <span className="text-[#22d3ee]">Unread</span>}
            {isNew && <span className="text-[#22c55e]">New</span>}
            {important && !a.isPinned && <span className="text-red-400">Important</span>}
            {expired && <span className="text-slate-400">Expired</span>}
            {a.isArchived && <span className="text-slate-400">Archived</span>}
          </div>
        </div>

        <div>
          <h3 className="font-display italic text-2xl font-extrabold uppercase text-white leading-tight">
            {a.title}
          </h3>
          <p className="text-sm text-slate-200/85 mt-1.5 line-clamp-2 leading-relaxed">
            {a.message}
          </p>
        </div>

        <div className="pt-3 border-t border-white/[0.12] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300/80">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-white/90 font-semibold">{a.tournamentName}</span>
            <span aria-hidden="true">·</span>
            <span>{a.organizerName}</span>
            {a.attachmentUrl && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-[#22d3ee]">
                  {a.attachmentType === 'image' ? (
                    <ImageIcon className="w-3.5 h-3.5" />
                  ) : (
                    <Paperclip className="w-3.5 h-3.5" />
                  )}
                  Attachment
                </span>
              </>
            )}
          </div>
          <span className="tabular-nums text-slate-400">
            {a.scheduledAt ? formatScheduleLabel(a.scheduledAt) : formatDateTime(a.createdAt)}
          </span>
        </div>
      </button>
    );
  }

  return (
    <div className="space-y-7">
      {/* Page Header */}
      <section className="glass-panel rounded-3xl p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#f5c542] flex items-center gap-1.5">
            <Megaphone className="w-3.5 h-3.5" /> Communication Centre
          </p>
          <h1 className="font-display italic text-4xl sm:text-5xl font-extrabold uppercase text-white leading-none">
            Tournament Announcements
          </h1>
          <p className="text-sm text-slate-300/85">
            Stay updated with the latest tournament news and information.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {currentUser && (
            <button
              type="button"
              onClick={() => setPrefsOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl btn-glass-secondary text-xs font-semibold whitespace-nowrap"
            >
              <Settings className="w-4 h-4 text-[#22d3ee]" /> Alert Settings
            </button>
          )}
          {canManage && (
            <div className="inline-flex p-1 rounded-xl bg-white/[0.06] border border-white/[0.14]">
              <button
                type="button"
                onClick={() => setViewMode('feed')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                  viewMode === 'feed'
                    ? 'bg-white/[0.14] text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Updates Feed {unreadCount > 0 ? `(${unreadCount})` : ''}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('manage')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                  viewMode === 'manage'
                    ? 'btn-glass-primary'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Organizer Studio
              </button>
            </div>
          )}
        </div>
      </section>

      {rulesBlocked && (
        <div className="glass-panel !border-[#f5c542]/45 rounded-2xl px-5 py-4 text-sm text-[#f5c542]">
          Announcements require publishing the latest Firestore security rules from Super Admin → Firebase Rules.
        </div>
      )}

      {/* PLAYER FEED */}
      {viewMode === 'feed' && (
        <div className="space-y-6">
          {/* Filter Controls */}
          <div className="glass-panel rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="lg:col-span-2 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search announcements..."
                className="w-full glass-input rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-400"
              />
            </div>

            <select
              aria-label="Filter by tournament"
              value={tournamentFilter}
              onChange={(e) => setTournamentFilter(e.target.value)}
              className="glass-input rounded-xl px-3.5 py-2.5 text-sm text-white"
            >
              <option value="All">All Tournaments</option>
              {feedTournamentOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="glass-input rounded-xl px-3.5 py-2.5 text-sm text-white"
            >
              <option value="All">All Categories</option>
              {ANNOUNCEMENT_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.value}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as FeedStatusFilter)}
              className="glass-input rounded-xl px-3.5 py-2.5 text-sm text-white"
            >
              <option value="active">Active Updates</option>
              <option value="unread">Unread Only ({unreadCount})</option>
              <option value="important">Pinned &amp; Important</option>
              <option value="expired">Expired</option>
              <option value="archived">History / Archived</option>
              <option value="all">Everything</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                Showing <strong className="text-white tabular-nums">{filteredFeed.length}</strong> announcement(s)
              </span>
              {currentUser && unreadCount > 0 && (
                <span className="text-[#22d3ee] font-semibold">
                  {unreadCount} unread update(s)
                </span>
              )}
            </div>

            {feedTournamentOptions.length > 1 && (
              <button
                type="button"
                onClick={() => setGroupByTournament((g) => !g)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg btn-glass-secondary text-xs font-semibold"
              >
                <Layers className="w-3.5 h-3.5 text-[#f5c542]" />
                {groupByTournament ? 'Flat List' : 'Group by Tournament'}
              </button>
            )}
          </div>

          {loading ? (
            <Spinner text="Loading announcements..." />
          ) : filteredFeed.length === 0 ? (
            <EmptyState
              icon={Megaphone}
              title="No Announcements Found"
              description={
                currentUser
                  ? 'No notices match your current filter. Switch to History or clear your search.'
                  : 'No public announcements are published right now. Sign in to view updates for your tournaments.'
              }
              action={
                !currentUser ? (
                  <Link to="/login" className="px-5 py-2.5 rounded-xl btn-glass-primary text-sm font-bold">
                    Sign In for Tournament Updates
                  </Link>
                ) : canManage ? (
                  <button
                    type="button"
                    onClick={() => setViewMode('manage')}
                    className="px-5 py-2.5 rounded-xl btn-glass-primary text-sm font-bold"
                  >
                    Post Announcement
                  </button>
                ) : undefined
              }
            />
          ) : groupByTournament ? (
            <div className="space-y-8">
              {groupedFeed.map(([tid, group]) => (
                <div key={tid} className="space-y-3">
                  <div className="flex items-center justify-between border-b border-white/[0.12] pb-2">
                    <h2 className="font-display italic text-2xl font-extrabold uppercase text-white">
                      {group.name}
                    </h2>
                    {tid !== 'global' && (
                      <Link
                        to={`/tournaments/${tid}`}
                        className="text-xs font-semibold text-[#f5c542] hover:underline"
                      >
                        Open Tournament →
                      </Link>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {group.items.map(renderAnnouncementCard)}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredFeed.map(renderAnnouncementCard)}
            </div>
          )}
        </div>
      )}

      {/* ORGANIZER & ADMIN STUDIO */}
      {viewMode === 'manage' && canManage && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Create / Edit Form */}
          <form
            onSubmit={handleSubmitForm}
            className="xl:col-span-5 glass-panel rounded-3xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-white/[0.12] pb-3">
              <h2 className="font-display italic text-2xl font-extrabold uppercase text-white flex items-center gap-2">
                {editing ? <Edit3 className="w-5 h-5 text-[#f5c542]" /> : <Plus className="w-5 h-5 text-[#f5c542]" />}
                <span>{editing ? 'Edit Announcement' : 'New Announcement'}</span>
              </h2>
              {editing && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-semibold text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs text-slate-300 mb-1">Tournament *</label>
              <select
                required
                disabled={Boolean(editing)}
                value={form.tournamentId}
                onChange={(e) => {
                  const val = e.target.value;
                  setForm({
                    ...form,
                    tournamentId: val,
                    visibility: val === 'global' ? 'public' : form.visibility,
                  });
                }}
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-white disabled:opacity-60"
              >
                {isAdmin && <option value="global">Platform Broadcast (All Users)</option>}
                {manageableTournaments.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-slate-300 mb-1">Title *</label>
              <input
                required
                type="text"
                maxLength={140}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Quarter-Final Match Schedule Released"
                className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-slate-400"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Category *</label>
                <select
                  value={form.category}
                  onChange={(e) =>
                    setForm({ ...form, category: e.target.value as AnnouncementCategory })
                  }
                  className="w-full glass-input rounded-xl px-3 py-2.5 text-sm text-white"
                >
                  {ANNOUNCEMENT_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.value}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Audience</label>
                <select
                  disabled={form.tournamentId === 'global'}
                  value={form.tournamentId === 'global' ? 'public' : form.visibility}
                  onChange={(e) =>
                    setForm({ ...form, visibility: e.target.value as 'public' | 'tournament' })
                  }
                  className="w-full glass-input rounded-xl px-3 py-2.5 text-sm text-white disabled:opacity-60"
                >
                  <option value="tournament">Joined Players Only</option>
                  <option value="public">Public (Everyone)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-300 mb-1">Message *</label>
              <textarea
                required
                rows={5}
                maxLength={4000}
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
                placeholder="Share kickoff windows, room code instructions, rule reminders, or important notices..."
                className="w-full glass-input rounded-xl p-3.5 text-sm text-white placeholder-slate-400 leading-relaxed"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Attachment HTTPS URL</label>
                <input
                  type="url"
                  maxLength={500}
                  value={form.attachmentUrl}
                  onChange={(e) => setForm({ ...form, attachmentUrl: e.target.value })}
                  placeholder="https://... (image or PDF link)"
                  className="w-full glass-input rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-400"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Attachment Label</label>
                <input
                  type="text"
                  maxLength={120}
                  value={form.attachmentName}
                  onChange={(e) => setForm({ ...form, attachmentName: e.target.value })}
                  placeholder="Matchday Bracket PDF"
                  className="w-full glass-input rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-400"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Schedule For (Optional)</label>
                <input
                  type="datetime-local"
                  value={form.scheduledAt}
                  onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })}
                  className="w-full glass-input rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Expires At (Optional)</label>
                <input
                  type="datetime-local"
                  value={form.expiresAt}
                  onChange={(e) => setForm({ ...form, expiresAt: e.target.value })}
                  className="w-full glass-input rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-5 pt-1 text-xs text-slate-200">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isPinned}
                  onChange={(e) => setForm({ ...form, isPinned: e.target.checked })}
                  className="accent-[#f5c542]"
                />
                Pin to top
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.isPublished}
                  onChange={(e) => setForm({ ...form, isPublished: e.target.checked })}
                  className="accent-[#22c55e]"
                />
                Publish immediately
              </label>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl btn-glass-secondary text-sm font-semibold"
              >
                <Eye className="w-4 h-4" /> Preview
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl btn-glass-primary text-sm font-bold disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                {saving ? 'Saving...' : editing ? 'Save Changes' : form.isPublished ? 'Publish' : 'Save Draft'}
              </button>
            </div>
          </form>

          {/* Published & Draft Announcements Management List */}
          <div className="xl:col-span-7 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display italic text-2xl font-extrabold uppercase text-white">
                Manage Announcements ({managedList.length})
              </h2>
            </div>

            {managedList.length === 0 ? (
              <EmptyState
                icon={Megaphone}
                title="No Announcements Yet"
                description="Use the form on the left to publish schedules, rule reminders, or emergency notices."
              />
            ) : (
              <div className="space-y-3">
                {managedList.map((a) => {
                  const meta = getCategoryMeta(a.category);
                  const CatIcon = meta.icon;
                  const scheduled = isAnnouncementScheduledFuture(a);
                  const expired = isAnnouncementExpired(a);

                  return (
                    <div key={a.id} className="glass-panel rounded-2xl p-5 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className={`inline-flex items-center gap-1 font-semibold ${meta.textColor}`}>
                              <CatIcon className="w-3.5 h-3.5" /> {a.category}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-300">{a.tournamentName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="capitalize text-slate-400">{a.visibility}</span>
                          </div>
                          <h3 className="font-display italic text-xl font-bold uppercase text-white truncate">
                            {a.title}
                          </h3>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold shrink-0">
                          {a.isPinned && <span className="text-[#f5c542]">Pinned</span>}
                          {!a.isPublished ? (
                            <span className="text-slate-400">Draft</span>
                          ) : scheduled ? (
                            <span className="text-sky-300 inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" /> Scheduled
                            </span>
                          ) : a.isArchived ? (
                            <span className="text-slate-400">Archived</span>
                          ) : expired ? (
                            <span className="text-amber-300">Expired</span>
                          ) : (
                            <span className="text-[#22c55e] inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> Live
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="text-xs text-slate-300/85 line-clamp-2">{a.message}</p>

                      <div className="pt-3 border-t border-white/[0.12] flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === a.id}
                            onClick={() => startEdit(a)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg btn-glass-secondary text-xs font-semibold"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Edit
                          </button>
                          <button
                            type="button"
                            disabled={busyId === a.id}
                            onClick={() =>
                              void handleQuickToggle(
                                a,
                                { isPinned: !a.isPinned },
                                a.isPinned ? 'Unpinned.' : 'Pinned to top.'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg btn-glass-secondary text-xs font-semibold text-[#f5c542]"
                          >
                            {a.isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                            {a.isPinned ? 'Unpin' : 'Pin'}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === a.id}
                            onClick={() =>
                              void handleQuickToggle(
                                a,
                                { isPublished: !a.isPublished },
                                a.isPublished ? 'Moved to draft.' : 'Announcement published.'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg btn-glass-secondary text-xs font-semibold text-[#22d3ee]"
                          >
                            {a.isPublished ? 'Unpublish' : 'Publish'}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === a.id}
                            onClick={() =>
                              void handleQuickToggle(
                                a,
                                { isArchived: !a.isArchived },
                                a.isArchived ? 'Restored from archive.' : 'Archived.'
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg btn-glass-secondary text-xs font-semibold"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            {a.isArchived ? 'Restore' : 'Archive'}
                          </button>
                          {a.visibility === 'tournament' && a.tournamentId !== 'global' && (
                            <button
                              type="button"
                              disabled={busyId === a.id}
                              onClick={() => void handleSyncAudience(a)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg btn-glass-secondary text-xs font-semibold text-sky-300"
                            >
                              <RefreshCw className="w-3.5 h-3.5" /> Sync Players
                            </button>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={busyId === a.id}
                          onClick={() => setDeleteTarget(a)}
                          aria-label="Delete announcement"
                          className="p-2 rounded-lg text-red-400 hover:bg-red-500/15 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* READER MODAL */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.category || 'Announcement'}
      >
        {selected && (() => {
          const meta = getCategoryMeta(selected.category);
          const CatIcon = meta.icon;
          return (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                <span className={`inline-flex items-center gap-1 font-semibold ${meta.textColor}`}>
                  <CatIcon className="w-3.5 h-3.5" /> {selected.category}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-white font-semibold">{selected.tournamentName}</span>
                {selected.isPinned && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#f5c542] font-semibold">Pinned</span>
                  </>
                )}
              </div>

              <h2 className="font-display italic text-3xl font-extrabold uppercase text-white leading-tight">
                {selected.title}
              </h2>

              <div className="text-xs text-slate-400 flex flex-wrap gap-3">
                <span>By {selected.organizerName}</span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Calendar className="w-3 h-3" />
                  {selected.scheduledAt
                    ? formatScheduleLabel(selected.scheduledAt)
                    : formatDateTime(selected.createdAt)}
                </span>
                {selected.expiresAt && (
                  <span>Expires: {formatScheduleLabel(selected.expiresAt)}</span>
                )}
              </div>

              <div className="rounded-xl bg-white/[0.05] border border-white/[0.12] p-4 text-sm text-slate-100 whitespace-pre-line leading-relaxed">
                {selected.message}
              </div>

              {selected.attachmentUrl && isValidHttpsUrl(selected.attachmentUrl) && (
                <div className="space-y-2">
                  {selected.attachmentType === 'image' ? (
                    <img
                      src={selected.attachmentUrl}
                      alt={selected.attachmentName || selected.title}
                      referrerPolicy="no-referrer"
                      className="w-full max-h-72 object-contain rounded-xl border border-white/[0.14] bg-black/30"
                    />
                  ) : null}
                  <a
                    href={selected.attachmentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl btn-glass-secondary text-xs font-semibold text-[#22d3ee]"
                  >
                    <FileText className="w-4 h-4" />
                    <span>{selected.attachmentName || 'Open Attachment'}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}

              {selected.tournamentId !== 'global' && (
                <div className="pt-2 flex justify-end">
                  <Link
                    to={`/tournaments/${selected.tournamentId}`}
                    onClick={() => setSelected(null)}
                    className="px-4 py-2 rounded-xl btn-glass-primary text-xs font-bold"
                  >
                    Go to Tournament
                  </Link>
                </div>
              )}
            </div>
          );
        })()}
      </Modal>

      {/* LIVE PREVIEW MODAL */}
      <Modal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title="Announcement Preview"
      >
        {(() => {
          const meta = getCategoryMeta(form.category);
          const CatIcon = meta.icon;
          const attachType = detectAttachmentType(form.attachmentUrl);
          return (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs">
                <span className={`inline-flex items-center gap-1.5 font-semibold ${meta.textColor}`}>
                  <CatIcon className="w-4 h-4" /> {form.category}
                </span>
                {form.isPinned && <span className="text-[#f5c542] font-semibold">Pinned</span>}
              </div>
              <h3 className="font-display italic text-3xl font-extrabold uppercase text-white leading-tight">
                {form.title || 'Your Announcement Title'}
              </h3>
              <div className="rounded-xl bg-white/[0.05] border border-white/[0.12] p-4 text-sm text-slate-200 whitespace-pre-line leading-relaxed">
                {form.message || 'Your detailed announcement message will appear here.'}
              </div>
              {form.attachmentUrl && isValidHttpsUrl(form.attachmentUrl) && (
                <p className="text-xs text-[#22d3ee] inline-flex items-center gap-1.5">
                  {attachType === 'image' ? <ImageIcon className="w-3.5 h-3.5" /> : <Paperclip className="w-3.5 h-3.5" />}
                  {form.attachmentName || form.attachmentUrl}
                </p>
              )}
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="w-full py-2.5 rounded-xl btn-glass-primary text-sm font-bold"
              >
                Close Preview
              </button>
            </div>
          );
        })()}
      </Modal>

      {/* DELETE CONFIRMATION MODAL */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Announcement"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-200">
            Are you sure you want to permanently delete{' '}
            <strong className="text-white">{deleteTarget?.title}</strong>?
          </p>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="px-4 py-2 rounded-xl btn-glass-secondary text-sm font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={Boolean(busyId)}
              onClick={() => void handleConfirmDelete()}
              className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold"
            >
              Delete
            </button>
          </div>
        </div>
      </Modal>

      {/* NOTIFICATION PREFERENCES MODAL */}
      <Modal
        open={prefsOpen}
        onClose={() => setPrefsOpen(false)}
        title="Notification Preferences"
      >
        <form onSubmit={handleSavePreferences} className="space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed">
            Choose how you want to be notified when organizers publish new tournament updates.
          </p>

          <label className="flex items-start gap-3 p-4 rounded-xl bg-white/[0.06] border border-white/[0.12] cursor-pointer">
            <input
              type="checkbox"
              checked={emailAlerts}
              onChange={(e) => setEmailAlerts(e.target.checked)}
              className="mt-0.5 accent-[#f5c542]"
            />
            <div>
              <p className="text-sm font-semibold text-white">Email Digest Preference</p>
              <p className="text-xs text-slate-400 mt-0.5">
                Record your preference for important tournament updates and emergency notices.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 p-4 rounded-xl bg-white/[0.06] border border-white/[0.12] cursor-pointer">
            <input
              type="checkbox"
              checked={pushAlerts}
              onChange={(e) => setPushAlerts(e.target.checked)}
              className="mt-0.5 accent-[#22d3ee]"
            />
            <div>
              <p className="text-sm font-semibold text-white flex items-center gap-1.5">
                {pushAlerts ? <Bell className="w-3.5 h-3.5 text-[#22d3ee]" /> : <BellOff className="w-3.5 h-3.5 text-slate-400" />}
                Browser Push Alerts
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Request browser permission so critical alerts pop up immediately when available.
              </p>
            </div>
          </label>

          <button
            type="submit"
            disabled={savingPrefs}
            className="w-full py-2.5 rounded-xl btn-glass-primary text-sm font-bold disabled:opacity-50"
          >
            {savingPrefs ? 'Saving...' : 'Save Preferences'}
          </button>
        </form>
      </Modal>
    </div>
  );
}
