import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { formatFirebaseError } from '../firebase';
import { COUNTRIES } from '../utils/constants';
import { evaluatePasswordStrength } from '../utils/security';
import PhoneAuthPanel from '../components/PhoneAuthPanel';

export default function RegisterPage() {
  const { register, loginWithGoogle } = useAuth();
  const { addToast } = useToast();
  const navigate = useNavigate();

  const [authTab, setAuthTab] = useState<'email' | 'phone'>('email');
  const [form, setForm] = useState({
    username: '',
    fullName: '',
    email: '',
    country: 'Uganda',
    password: '',
    confirmPassword: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (form.username.trim().length < 3) {
      return setError('Username must be at least 3 characters.');
    }
    const pwCheck = evaluatePasswordStrength(form.password);
    if (!pwCheck.valid) {
      return setError(`Password needs: ${pwCheck.issues.join(', ')}.`);
    }
    if (form.password !== form.confirmPassword) {
      return setError('Passwords do not match.');
    }

    setSubmitting(true);
    try {
      await register({
        email: form.email.trim().toLowerCase(),
        password: form.password,
        username: form.username,
        fullName: form.fullName,
        country: form.country,
      });
      addToast(
        'Account created. Please verify your email address to unlock free trials and payments.',
        'success'
      );
      navigate('/dashboard');
    } catch (err) {
      setError(formatFirebaseError(err, 'Failed to create account.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogleSignup() {
    setError('');
    setSubmitting(true);
    try {
      await loginWithGoogle();
      addToast('Signed in with Google. Welcome to DLS ARENA.', 'success');
      navigate('/dashboard');
    } catch (err) {
      setError(formatFirebaseError(err, 'Google sign-in failed.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-lg mx-auto py-6">
      <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-6 sm:p-8">
        <div className="mb-6">
          <h1 className="font-display text-4xl font-bold text-white">Create Player Account</h1>
          <p className="text-sm text-slate-400 mt-1">
            Register to receive your official Player ID and enter competitive tournaments.
          </p>
        </div>

        <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg border border-white/[0.14] bg-white/[0.04] p-1">
          <button
            type="button"
            onClick={() => {
              setAuthTab('email');
              setError('');
            }}
            className={`py-2 rounded-md text-xs font-bold transition-colors ${
              authTab === 'email' ? 'bg-white/[0.12] text-[#22d3ee]' : 'text-slate-400 hover:text-white'
            }`}
          >
            Email &amp; Password
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthTab('phone');
              setError('');
            }}
            className={`py-2 rounded-md text-xs font-bold transition-colors ${
              authTab === 'phone' ? 'bg-white/[0.12] text-[#22d3ee]' : 'text-slate-400 hover:text-white'
            }`}
          >
            🇺🇬 Phone (+256)
          </button>
        </div>

        {error && (
          <div className="mb-5 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            {error}
          </div>
        )}

        {authTab === 'phone' ? (
          <PhoneAuthPanel
            mode="register"
            onSuccess={() => {
              addToast('Phone verified! Welcome to DLS ARENA.', 'success');
              navigate('/dashboard');
            }}
          />
        ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Username *</label>
              <input
                required
                type="text"
                maxLength={40}
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                placeholder="KampalaStriker"
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Full Name *</label>
              <input
                required
                type="text"
                maxLength={80}
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                placeholder="David Kato"
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Email Address *</label>
            <input
              required
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="player@example.com"
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Country *</label>
            <select
              value={form.country}
              onChange={(e) => setForm({ ...form, country: e.target.value })}
              className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
            >
              {COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Password *</label>
              <input
                required
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder="Min. 10 chars + symbol"
                autoComplete="new-password"
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Confirm Password *</label>
              <input
                required
                type="password"
                value={form.confirmPassword}
                onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                placeholder="Repeat password"
                autoComplete="new-password"
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
              />
            </div>
          </div>

          {form.password.length > 0 && (() => {
            const strength = evaluatePasswordStrength(form.password);
            const barColor =
              strength.valid
                ? 'bg-emerald-400'
                : strength.score >= 3
                  ? 'bg-[#22d3ee]'
                  : strength.score >= 2
                    ? 'bg-amber-400'
                    : 'bg-rose-400';
            return (
              <div className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Password strength</span>
                  <span className="font-semibold text-white">{strength.label}</span>
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className={`h-full transition-all ${barColor}`}
                    style={{ width: `${Math.max(15, (strength.score + (strength.valid ? 1 : 0)) * 20)}%` }}
                  />
                </div>
                {strength.issues.length > 0 && (
                  <p className="text-slate-400">Needs: {strength.issues.join(' · ')}</p>
                )}
              </div>
            );
          })()}

          <button
            disabled={submitting}
            type="submit"
            className="w-full py-3 rounded-lg btn-glass-primary font-bold text-sm transition-colors disabled:opacity-50 mt-2"
          >
            {submitting ? 'Creating Account...' : 'Register'}
          </button>
        </form>
        )}

        <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
          <div className="h-px flex-1 bg-white/[0.14]" />
          <span>or</span>
          <div className="h-px flex-1 bg-white/[0.14]" />
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleGoogleSignup()}
          className="w-full py-2.5 rounded-lg border border-white/[0.2] bg-white/[0.08] hover:bg-white/[0.14] text-white font-semibold text-sm transition-colors disabled:opacity-50"
        >
          Continue with Google
        </button>

        <p className="text-center text-sm text-slate-400 mt-6">
          Already have an account?{' '}
          <Link to="/login" className="text-[#22d3ee] font-semibold hover:underline">
            Sign In
          </Link>
        </p>
      </div>
    </div>
  );
}
