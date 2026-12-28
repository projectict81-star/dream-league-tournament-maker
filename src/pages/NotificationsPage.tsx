import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { ArrowRight, Bell, BellOff, BellRing, CheckCheck, Loader2, Megaphone } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import type { NotificationItem, NotificationPrefs } from '../types';
import { markAllNotificationsRead, markNotificationRead } from '../services/dbService';
import { getNotificationPrefs, saveNotificationPrefs } from '../services/announcementService';
import { formatDateTime, getTimestampSeconds } from '../utils/constants';
import { EmptyState, Spinner } from '../components/UI';

function isBrowserAlertSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export default function NotificationsPage() {
  const { currentUser } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [prefs, setPrefs] = useState<NotificationPrefs>({ emailAlerts: true, pushAlerts: false });
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    isBrowserAlertSupported() ? Notification.permission : 'unsupported'
  );
  const [savingPref, setSavingPref] = useState(false);
  const [alertFeedback, setAlertFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    void getNotificationPrefs(currentUser.uid).then((saved) => {
      if (active) setPrefs(saved);
    });
    return () => {
      active = false;
    };
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) return;
    const unsub = onSnapshot(
      query(
        collection(db, 'notifications'),
        where('userId', '==', currentUser.uid),
        limit(100)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationItem, 'id'>) }))
          .sort((a, b) => getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt));
        setItems(list);
        setLoading(false);
      },
      (error) => {
        console.error('Notifications listener error:', error);
        setLoading(false);
      }
    );
    return unsub;
  }, [currentUser]);

  const handleToggleBrowserAlerts = async () => {
    if (!currentUser || savingPref) return;
    setSavingPref(true);
    setAlertFeedback(null);
    try {
      const nextEnabled = !prefs.pushAlerts;
      if (nextEnabled) {
        if (!isBrowserAlertSupported()) {
          setAlertFeedback({
            ok: false,
            message: 'This browser does not support pop-up alerts. In-app alerts still work.',
          });
          return;
        }
        const result = await Notification.requestPermission();
        setPermission(result);
        if (result !== 'granted') {
          setAlertFeedback({
            ok: false,
            message:
              result === 'denied'
                ? 'Browser alerts are blocked. Allow them in your browser site settings to turn this on.'
                : 'Permission was dismissed. In-app Firebase alerts remain active.',
          });
          return;
        }
      }

      const nextPrefs = { emailAlerts: prefs.emailAlerts, pushAlerts: nextEnabled };
      await saveNotificationPrefs(currentUser.uid, nextPrefs);
      setPrefs(nextPrefs);
      setAlertFeedback({
        ok: true,
        message: nextEnabled
          ? 'Browser alerts enabled and saved to your Firebase profile.'
          : 'Browser alerts turned off. You will still see all updates here in real time.',
      });
    } catch {
      setAlertFeedback({
        ok: false,
        message: 'Could not save your alert preference. Please try again.',
      });
    } finally {
      setSavingPref(false);
    }
  };

  if (loading) return <Spinner text="Loading notifications..." />;

  const browserSupported = isBrowserAlertSupported();
  const alertsActive = prefs.pushAlerts && permission === 'granted';
  const statusLabel = !browserSupported
    ? 'In-App Only'
    : alertsActive
      ? 'Active'
      : permission === 'denied'
        ? 'Blocked in Browser'
        : 'Off';

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-end justify-between gap-4 border-b border-white/[0.14] pb-5">
        <div>
          <h1 className="font-display text-4xl font-bold text-white">Notifications</h1>
          <p className="text-sm text-slate-400 mt-1">
            Tournament registrations, fixture releases, and match result updates.
          </p>
        </div>

        {items.some((n) => !n.read) && currentUser && (
          <button
            type="button"
            onClick={() => void markAllNotificationsRead(currentUser.uid)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] text-xs font-semibold text-[#22d3ee] hover:border-[#22d3ee]/60 whitespace-nowrap"
          >
            <CheckCheck className="w-4 h-4" /> Mark All Read
          </button>
        )}
      </div>

      <div className="glass-card rounded-xl px-5 py-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500/20 to-[#22d3ee]/20 border border-white/[0.15] flex items-center justify-center shrink-0">
              {alertsActive ? (
                <BellRing className="w-5 h-5 text-[#22d3ee]" />
              ) : (
                <BellOff className="w-5 h-5 text-slate-300" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                <p className="text-sm font-semibold text-white">
                  Real-Time Firebase Alerts
                </p>
                <span
                  className={`text-xs font-medium ${
                    alertsActive
                      ? 'text-emerald-300'
                      : permission === 'denied'
                        ? 'text-amber-300'
                        : 'text-slate-400'
                  }`}
                >
                  {statusLabel}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                {alertsActive
                  ? 'Instant in-app and browser pop-up alerts are enabled for fixtures, results, and announcements.'
                  : 'All notifications sync live through Firebase. Turn on browser alerts for pop-up notices while the app is open.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={savingPref || !browserSupported}
            onClick={() => void handleToggleBrowserAlerts()}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 border ${
              alertsActive
                ? 'border-white/[0.18] bg-white/[0.06] text-slate-200 hover:border-rose-400/50 hover:text-rose-200'
                : browserSupported
                  ? 'border-[#22d3ee]/60 bg-[#22d3ee]/15 text-[#22d3ee] hover:bg-[#22d3ee]/25'
                  : 'border-white/[0.1] bg-white/[0.03] text-slate-500 cursor-not-allowed'
            }`}
          >
            {savingPref && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {alertsActive ? 'Disable Alerts' : 'Enable Alerts'}
          </button>
        </div>

        {alertFeedback && (
          <p
            className={`text-xs border-t border-white/[0.08] pt-2.5 ${
              alertFeedback.ok ? 'text-emerald-300' : 'text-amber-300'
            }`}
          >
            {alertFeedback.message}
          </p>
        )}
      </div>

      <Link
        to="/announcements"
        className="glass-card rounded-xl px-5 py-4 flex items-center justify-between gap-4 group hover:border-[#22d3ee]/50 transition-all"
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#22d3ee]/20 to-[#a78bfa]/20 border border-white/[0.15] flex items-center justify-center shrink-0">
            <Megaphone className="w-5 h-5 text-[#22d3ee]" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white group-hover:text-[#22d3ee] transition-colors">
              Tournament Announcements &amp; Alert Settings
            </p>
            <p className="text-xs text-slate-400 truncate">
              Read pinned organizer notices, filter updates by cup, and manage notification preferences.
            </p>
          </div>
        </div>
        <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-[#22d3ee] group-hover:translate-x-0.5 transition-all shrink-0" />
      </Link>

      {items.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="No Notifications"
          description="You are completely caught up on all tournament and match alerts."
        />
      ) : (
        <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] divide-y divide-white/[0.12] overflow-hidden">
          {items.map((n) => (
            <Link
              key={n.id}
              to={n.link || '/dashboard'}
              onClick={() => !n.read && void markNotificationRead(n.id)}
              className={`block px-5 py-4 transition-colors hover:bg-white/[0.08] backdrop-blur-[12px] ${
                n.read ? 'opacity-75' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    {!n.read ? 'Unread · ' : ''}
                    {n.title}
                  </h3>
                  <p className="text-sm text-slate-300 mt-1 leading-relaxed">{n.message}</p>
                </div>
                <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                  {formatDateTime(n.createdAt)}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
