import React, { useEffect, useId, useState } from 'react';
import { CheckCircle2, Phone, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { formatFirebaseError } from '../firebase';
import {
  COUNTRY_DIAL_OPTIONS,
  DEFAULT_COUNTRY_DIAL,
  formatPhoneDisplay,
  isValidE164Phone,
  isValidOtpCode,
  normalizePhoneToE164,
} from '../utils/phone';

interface PhoneAuthPanelProps {
  mode: 'login' | 'register' | 'link';
  onSuccess?: (phoneE164: string) => void;
  defaultCountryName?: string;
}

const RESEND_COOLDOWN_SEC = 60;
const MAX_OTP_ATTEMPTS = 5;

export default function PhoneAuthPanel({
  mode,
  onSuccess,
  defaultCountryName = 'Uganda',
}: PhoneAuthPanelProps) {
  const { sendPhoneOtp, verifyPhoneOtp, linkUgandanPhone, confirmLinkUgandanPhone, resetPhoneAuth } =
    useAuth();
  const reactId = useId().replace(/:/g, '');
  const recaptchaId = `dls-recaptcha-${mode}-${reactId}`;

  const [dialCode, setDialCode] = useState(DEFAULT_COUNTRY_DIAL.dialCode);
  const [phoneInput, setPhoneInput] = useState('');
  const [otp, setOtp] = useState('');
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [sentPhone, setSentPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const selectedCountry =
    COUNTRY_DIAL_OPTIONS.find((c) => c.dialCode === dialCode) || DEFAULT_COUNTRY_DIAL;
  const previewE164 = normalizePhoneToE164(phoneInput, dialCode);
  const isPhoneValid = isValidE164Phone(previewE164, dialCode);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    return () => {
      resetPhoneAuth();
    };
  }, [resetPhoneAuth]);

  async function handleSendOtp(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setError(null);
    setInfo(null);

    if (!isPhoneValid) {
      setError(
        dialCode === '+256'
          ? 'Enter a valid Ugandan phone number (e.g. 0772 123 456, 772123456, or +256772123456).'
          : `Enter a valid phone number with ${selectedCountry.name} (${dialCode}).`
      );
      return;
    }

    if (mode === 'register' && username.trim().length > 0 && username.trim().length < 2) {
      setError('Username must be at least 2 characters.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'link') {
        await linkUgandanPhone(previewE164, recaptchaId);
      } else {
        await sendPhoneOtp(previewE164, recaptchaId);
      }
      setSentPhone(previewE164);
      setStep('otp');
      setOtp('');
      setAttempts(0);
      setCooldown(RESEND_COOLDOWN_SEC);
      setInfo(`6-digit SMS code sent to ${formatPhoneDisplay(previewE164)}.`);
    } catch (err) {
      setError(
        formatFirebaseError(
          err,
          'Could not send SMS verification code. Check your phone number and try again.'
        )
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (attempts >= MAX_OTP_ATTEMPTS) {
      setError('Too many incorrect attempts. Please request a fresh SMS verification code.');
      return;
    }

    const cleanOtp = otp.replace(/\D/g, '').trim();
    if (!isValidOtpCode(cleanOtp)) {
      setError('Enter the exact 6-digit code from your SMS message.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'link') {
        const cred = await confirmLinkUgandanPhone(cleanOtp);
        const linked = cred.user.phoneNumber || sentPhone;
        setInfo(`Phone number ${formatPhoneDisplay(linked)} linked successfully!`);
        setStep('phone');
        setPhoneInput('');
        setOtp('');
        onSuccess?.(linked);
      } else {
        const cred = await verifyPhoneOtp(cleanOtp, {
          username: username.trim() || undefined,
          fullName: fullName.trim() || undefined,
          country: selectedCountry.name || defaultCountryName,
        });
        const signedInPhone = cred.user.phoneNumber || sentPhone;
        onSuccess?.(signedInPhone);
      }
    } catch (err) {
      setAttempts((a) => a + 1);
      setError(formatFirebaseError(err, 'Invalid or expired verification code.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div id={recaptchaId} aria-hidden="true" />

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200 leading-relaxed">
          {error}
        </div>
      )}

      {info && (
        <div className="rounded-lg border border-[#22C55E]/40 bg-[#22C55E]/10 px-3.5 py-2.5 text-xs text-[#bbf7d0] flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
          <span>{info}</span>
        </div>
      )}

      {step === 'phone' ? (
        <form onSubmit={(e) => void handleSendOtp(e)} className="space-y-3.5">
          {mode === 'register' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">DLS Username</label>
                <input
                  type="text"
                  maxLength={40}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="KampalaKing"
                  className="w-full rounded-lg bg-white/[0.08] border border-white/[0.14] px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Full Name</label>
                <input
                  type="text"
                  maxLength={80}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Optional"
                  className="w-full rounded-lg bg-white/[0.08] border border-white/[0.14] px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Mobile Number ({selectedCountry.flag} {selectedCountry.name})
            </label>
            <div className="flex gap-2">
              <select
                aria-label="Country dial code"
                value={dialCode}
                onChange={(e) => {
                  setDialCode(e.target.value);
                  setError(null);
                }}
                className="rounded-lg bg-[#0d162c] border border-white/[0.14] px-2.5 py-2.5 text-sm text-white focus:border-[#22d3ee] focus:outline-none shrink-0"
              >
                {COUNTRY_DIAL_OPTIONS.map((c) => (
                  <option key={c.code} value={c.dialCode}>
                    {c.flag} {c.dialCode}
                  </option>
                ))}
              </select>
              <input
                required
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                value={phoneInput}
                onChange={(e) => {
                  setPhoneInput(e.target.value);
                  setError(null);
                }}
                placeholder={selectedCountry.example}
                className="flex-1 min-w-0 rounded-lg bg-white/[0.08] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none font-mono"
              />
            </div>
            {phoneInput.trim() && (
              <p className="text-[11px] mt-1.5 text-slate-400">
                Normalized E.164:{' '}
                <span className={`font-mono ${isPhoneValid ? 'text-[#22C55E]' : 'text-amber-300'}`}>
                  {previewE164 || '—'}
                </span>
                {isPhoneValid ? ' (valid)' : ' (check digits)'}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={busy || !phoneInput.trim()}
            className="w-full py-2.5 rounded-lg btn-glass-primary font-bold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Phone className="w-4 h-4" />
            {busy
              ? 'Sending SMS Code...'
              : mode === 'link'
              ? 'Send Verification SMS'
              : 'Send 6-Digit Code'}
          </button>

          <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#22d3ee] shrink-0" />
            <span>
              Protected by Firebase SMS OTP verification. Standard Ugandan formats like{' '}
              <span className="font-mono">07XXXXXXXX</span> automatically convert to{' '}
              <span className="font-mono">+2567XXXXXXXX</span>.
            </span>
          </p>
        </form>
      ) : (
        <form onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-4">
          <div className="rounded-lg border border-white/[0.12] bg-white/[0.04] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-300">
              Code sent to{' '}
              <span className="font-mono text-white font-semibold">
                {formatPhoneDisplay(sentPhone)}
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                setStep('phone');
                setOtp('');
                setError(null);
                setInfo(null);
                resetPhoneAuth();
              }}
              className="text-[#22d3ee] hover:underline shrink-0"
            >
              Change
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              6-Digit SMS Verification Code
            </label>
            <input
              required
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="••••••"
              className="w-full rounded-lg bg-white/[0.08] border border-white/[0.14] px-4 py-3 text-center font-mono text-xl tracking-[0.45em] text-white placeholder-slate-500 focus:border-[#22d3ee] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={busy || otp.length !== 6 || attempts >= MAX_OTP_ATTEMPTS}
            className="w-full py-2.5 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-[#050814] font-bold text-sm transition-colors disabled:opacity-50"
          >
            {busy
              ? 'Verifying Code...'
              : mode === 'link'
              ? 'Verify & Link Phone Number'
              : 'Verify Code & Continue'}
          </button>

          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>
              Attempts: {attempts}/{MAX_OTP_ATTEMPTS}
            </span>
            <button
              type="button"
              disabled={busy || cooldown > 0}
              onClick={() => void handleSendOtp()}
              className="inline-flex items-center gap-1 text-[#22d3ee] hover:underline disabled:opacity-50 disabled:no-underline"
            >
              <RefreshCw className="w-3 h-3" />
              {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend Code'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
