import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { Edit3, Phone, ShieldCheck } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { Match, TournamentParticipant, UserProfile } from '../types';
import { COUNTRIES } from '../utils/constants';
import { formatPhoneDisplay } from '../utils/phone';
import {
  getOrganizerAccessExpiry,
  getSubscriptionStateLabel,
  getTrialCountdown,
} from '../utils/subscription';
import { getUserProfile, updateUserProfile } from '../services/dbService';
import { Avatar, EmptyState, MatchCard, Modal, Spinner } from '../components/UI';
import PhoneAuthPanel from '../components/PhoneAuthPanel';

export default function ProfilePage() {
  const { uid } = useParams<{ uid: string }>();
  const { currentUser, isAdmin, organizerTrial, serverTrialStatus, hasActiveOrganizerAccess } =
    useAuth();
  const { addToast } = useToast();

  const targetUid = uid || currentUser?.uid;
  const isOwnProfile = Boolean(currentUser && targetUid === currentUser.uid);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [tournaments, setTournaments] = useState<TournamentParticipant[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);

  const [editOpen, setEditOpen] = useState(false);
  const [linkPhoneOpen, setLinkPhoneOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    username: '',
    fullName: '',
    country: 'Uganda',
    phoneConsentForOrganizers: false,
  });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!targetUid) return;
    setLoading(true);
    try {
      const [pData, partSnap, m1Snap, m2Snap] = await Promise.all([
        getUserProfile(targetUid, currentUser?.uid, isAdmin),
        getDocs(
          query(
            collection(db, 'tournamentParticipants'),
            where('userId', '==', targetUid),
            limit(50)
          )
        ),
        getDocs(query(collection(db, 'matches'), where('player1Id', '==', targetUid), limit(50))),
        getDocs(query(collection(db, 'matches'), where('player2Id', '==', targetUid), limit(50))),
      ]);
      setProfile(pData);
      if (pData) {
        setEditForm({
          username: pData.username || '',
          fullName: pData.fullName || '',
          country: pData.country || 'Uganda',
          phoneConsentForOrganizers: Boolean(pData.phoneConsentForOrganizers),
        });
      }
      setTournaments(
        partSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TournamentParticipant, 'id'>) }))
      );

      const mMap = new Map<string, Match>();
      [...m1Snap.docs, ...m2Snap.docs].forEach((d) =>
        mMap.set(d.id, { id: d.id, ...(d.data() as Omit<Match, 'id'>) })
      );
      setMatches(
        Array.from(mMap.values())
          .filter((m) => m.status === 'Completed' && !m.isBye)
          .slice(0, 6)
      );
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Could not load profile.', 'error');
    } finally {
      setLoading(false);
    }
  }, [targetUid, currentUser?.uid, isAdmin, addToast]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <Spinner text="Loading profile..." />;
  if (!profile) {
    return (
      <EmptyState title="Player Not Found" description="This player profile does not exist." />
    );
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!currentUser) return;
    setSaving(true);
    try {
      await updateUserProfile(currentUser.uid, editForm);
      addToast('Profile updated.', 'success');
      setEditOpen(false);
      await load();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Failed to update profile.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 pb-8 border-b border-white/[0.14]">
        <div className="flex items-center gap-5">
          <Avatar src={profile.photoURL} name={profile.username} size="lg" />
          <div>
            <h1 className="font-display text-4xl font-bold text-white leading-none">
              {profile.username}
            </h1>
            <p className="text-sm text-slate-400 mt-1.5 flex flex-wrap items-center gap-2">
              <span>{profile.fullName}</span>
              <span aria-hidden="true">·</span>
              <span>{profile.country}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize text-slate-300">{profile.role}</span>
            </p>
            <p className="text-xs font-mono text-slate-400 mt-1">{profile.playerId}</p>
          </div>
        </div>

        {isOwnProfile && (
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] text-sm font-semibold text-white hover:border-[#22d3ee]/60 transition-colors self-start sm:self-center"
          >
            <Edit3 className="w-4 h-4 text-[#22d3ee]" /> Edit Profile
          </button>
        )}
      </div>

      {isOwnProfile && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-sm">
              <span className="text-slate-400">Organizer Hosting Plan: </span>
              <span
                className={`font-semibold ${
                  hasActiveOrganizerAccess ? 'text-[#22C55E]' : 'text-[#F5B82E]'
                }`}
              >
                {getSubscriptionStateLabel(profile, organizerTrial, serverTrialStatus)}
              </span>
              {profile.email?.toLowerCase() !== 'projectict81@gmail.com' &&
                hasActiveOrganizerAccess && (() => {
                  const exp = getOrganizerAccessExpiry(profile, organizerTrial, serverTrialStatus);
                  return exp ? (
                    <span className="text-xs text-slate-400 ml-2 font-mono tabular-nums">
                      ({getTrialCountdown(exp).label})
                    </span>
                  ) : null;
                })()}
              <p className="text-[11px] text-slate-400 mt-1">
                Joining tournaments as a player is always free.
              </p>
            </div>
            <Link
              to="/subscription"
              className="text-xs font-bold text-[#22d3ee] hover:underline whitespace-nowrap"
            >
              Manage Plans →
            </Link>
          </div>

          <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-sm space-y-1">
              <p className="flex items-center gap-2 text-white font-semibold">
                <Phone className="w-4 h-4 text-[#22d3ee]" />
                {profile.phoneNumber ? (
                  <span className="font-mono">{formatPhoneDisplay(profile.phoneNumber)}</span>
                ) : (
                  <span className="text-slate-300">No phone number linked</span>
                )}
              </p>
              <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#22C55E] shrink-0" />
                {profile.phoneNumber
                  ? profile.phoneConsentForOrganizers
                    ? 'Default consent ON: organizers can see your number when you join'
                    : 'Private: only shared if you opt in on a join request'
                  : 'Link a Ugandan (+256) number to sign in by SMS OTP too.'}
              </p>
            </div>
            {!profile.phoneNumber && (
              <button
                type="button"
                onClick={() => setLinkPhoneOpen(true)}
                className="px-3.5 py-2 rounded-lg btn-glass-primary text-xs font-bold whitespace-nowrap shrink-0"
              >
                Link Phone (+256)
              </button>
            )}
          </div>
        </div>
      )}

      {/* Stats Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-[#2c3a6e] rounded-xl overflow-hidden border border-white/[0.14]">
        {[
          { label: 'Tournaments', value: profile.tournamentsPlayed || 0 },
          { label: 'Titles Won', value: profile.tournamentsWon || 0 },
          { label: 'Matches', value: profile.matchesPlayed || 0 },
          { label: 'Wins', value: profile.wins || 0 },
          { label: 'Losses', value: profile.losses || 0 },
          { label: 'Total Points', value: profile.totalPoints || 0, highlight: true },
        ].map((s) => (
          <div key={s.label} className="bg-white/[0.06] backdrop-blur-[15px] px-4 py-5 text-center">
            <p
              className={`font-display text-3xl font-bold tabular-nums ${
                s.highlight ? 'text-[#22d3ee]' : 'text-white'
              }`}
            >
              {s.value}
            </p>
            <p className="text-xs text-slate-400 mt-1">{s.label}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="space-y-4">
          <h2 className="font-display text-2xl font-bold text-white">Tournament History</h2>
          {tournaments.length === 0 ? (
            <p className="text-sm text-slate-400">No tournament participation recorded yet.</p>
          ) : (
            <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] divide-y divide-white/[0.12]">
              {tournaments.map((t) => (
                <Link
                  key={t.id}
                  to={`/tournaments/${t.tournamentId}`}
                  className="flex items-center justify-between px-5 py-3.5 hover:bg-white/[0.08] backdrop-blur-[12px] transition-colors"
                >
                  <span className="font-semibold text-white text-sm">{t.tournamentName}</span>
                  <span className="text-xs capitalize text-slate-400">{t.status}</span>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <h2 className="font-display text-2xl font-bold text-white">Recent Verified Matches</h2>
          {matches.length === 0 ? (
            <p className="text-sm text-slate-400">No completed matches yet.</p>
          ) : (
            <div className="space-y-3">
              {matches.map((m) => (
                <MatchCard key={m.id} match={m} />
              ))}
            </div>
          )}
        </div>
      </div>

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit Profile">
        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-300 mb-1">Username</label>
            <input
              required
              type="text"
              maxLength={40}
              value={editForm.username}
              onChange={(e) => setEditForm({ ...editForm, username: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Full Name</label>
            <input
              required
              type="text"
              maxLength={80}
              value={editForm.fullName}
              onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Country</label>
            <select
              value={editForm.country}
              onChange={(e) => setEditForm({ ...editForm, country: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3 py-2 text-sm text-white"
            >
              {COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-start gap-2.5 rounded-lg border border-white/[0.14] bg-white/[0.04] p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={editForm.phoneConsentForOrganizers}
              onChange={(e) =>
                setEditForm({ ...editForm, phoneConsentForOrganizers: e.target.checked })
              }
              className="mt-0.5 accent-[#22d3ee]"
            />
            <span className="text-xs text-slate-300 leading-relaxed">
              Allow tournament organizers to see my linked phone number by default when I request to join their tournaments.
            </span>
          </label>
          <button
            disabled={saving}
            type="submit"
            className="w-full py-2.5 rounded-lg btn-glass-primary font-bold text-sm"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </form>
      </Modal>

      <Modal
        open={linkPhoneOpen}
        onClose={() => setLinkPhoneOpen(false)}
        title="Link Ugandan Phone Number (+256)"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed">
            Linking a phone number keeps your exact account ID, role, organizer status, free week, and tournament history intact. You will be able to sign in with either your existing login or SMS OTP.
          </p>
          <PhoneAuthPanel
            mode="link"
            onSuccess={() => {
              addToast('Phone number linked to your account!', 'success');
              setLinkPhoneOpen(false);
              void load();
            }}
          />
        </div>
      </Modal>
    </div>
  );
}
