import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { formatFirebaseError } from '../firebase';
import {
  checkLoginAttempt,
  recordLoginFailure,
  recordLoginSuccess,
} from '../services/securityService';
import { Modal } from '../components/UI';
import PhoneAuthPanel from '../components/PhoneAuthPanel';

const ADMIN_EMAIL = 'projectict81@gmail.com';

export default function LoginPage() {
  const { login, loginWithGoogle, resetPassword } = useAuth();
  const { addToast } = useToast();
  const navigate = useNavigate();

  const [authTab, setAuthTab] = useState<'email' | 'phone'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [sendingReset, setSendingReset] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const cleanEmail = email.trim().toLowerCase();
    setSubmitting(true);
    try {
      const gate = await checkLoginAttempt(cleanEmail);
      if (!gate.allowed) {
        setError(gate.error || 'Too many failed attempts. Please wait before trying again.');
        return;
      }
      const cred = await login(cleanEmail, password);
      await recordLoginSuccess(cleanEmail);
      const goAdmin = cred.user.email?.toLowerCase() === ADMIN_EMAIL;
      addToast('Signed in successfully.', 'success');
      navigate(goAdmin ? '/admin' : '/dashboard');
    } catch (err) {
      const failure = await recordLoginFailure(cleanEmail);
      if (failure.locked) {
        setError(
          `Too many failed attempts. Account sign-in is temporarily paused for ${Math.ceil(
            (failure.retryAfterSeconds || 900) / 60
          )} minutes.`
        );
      } else {
        setError(formatFirebaseError(err, 'Invalid email or password.'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogleLogin() {
    setError('');
    setSubmitting(true);
    try {
      const cred = await loginWithGoogle();
      const goAdmin = cred.user.email?.toLowerCase() === ADMIN_EMAIL;
      addToast('Signed in with Google.', 'success');
      navigate(goAdmin ? '/admin' : '/dashboard');
    } catch (err) {
      setError(formatFirebaseError(err, 'Google sign-in failed.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();
    setSendingReset(true);
    try {
      await resetPassword(resetEmail.trim());
    } catch {
      // Intentionally swallow user-not-found style errors to prevent account enumeration
    } finally {
      addToast(
        'If an account exists for that email address, a password reset link has been sent.',
        'success'
      );
      setForgotOpen(false);
      setSendingReset(false);
    }
  }

  return (
    <div className="max-w-md mx-auto py-10">
      <div className="rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-6 sm:p-8">
        <div className="mb-6">
          <h1 className="font-display text-4xl font-bold text-white">Sign In</h1>
          <p className="text-sm text-slate-400 mt-1">
            Access your tournaments, fixtures, and competitive statistics.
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
            mode="login"
            onSuccess={() => {
              addToast('Signed in with phone number.', 'success');
              navigate('/dashboard');
            }}
          />
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Email Address</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="player@example.com"
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-slate-300">Password</label>
                <button
                  type="button"
                  onClick={() => {
                    setResetEmail(email);
                    setForgotOpen(true);
                  }}
                  className="text-xs text-[#22d3ee] hover:underline"
                >
                  Forgot password?
                </button>
              </div>
              <input
                required
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
              />
            </div>

            <button
              disabled={submitting}
              type="submit"
              className="w-full py-3 rounded-lg btn-glass-primary font-bold text-sm transition-colors disabled:opacity-50"
            >
              {submitting ? 'Signing In...' : 'Sign In'}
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
          onClick={() => void handleGoogleLogin()}
          className="w-full py-2.5 rounded-lg border border-white/[0.2] bg-white/[0.08] hover:bg-white/[0.14] text-white font-semibold text-sm transition-colors disabled:opacity-50"
        >
          Continue with Google
        </button>

        <p className="text-center text-sm text-slate-400 mt-6">
          New to DLS ARENA?{' '}
          <Link to="/register" className="text-[#22d3ee] font-semibold hover:underline">
            Create an Account
          </Link>
        </p>
      </div>

      <Modal open={forgotOpen} onClose={() => setForgotOpen(false)} title="Reset Password">
        <form onSubmit={handleReset} className="space-y-4">
          <p className="text-sm text-slate-400 leading-relaxed">
            Enter the email address registered with your account and we will send a password reset link.
          </p>
          <input
            required
            type="email"
            value={resetEmail}
            onChange={(e) => setResetEmail(e.target.value)}
            placeholder="player@example.com"
            className="w-full rounded-lg bg-white/[0.08] backdrop-blur-[12px] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none"
          />
          <button
            disabled={sendingReset}
            type="submit"
            className="w-full py-2.5 rounded-lg btn-glass-primary font-bold text-sm transition-colors"
          >
            {sendingReset ? 'Sending...' : 'Send Reset Link'}
          </button>
        </form>
      </Modal>
    </div>
  );
}
