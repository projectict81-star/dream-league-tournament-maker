import React, { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { sendEmailVerification } from 'firebase/auth';
import { ShieldAlert, ShieldOff } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ROOT_OWNER_EMAIL } from '../utils/rbac';
import { Spinner } from './UI';

export default function ProtectedRoute({
  children,
  requireAdmin = false,
  requireSuperAdmin = false,
  requireOrganizer = false,
}: {
  children: React.ReactNode;
  requireAdmin?: boolean;
  requireSuperAdmin?: boolean;
  requireOrganizer?: boolean;
}) {
  const {
    currentUser,
    userProfile,
    isSuperAdmin,
    isOrganizer,
    isSuspendedOrganizer,
    organizerRecord,
    loading,
    logout,
  } = useAuth();
  const [sendingVerify, setSendingVerify] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState('');

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Spinner text="Verifying session..." />
      </div>
    );
  }

  if (!currentUser) {
    return <Navigate to="/login" replace />;
  }

  if (userProfile?.suspended) {
    return (
      <div className="min-h-[65vh] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-xl border border-red-500/40 bg-white/[0.06] backdrop-blur-[15px] p-8 text-center">
          <ShieldAlert className="w-11 h-11 text-red-400 mx-auto mb-4" />
          <h2 className="font-display text-3xl font-bold text-white mb-2">Account Suspended</h2>
          <p className="text-sm text-slate-400 mb-6 leading-relaxed">
            Your DLS ARENA account has been suspended by a platform administrator for violating fair-play rules.
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full py-2.5 px-4 rounded-lg bg-red-600 hover:bg-red-500 text-white text-sm font-semibold transition-colors"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const needsSuperAdmin = requireAdmin || requireSuperAdmin;
  if (needsSuperAdmin && !isSuperAdmin) {
    const isUnverifiedOwner =
      currentUser.email?.toLowerCase() === ROOT_OWNER_EMAIL && !currentUser.emailVerified;

    if (!isUnverifiedOwner) {
      return <Navigate to="/dashboard" replace />;
    }

    async function handleSendVerification() {
      if (!currentUser) return;
      setSendingVerify(true);
      setVerifyMsg('');
      try {
        await sendEmailVerification(currentUser);
        setVerifyMsg('Verification email sent. Open the link in your inbox, then refresh this page.');
      } catch {
        setVerifyMsg('Could not send verification email right now. Please try again in a minute.');
      } finally {
        setSendingVerify(false);
      }
    }

    return (
      <div className="min-h-[65vh] flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-xl border border-white/[0.14] bg-white/[0.06] backdrop-blur-[15px] p-8 text-center space-y-4">
          <h2 className="font-display text-3xl font-bold text-white">Verify Your Email</h2>
          <p className="text-sm text-slate-400 leading-relaxed">
            Click below to verify your email address, open the link in your inbox, then refresh this page to open the Super Admin dashboard.
          </p>
          <button
            type="button"
            disabled={sendingVerify}
            onClick={() => void handleSendVerification()}
            className="w-full py-2.5 px-4 rounded-lg bg-[#F5B82E] hover:brightness-110 text-[#050814] text-sm font-bold disabled:opacity-50"
          >
            {sendingVerify ? 'Sending...' : 'Send Verification Email'}
          </button>
          {verifyMsg && <p className="text-xs text-[#22C55E]">{verifyMsg}</p>}
          <Link
            to="/dashboard"
            className="inline-block px-5 py-2.5 rounded-lg border border-white/[0.14] text-slate-200 hover:border-[#22d3ee]/60 text-sm font-semibold transition-colors"
          >
            Return to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  if (requireOrganizer && !isOrganizer) {
    if (isSuspendedOrganizer) {
      return (
        <div className="min-h-[65vh] flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl border border-amber-500/40 bg-white/[0.06] backdrop-blur-[15px] p-8 text-center space-y-4">
            <ShieldOff className="w-11 h-11 text-amber-400 mx-auto" />
            <h2 className="font-display text-3xl font-bold text-white">
              Organizer Access {organizerRecord?.status === 'revoked' ? 'Revoked' : 'Suspended'}
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              {organizerRecord?.suspendedReason ||
                organizerRecord?.revokedReason ||
                'Your tournament management privileges are currently disabled by the Super Admin. Existing tournament history remains preserved.'}
            </p>
            <Link
              to="/dashboard"
              className="inline-block px-5 py-2.5 rounded-xl btn-glass-primary text-sm font-bold"
            >
              Return to Club Hub
            </Link>
          </div>
        </div>
      );
    }

    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
}
