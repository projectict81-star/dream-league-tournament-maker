import React, { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { ArrowRight, ShieldCheck, Sparkles, Trophy } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import type { Tournament } from '../types';
import {
  HERO_STADIUM_IMAGE,
  MATCH_PITCH_IMAGE,
  TROPHY_BANNER_IMAGE,
} from '../utils/constants';
import { formatUgx, SUBSCRIPTION_PLANS } from '../utils/subscription';
import { TournamentCard } from '../components/UI';

export default function LandingPage() {
  const { currentUser } = useAuth();
  const [featured, setFeatured] = useState<Tournament[]>([]);

  useEffect(() => {
    getDocs(query(collection(db, 'tournaments'), limit(6)))
      .then((snap) =>
        setFeatured(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tournament, 'id'>) })))
      )
      .catch(() => {
        // Public preview gracefully hides if Firestore rules restrict unauthenticated reads
      });
  }, []);

  if (currentUser) return <Navigate to="/dashboard" replace />;

  return (
    <div className="space-y-16 sm:space-y-20">
      {/* Open Hero Space: lets the full-screen DLS 27 players background shine brightly! */}
      <section className="min-h-[68vh] sm:min-h-[74vh] flex flex-col justify-end pt-20 pb-4">
        <div className="glass-panel rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2.5 max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-widest text-[#f5c542]">
              Uganda &amp; International Dream League Soccer
            </p>
            <h1
              className="font-display italic font-extrabold uppercase text-white leading-[0.95]"
              style={{ fontSize: 'clamp(2.5rem, 5vw, 4.25rem)', textWrap: 'balance' }}
            >
              Create. Compete.{' '}
              <span className="bg-gradient-to-r from-[#f8d45e] via-[#f5b82e] to-[#22d3ee] bg-clip-text text-transparent">
                Conquer.
              </span>
            </h1>
            <p className="text-slate-200/90 text-sm sm:text-base leading-relaxed">
              Host knockout cups, round-robin leagues, and group-stage championships for Dream League Soccer. Share 5-letter room codes, chat live with opponents, verify scores fairly, and climb ranked club tables.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              to="/register"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl btn-glass-primary text-sm font-bold whitespace-nowrap"
            >
              <Sparkles className="w-4 h-4" /> Play Free Week
            </Link>
            <Link
              to="/tournaments"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl btn-glass-secondary text-sm font-semibold whitespace-nowrap"
            >
              <Trophy className="w-4 h-4 text-[#f5c542]" /> Browse Cups
            </Link>
            <Link
              to="/login"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl btn-glass-secondary text-sm font-semibold whitespace-nowrap"
            >
              Sign In <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Supported Formats Section — Preserves Original Trophy Image */}
      <section id="formats" className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-center">
        <div className="glass-panel rounded-3xl p-7 sm:p-8 space-y-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-[#f5c542] mb-2">
              Tournament Modes
            </p>
            <h2
              className="font-display italic text-3xl sm:text-4xl font-extrabold uppercase text-white leading-tight"
              style={{ textWrap: 'balance' }}
            >
              Built for every competitive format
            </h2>
          </div>

          <div className="divide-y divide-white/[0.12] border-t border-b border-white/[0.12]">
            {[
              {
                index: '01',
                title: 'Single-Elimination Knockout',
                desc: 'Randomized seeding, automatic BYE handling, visual bracket trees, and automatic winner advancement to the Final.',
              },
              {
                index: '02',
                title: 'Round-Robin League',
                desc: 'Circle-method fixtures where every club plays every rival with live tables, goal difference, and points.',
              },
              {
                index: '03',
                title: 'Group Stage & Hybrid Cup',
                desc: 'Balanced groups with full standings followed by automatic qualification into the Knockout bracket.',
              },
            ].map((item) => (
              <div key={item.index} className="py-5 flex gap-4">
                <span className="font-mono text-sm font-bold text-[#f5c542] tabular-nums shrink-0 pt-0.5">
                  {item.index}.
                </span>
                <div>
                  <h3 className="font-display italic text-xl font-bold uppercase text-white mb-1">
                    {item.title}
                  </h3>
                  <p className="text-sm text-slate-300/85 leading-relaxed">{item.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-panel rounded-3xl p-2.5 overflow-hidden space-y-3">
          <div className="aspect-[16/9] w-full rounded-2xl overflow-hidden bg-[#0c0e1f]">
            <img
              src={TROPHY_BANNER_IMAGE}
              alt="Championship football trophy on dark podium with green lighting"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center"
            />
          </div>
          <div className="px-4 pb-3">
            <p className="font-display italic text-2xl font-extrabold uppercase text-[#f5c542]">
              Verified Champions Only
            </p>
            <p className="text-sm text-slate-300/85">
              Every trophy won and point earned is tied to an organizer-approved result.
            </p>
          </div>
        </div>
      </section>

      {/* Match Verification & Fair Play — Preserves Original Pitch Image */}
      <section id="verification" className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-center">
        <div className="glass-panel rounded-3xl p-2.5 overflow-hidden space-y-3 order-2 lg:order-1">
          <div className="aspect-[16/9] w-full rounded-2xl overflow-hidden bg-[#0c0e1f]">
            <img
              src={MATCH_PITCH_IMAGE}
              alt="Floodlit football pitch center circle at night"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center"
            />
          </div>
          <div className="px-4 pb-3">
            <p className="font-display italic text-2xl font-extrabold uppercase text-white">
              Zero Unverified Standings
            </p>
            <p className="text-sm text-slate-300/85">
              Chat live to share room codes and confirm or dispute scores before points lock in.
            </p>
          </div>
        </div>

        <div className="glass-panel rounded-3xl p-7 sm:p-8 flex flex-col justify-center space-y-5 order-1 lg:order-2">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[#22d3ee]">
            <ShieldCheck className="w-4 h-4" />
            <span>Fair Play System</span>
          </div>
          <h2
            className="font-display italic text-3xl sm:text-4xl font-extrabold uppercase text-white leading-tight"
            style={{ textWrap: 'balance' }}
          >
            Live chat, score matching &amp; scan
          </h2>
          <p className="text-sm text-slate-300/85 leading-relaxed">
            After each DLS Live match, both players submit identical final scores—or scan a full-time screenshot so only the numbers are extracted for organizer approval. No screenshots are ever stored.
          </p>
          <div className="grid grid-cols-3 gap-4 pt-4 border-t border-white/[0.12]">
            <div className="rounded-xl bg-white/[0.05] border border-white/[0.1] p-3.5">
              <p className="font-display italic text-xl font-bold uppercase text-white">01. Connect</p>
              <p className="text-xs text-slate-300/75 mt-0.5">Code &amp; live chat</p>
            </div>
            <div className="rounded-xl bg-white/[0.05] border border-white/[0.1] p-3.5">
              <p className="font-display italic text-xl font-bold uppercase text-white">02. Verify</p>
              <p className="text-xs text-slate-300/75 mt-0.5">Confirm or scan</p>
            </div>
            <div className="rounded-xl bg-white/[0.05] border border-[#f5c542]/35 p-3.5">
              <p className="font-display italic text-xl font-bold uppercase text-[#f5c542]">03. Rank</p>
              <p className="text-xs text-slate-300/75 mt-0.5">Tables update live</p>
            </div>
          </div>
        </div>
      </section>

      {/* Preserved Stadium Gallery Showcase */}
      <section className="glass-panel rounded-3xl p-2.5 overflow-hidden">
        <div className="aspect-[16/9] max-h-[380px] w-full rounded-2xl overflow-hidden bg-[#0c0e1f] relative">
          <img
            src={HERO_STADIUM_IMAGE}
            alt="Night football stadium illuminated by emerald floodlights"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center"
          />
          <div className="absolute bottom-4 left-4 glass-nav rounded-2xl px-5 py-3">
            <p className="font-display italic text-xl font-extrabold uppercase text-white">
              Matchday Atmosphere
            </p>
            <p className="text-xs text-slate-300">
              Built for competitive community leagues and knockout nights.
            </p>
          </div>
        </div>
      </section>

      {/* Subscription Plans Preview */}
      <section id="plans" className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.14] pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-[#f5c542] mb-1">
              For Tournament Organizers · MTN Mobile Money
            </p>
            <h2 className="font-display italic text-3xl sm:text-4xl font-extrabold uppercase text-white">
              Organizer Hosting Passes
            </h2>
            <p className="text-xs text-slate-300 mt-1">
              Players always join tournaments free. Hosting plans unlock tournament creation and management.
            </p>
          </div>
          <Link
            to="/register"
            className="text-sm font-semibold text-[#f5c542] hover:underline whitespace-nowrap"
          >
            Host Your First Cup Free →
          </Link>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {SUBSCRIPTION_PLANS.map((plan) => (
            <div
              key={plan.id}
              className={`glass-card rounded-2xl p-6 flex flex-col justify-between ${
                plan.recommended ? '!border-[#f5c542]/55 shadow-[0_0_28px_rgba(245,197,66,0.14)]' : ''
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-3">
                  <h3 className="font-display italic text-2xl font-extrabold uppercase text-white">
                    {plan.name}
                  </h3>
                  {plan.recommended && (
                    <span className="text-xs font-semibold text-[#f5c542]">Best Value</span>
                  )}
                </div>
                <p className="font-display italic text-4xl font-extrabold text-white tabular-nums">
                  {formatUgx(plan.priceUgx)}
                </p>
                <p className="text-xs text-slate-300/75 mt-1">
                  {plan.cadenceLabel} · {plan.durationDays} days
                </p>
                <p className="text-sm text-slate-200/85 mt-4 leading-relaxed">{plan.audience}</p>
              </div>
              <Link
                to="/register"
                className={`mt-6 w-full py-2.5 rounded-xl text-center text-sm font-bold transition-all ${
                  plan.id === 'trial' || plan.recommended
                    ? 'btn-glass-primary'
                    : 'btn-glass-secondary'
                }`}
              >
                {plan.id === 'trial' ? 'Claim Free Week' : 'Get Started'}
              </Link>
            </div>
          ))}
        </div>
      </section>

      {/* Public Tournaments Preview */}
      {featured.length > 0 && (
        <section id="tournaments" className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/[0.14] pb-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-300/75 mb-1">
                Open &amp; Ongoing
              </p>
              <h2 className="font-display italic text-3xl sm:text-4xl font-extrabold uppercase text-white">
                Active Tournaments
              </h2>
            </div>
            <Link
              to="/tournaments"
              className="text-sm font-semibold text-[#f5c542] hover:underline whitespace-nowrap"
            >
              Browse All Cups →
            </Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {featured.map((t) => (
              <TournamentCard key={t.id} tournament={t} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
