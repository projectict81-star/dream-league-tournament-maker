import React, { useEffect, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { Swords } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import type { Match } from '../types';
import { RESULT_STATUSES } from '../utils/constants';
import { deriveDisplayResultStatus } from '../utils/matchVerification';
import { EmptyState, MatchCard, Spinner } from '../components/UI';

export default function MatchCentrePage() {
  const { currentUser } = useAuth();
  const [matches, setMatches] = useState<Match[]>([]);
  const [statusFilter, setStatusFilter] = useState('All');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!currentUser) return;
    let active = true;

    async function load() {
      setLoading(true);
      try {
        const [m1, m2] = await Promise.all([
          getDocs(
            query(collection(db, 'matches'), where('player1Id', '==', currentUser!.uid), limit(100))
          ),
          getDocs(
            query(collection(db, 'matches'), where('player2Id', '==', currentUser!.uid), limit(100))
          ),
        ]);
        if (!active) return;

        const map = new Map<string, Match>();
        [...m1.docs, ...m2.docs].forEach((d) =>
          map.set(d.id, { id: d.id, ...(d.data() as Omit<Match, 'id'>) })
        );
        setMatches(Array.from(map.values()).filter((m) => !m.isBye));
      } catch (err) {
        console.error('Match load error:', err);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [currentUser]);

  const filtered = matches.filter(
    (m) => statusFilter === 'All' || deriveDisplayResultStatus(m) === statusFilter
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-white/[0.14] pb-5">
        <div>
          <h1 className="font-display text-4xl font-bold text-white">Match Centre</h1>
          <p className="text-sm text-slate-400 mt-1">
            Review assigned fixtures, submit independent results, resolve disputes, and track verification statuses.
          </p>
        </div>

        <select
          aria-label="Filter matches by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg bg-white/[0.06] backdrop-blur-[15px] border border-white/[0.14] px-4 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
        >
          <option value="All">All Result Statuses</option>
          {RESULT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <Spinner text="Loading matches..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Swords}
          title="No Matches Found"
          description="You do not have any matches matching this status yet."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((m) => (
            <MatchCard key={m.id} match={m} />
          ))}
        </div>
      )}
    </div>
  );
}
