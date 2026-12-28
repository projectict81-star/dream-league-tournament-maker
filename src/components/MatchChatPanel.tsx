import React, { useEffect, useRef, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { Hash, MessageSquare, Send } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { Match, MatchMessage } from '../types';
import { sendMatchMessage } from '../services/dbService';
import { formatDateTime, getTimestampSeconds } from '../utils/constants';

export default function MatchChatPanel({
  match,
  creatorId,
}: {
  match: Match;
  creatorId?: string | null;
}) {
  const { currentUser, userProfile, isAdmin } = useAuth();
  const { addToast } = useToast();
  const [messages, setMessages] = useState<MatchMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [permissionBlocked, setPermissionBlocked] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const allowedParticipants = Array.from(
    new Set([match.player1Id, match.player2Id, creatorId].filter((v): v is string => Boolean(v)))
  );

  useEffect(() => {
    if (!currentUser || !match.id) return;
    setLoading(true);
    setPermissionBlocked(false);

    const q = isAdmin
      ? query(collection(db, 'matchMessages'), where('matchId', '==', match.id), limit(100))
      : query(
          collection(db, 'matchMessages'),
          where('matchId', '==', match.id),
          where('participants', 'array-contains', currentUser.uid),
          limit(100)
        );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<MatchMessage, 'id'>) }))
          .sort((a, b) => {
            const diff = getTimestampSeconds(a.createdAt) - getTimestampSeconds(b.createdAt);
            if (diff !== 0) return diff;
            return a.id.localeCompare(b.id);
          });
        setMessages(list);
        setLoading(false);
      },
      (err) => {
        console.error('Match chat listener error:', err);
        setLoading(false);
        if (err.code === 'permission-denied') {
          setPermissionBlocked(true);
        }
      }
    );

    return unsub;
  }, [currentUser, isAdmin, match.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  async function submitMessage(raw: string) {
    if (!currentUser || !raw.trim() || sending) return;
    setSending(true);
    try {
      await sendMatchMessage({
        matchId: match.id,
        tournamentId: match.tournamentId,
        participants: allowedParticipants,
        sender: {
          uid: currentUser.uid,
          username: userProfile?.username || currentUser.displayName || 'Player',
        },
        text: raw,
      });
      setText('');
    } catch (err) {
      addToast(
        err instanceof Error ? err.message : 'Could not send message. Try again.',
        'error'
      );
    } finally {
      setSending(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void submitMessage(text);
  }

  const canShareCode = Boolean(match.dlsRoomCode && match.status !== 'Completed');

  return (
    <section className="glass-panel rounded-2xl overflow-hidden">
      <div className="px-5 py-4 border-b border-white/[0.12] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <MessageSquare className="w-5 h-5 text-[#22d3ee]" />
          <div>
            <h2 className="font-display italic text-2xl font-bold uppercase text-white leading-none">
              Match Chat
            </h2>
            <p className="text-xs text-slate-300/75 mt-1">
              Coordinate kickoff time and DLS room code privately with your opponent.
            </p>
          </div>
        </div>

        {canShareCode && !permissionBlocked && (
          <button
            type="button"
            disabled={sending}
            onClick={() =>
              void submitMessage(`Ready to play! DLS Friend Match code: ${match.dlsRoomCode}`)
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#f5b82e]/45 bg-white/[0.07] hover:bg-[#f5b82e]/15 text-[#f5b82e] text-xs font-semibold transition-all disabled:opacity-50 whitespace-nowrap"
          >
            <Hash className="w-3.5 h-3.5" />
            Send Room Code
          </button>
        )}
      </div>

      <div className="h-72 overflow-y-auto px-5 py-4 space-y-3 bg-[#050814]/45">
        {permissionBlocked ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 gap-2">
            <MessageSquare className="w-6 h-6 text-[#f5b82e]" />
            <p className="text-sm font-semibold text-white">Live Chat Needs Updated Security Rules</p>
            <p className="text-xs text-slate-300/80 max-w-md">
              Republish the latest Firestore rules to unlock real-time opponent chat.
            </p>
          </div>
        ) : loading ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-300/80">
            Loading match chat...
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center gap-1.5">
            <p className="text-sm font-medium text-slate-200">No messages yet</p>
            <p className="text-xs text-slate-400">
              Say hello, confirm kickoff time, or drop the 5-letter DLS code.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const mine = msg.senderId === currentUser?.uid;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-2 text-[11px] text-slate-400 mb-1 px-1">
                  <span className={mine ? 'text-[#22d3ee] font-semibold' : 'text-slate-200 font-semibold'}>
                    {mine ? 'You' : msg.senderName}
                  </span>
                  <span className="tabular-nums">{formatDateTime(msg.createdAt)}</span>
                </div>
                <div
                  className={`max-w-[82%] sm:max-w-[70%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed break-words ${
                    mine
                      ? 'bg-gradient-to-r from-[#22d3ee]/90 via-[#3b82f6]/90 to-[#8b5cf6]/90 text-white font-medium rounded-br-sm border border-white/25 shadow-[0_6px_18px_rgba(59,130,246,0.3)]'
                      : 'bg-white/[0.08] backdrop-blur-md border border-white/[0.15] text-slate-100 rounded-bl-sm'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {!permissionBlocked && (
        <form
          onSubmit={handleFormSubmit}
          className="p-3 sm:p-4 border-t border-white/[0.12] bg-white/[0.04] flex items-center gap-2.5"
        >
          <input
            type="text"
            maxLength={300}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Message your opponent..."
            aria-label="Message your opponent"
            className="flex-1 glass-input rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-400"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl btn-glass-primary font-bold text-sm disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            <span>Send</span>
          </button>
        </form>
      )}
    </section>
  );
}
