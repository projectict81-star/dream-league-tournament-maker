import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import {
  fetchAdminSecuritySummary,
  submitAdminTrialDecision,
  type AdminSecuritySummary,
} from '../services/securityService';
import { useToast } from '../contexts/ToastContext';
import { Spinner } from './UI';

export default function AdminSecurityPanel() {
  const { addToast } = useToast();
  const [summary, setSummary] = useState<AdminSecuritySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminSecuritySummary();
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load security monitor.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDecision = async (reviewId: string, decision: 'approved' | 'rejected') => {
    const adminNote = (notes[reviewId] || '').trim();
    if (adminNote.length < 5) {
      addToast('Enter a short reason (at least 5 characters) for the audit log.', 'error');
      return;
    }
    setBusyId(reviewId);
    try {
      await submitAdminTrialDecision({ reviewId, decision, adminNote });
      addToast(`Trial review ${decision}.`, 'success');
      await load();
    } catch (err) {
      addToast(err instanceof Error ? err.message : 'Failed to save decision.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <Spinner text="Loading security monitor..." />;
  if (error || !summary) {
    return (
      <div className="glass-card rounded-xl p-6 text-center space-y-3">
        <p className="text-sm text-rose-300">{error || 'Security monitor unavailable.'}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="px-4 py-2 rounded-lg border border-white/[0.14] text-xs font-semibold text-white hover:border-[#22d3ee]"
        >
          Retry
        </button>
      </div>
    );
  }

  const m = summary.metrics;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-white">Security &amp; Fraud Monitor</h2>
          <p className="text-xs text-slate-400">
            One-device free-trial enforcement, duplicate payment protection, brute-force cooldowns, and audit stream.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-white/[0.14] bg-white/[0.06] text-xs font-semibold text-slate-200 hover:border-[#22d3ee]"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {/* Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Registered Devices', value: m.registeredDevices, tone: 'text-white' },
          { label: 'Active 7-Day Trials', value: m.activeTrials, tone: 'text-[#22d3ee]' },
          { label: 'Blocked Duplicate Trials', value: m.blockedDuplicateTrials, tone: 'text-amber-300' },
          { label: 'Blocked Duplicate Tx', value: m.blockedDuplicateTx, tone: 'text-rose-300' },
        ].map((stat) => (
          <div key={stat.label} className="glass-card rounded-xl px-4 py-4">
            <p className="text-xs text-slate-400">{stat.label}</p>
            <p className={`font-display text-3xl font-bold tabular-nums mt-1 ${stat.tone}`}>
              {stat.value}
            </p>
          </div>
        ))}
      </div>

      {/* Configuration Health */}
      <div className="glass-card rounded-xl p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="flex items-start gap-3">
          {m.deviceSecretConfigured ? (
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          )}
          <div>
            <p className="font-semibold text-white">Device Cookie Signing Secret</p>
            <p className="text-slate-400 mt-0.5">
              {m.deviceSecretConfigured
                ? 'Configured via server environment variable (persists across restarts).'
                : 'Using runtime ephemeral secret. Set DEVICE_TOKEN_SECRET in production Secrets.'}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3">
          {m.webhookConfigured ? (
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          )}
          <div>
            <p className="font-semibold text-white">Payment Webhook HMAC Verification</p>
            <p className="text-slate-400 mt-0.5">
              {m.webhookConfigured
                ? 'Automated HMAC-SHA256 webhook verification is active.'
                : 'Manual MTN verification active. Set PAYMENT_WEBHOOK_SECRET when connecting a gateway.'}
            </p>
          </div>
        </div>
      </div>

      {/* Pending Manual Trial Verification Queue */}
      <div className="glass-card rounded-xl p-5 space-y-4">
        <h3 className="font-display text-xl font-bold text-white">
          Manual Trial Verification Queue ({summary.pendingReviews.length})
        </h3>
        {summary.pendingReviews.length === 0 ? (
          <p className="text-xs text-slate-400">No pending device verification requests.</p>
        ) : (
          <div className="space-y-3">
            {summary.pendingReviews.map((rev) => (
              <div
                key={rev.reviewId}
                className="rounded-xl border border-white/[0.12] bg-white/[0.04] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white">{rev.emailMasked}</span>
                  <span className="text-slate-400 font-mono">
                    {new Date(rev.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{rev.reason}</p>
                <input
                  type="text"
                  maxLength={300}
                  value={notes[rev.reviewId] || ''}
                  onChange={(e) => setNotes({ ...notes, [rev.reviewId]: e.target.value })}
                  placeholder="Required audit reason (e.g., Verified unique new player)"
                  className="w-full rounded-lg bg-white/[0.06] border border-white/[0.14] px-3 py-2 text-xs text-white focus:border-[#22d3ee] focus:outline-none"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busyId === rev.reviewId}
                    onClick={() => void handleDecision(rev.reviewId, 'approved')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Approve 7-Day Trial
                  </button>
                  <button
                    type="button"
                    disabled={busyId === rev.reviewId}
                    onClick={() => void handleDecision(rev.reviewId, 'rejected')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/40 text-xs font-semibold text-rose-200 hover:bg-rose-500/30"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Suspicious Devices */}
      {summary.suspiciousDevices.length > 0 && (
        <div className="glass-card rounded-xl p-5 space-y-3">
          <h3 className="font-display text-xl font-bold text-white flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-amber-400" />
            Flagged Devices ({summary.suspiciousDevices.length})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-slate-400 border-b border-white/[0.12]">
                <tr>
                  <th className="py-2 pr-4">Device</th>
                  <th className="py-2 pr-4">Accounts</th>
                  <th className="py-2 pr-4">Duplicate Attempts</th>
                  <th className="py-2 pr-4">Risk Score</th>
                  <th className="py-2">Last Seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.08]">
                {summary.suspiciousDevices.map((d) => (
                  <tr key={d.deviceId}>
                    <td className="py-2.5 pr-4 font-mono text-slate-200">{d.deviceId}</td>
                    <td className="py-2.5 pr-4 text-slate-300 tabular-nums">{d.associatedAccounts}</td>
                    <td className="py-2.5 pr-4 text-amber-300 tabular-nums">{d.suspiciousAttempts}</td>
                    <td className="py-2.5 pr-4 font-semibold text-rose-300 tabular-nums">{d.riskScore}/100</td>
                    <td className="py-2.5 text-slate-400">{new Date(d.lastSeenAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Recent Security Events */}
      <div className="glass-card rounded-xl p-5 space-y-3">
        <h3 className="font-display text-xl font-bold text-white">Recent Security Events</h3>
        {summary.recentEvents.length === 0 ? (
          <p className="text-xs text-slate-400">No security events recorded yet.</p>
        ) : (
          <div className="divide-y divide-white/[0.08]">
            {summary.recentEvents.map((evt) => (
              <div key={evt.eventId} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span
                    className={`font-mono font-semibold mr-2 ${
                      evt.severity === 'high'
                        ? 'text-rose-300'
                        : evt.severity === 'warning'
                          ? 'text-amber-300'
                          : 'text-[#22d3ee]'
                    }`}
                  >
                    {evt.type}
                  </span>
                  <span className="text-slate-300">{evt.detail}</span>
                </div>
                <span className="text-slate-500 font-mono whitespace-nowrap shrink-0">
                  {new Date(evt.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
