import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { Trophy } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import type { Tournament } from '../types';
import { EmptyState, Spinner, TournamentCard } from '../components/UI';

export default function MyTournamentsPage() {
  const { currentUser } = useAuth();
  const [created, setCreated] = useState<Tournament[]>([]);
  const [joined, setJoined] = useState<Tournament[]>([]);
  const [tab, setTab] = useState<'joined' | 'created'>('joined');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!currentUser) return;
    let active = true;

    async function load() {
      setLoading(true);
      try {
        const [allSnap, partSnap] = await Promise.all([
          getDocs(query(collection(db, 'tournaments'), limit(150))),
          getDocs(
            query(
              collection(db, 'tournamentParticipants'),
              where('userId', '==', currentUser!.uid),
              limit(100)
            )
          ),
        ]);
        if (!active) return;

        const allMap = new Map<string, Tournament>(
          allSnap.docs.map((d) => [d.id, { id: d.id, ...(d.data() as Omit<Tournament, 'id'>) }])
        );
        setCreated(Array.from(allMap.values()).filter((t) => t.creatorId === currentUser!.uid));
        setJoined(
          partSnap.docs
            .map((d) => allMap.get(d.data().tournamentId as string))
            .filter((t): t is Tournament => Boolean(t))
        );
      } catch (err) {
        console.error('Failed to load my tournaments:', err);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [currentUser]);

  const activeList = tab === 'joined' ? joined : created;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.14] pb-5">
        <div>
          <h1 className="font-display text-4xl font-bold text-white">My Tournaments</h1>
          <p className="text-sm text-slate-400 mt-1">
            Track competitions you have entered and manage events you host.
          </p>
        </div>
        <Link
          to="/create-tournament"
          className="px-5 py-2.5 rounded-lg btn-glass-primary font-bold text-sm whitespace-nowrap"
        >
          Create Tournament
        </Link>
      </div>

      <div className="flex gap-1 p-1 bg-white/[0.06] backdrop-blur-[15px] border border-white/[0.14] rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setTab('joined')}
          className={`px-4 py-2 rounded-md text-xs font-semibold transition-colors ${
            tab === 'joined' ? 'bg-white/[0.08] backdrop-blur-[12px] text-[#22d3ee]' : 'text-slate-400 hover:text-white'
          }`}
        >
          Joined ({joined.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('created')}
          className={`px-4 py-2 rounded-md text-xs font-semibold transition-colors ${
            tab === 'created' ? 'bg-white/[0.08] backdrop-blur-[12px] text-[#22d3ee]' : 'text-slate-400 hover:text-white'
          }`}
        >
          Hosted by Me ({created.length})
        </button>
      </div>

      {loading ? (
        <Spinner />
      ) : activeList.length === 0 ? (
        <EmptyState
          icon={Trophy}
          title={tab === 'joined' ? 'No Joined Tournaments' : 'No Hosted Tournaments'}
          description={
            tab === 'joined'
              ? 'Explore open tournaments and register to start competing.'
              : 'Launch your own knockout cup or league tournament.'
          }
          action={
            <Link
              to={tab === 'joined' ? '/tournaments' : '/create-tournament'}
              className="px-4 py-2 rounded-lg btn-glass-primary text-sm font-bold"
            >
              {tab === 'joined' ? 'Browse Tournaments' : 'Create Tournament'}
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {activeList.map((t) => (
            <TournamentCard key={t.id} tournament={t} />
          ))}
        </div>
      )}
    </div>
  );
}
