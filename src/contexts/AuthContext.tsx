import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
  type UserCredential,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type {
  AdminInvitation,
  CanonicalRole,
  OrganizerRecord,
  SuperAdminRecord,
  UserProfile,
} from '../types';
import { generatePlayerId } from '../utils/constants';
import {
  isActiveOrganizerSubject,
  isOrganizerSuspended,
  isRootOwnerEmail,
  isSuperAdminSubject,
  type RbacSubject,
} from '../utils/rbac';
import {
  fetchServerTrialStatus,
  notifyServerLogout,
  registerDeviceAttestation,
  type ServerTrialStatus,
} from '../services/securityService';

interface RegisterPayload {
  email: string;
  password: string;
  username: string;
  fullName: string;
  country: string;
}

interface AuthContextValue {
  currentUser: User | null;
  userProfile: UserProfile | null;
  /** Backwards-compatible alias for `isSuperAdmin`. */
  isAdmin: boolean;
  isSuperAdmin: boolean;
  isRootOwner: boolean;
  isOrganizer: boolean;
  isSuspendedOrganizer: boolean;
  canonicalRole: CanonicalRole;
  rbacSubject: RbacSubject | null;
  superAdminRecord: SuperAdminRecord | null;
  organizerRecord: OrganizerRecord | null;
  pendingSuperAdminInvite: AdminInvitation | null;
  pendingOrganizerInvite: AdminInvitation | null;
  unreadCount: number;
  serverTrialStatus: ServerTrialStatus | null;
  loading: boolean;
  register: (data: RegisterPayload) => Promise<User>;
  login: (email: string, password: string) => Promise<UserCredential>;
  loginWithGoogle: () => Promise<UserCredential>;
  logout: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  refreshTrialStatus: () => Promise<ServerTrialStatus | null>;
  sendVerificationEmail: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [superAdminRecord, setSuperAdminRecord] = useState<SuperAdminRecord | null>(null);
  const [organizerRecord, setOrganizerRecord] = useState<OrganizerRecord | null>(null);
  const [pendingSuperAdminInvite, setPendingSuperAdminInvite] = useState<AdminInvitation | null>(null);
  const [pendingOrganizerInvite, setPendingOrganizerInvite] = useState<AdminInvitation | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [serverTrialStatus, setServerTrialStatus] = useState<ServerTrialStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshTrialStatus = async (): Promise<ServerTrialStatus | null> => {
    const status = await fetchServerTrialStatus();
    setServerTrialStatus(status);
    return status;
  };

  useEffect(() => {
    void registerDeviceAttestation();
  }, []);

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;
    let unsubNotifs: (() => void) | null = null;
    let unsubSuperAdmin: (() => void) | null = null;
    let unsubOrganizer: (() => void) | null = null;
    let unsubInvites: (() => void) | null = null;
    let unsubPrefs: (() => void) | null = null;

    const cleanup = () => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }
      if (unsubNotifs) {
        unsubNotifs();
        unsubNotifs = null;
      }
      if (unsubSuperAdmin) {
        unsubSuperAdmin();
        unsubSuperAdmin = null;
      }
      if (unsubOrganizer) {
        unsubOrganizer();
        unsubOrganizer = null;
      }
      if (unsubInvites) {
        unsubInvites();
        unsubInvites = null;
      }
      if (unsubPrefs) {
        unsubPrefs();
        unsubPrefs = null;
      }
    };

    const unsubAuth = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      cleanup();

      if (user) {
        let attemptedBootstrap = false;
        void registerDeviceAttestation().then(() =>
          fetchServerTrialStatus().then((st) => setServerTrialStatus(st))
        );

        unsubProfile = onSnapshot(
          doc(db, 'users', user.uid),
          (snap) => {
            if (snap.exists()) {
              setUserProfile({ ...(snap.data() as UserProfile), uid: snap.id });
              setLoading(false);
              return;
            }

            setUserProfile(null);
            setLoading(false);

            if (!attemptedBootstrap) {
              attemptedBootstrap = true;
              void (async () => {
                try {
                  const fresh = await getDoc(doc(db, 'users', user.uid));
                  if (fresh.exists()) return;
                  const fallbackName = (user.displayName || user.email?.split('@')[0] || 'Player')
                    .trim()
                    .slice(0, 40);
                  const playerId = generatePlayerId('Uganda');
                  const profileData = {
                    uid: user.uid,
                    email: (user.email || '').slice(0, 120),
                    username: fallbackName || 'Player',
                    fullName: (user.displayName || fallbackName || 'Player').slice(0, 80),
                    photoURL: '',
                    country: 'Uganda',
                    playerId,
                    role: 'player' as const,
                    suspended: false,
                    tournamentsPlayed: 0,
                    tournamentsWon: 0,
                    matchesPlayed: 0,
                    wins: 0,
                    losses: 0,
                    draws: 0,
                    totalPoints: 0,
                    subscriptionPlan: 'none' as const,
                    subscriptionStatus: 'none' as const,
                    freeTrialUsed: false,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  };
                  await setDoc(doc(db, 'users', user.uid), profileData);
                  await setDoc(
                    doc(db, 'leaderboard', user.uid),
                    {
                      userId: user.uid,
                      username: profileData.username,
                      photoURL: '',
                      country: 'Uganda',
                      playerId,
                      matchesPlayed: 0,
                      tournamentsPlayed: 0,
                      tournamentsWon: 0,
                      wins: 0,
                      losses: 0,
                      draws: 0,
                      totalPoints: 0,
                      updatedAt: serverTimestamp(),
                    },
                    { merge: true }
                  );
                } catch (err) {
                  console.warn('Could not auto-create missing profile document:', err);
                }
              })();
            }
          },
          (error) => {
            console.error('Profile listener error:', error);
            setLoading(false);
          }
        );

        // Realtime appointed Super Admin status listener
        unsubSuperAdmin = onSnapshot(
          doc(db, 'superAdmins', user.uid),
          (snap) => {
            if (snap.exists()) {
              setSuperAdminRecord({ ...(snap.data() as SuperAdminRecord), uid: snap.id });
            } else {
              setSuperAdminRecord(null);
            }
          },
          () => setSuperAdminRecord(null)
        );

        // Realtime Organizer record listener
        unsubOrganizer = onSnapshot(
          doc(db, 'organizers', user.uid),
          (snap) => {
            if (snap.exists()) {
              setOrganizerRecord({ ...(snap.data() as OrganizerRecord), uid: snap.id });
            } else {
              setOrganizerRecord(null);
            }
          },
          () => setOrganizerRecord(null)
        );

        // Pending invitations addressed to this verified email
        if (user.email) {
          const emailLower = user.email.trim().toLowerCase();
          unsubInvites = onSnapshot(
            query(
              collection(db, 'adminInvitations'),
              where('email', '==', emailLower),
              where('status', '==', 'pending'),
              limit(10)
            ),
            (snap) => {
              const list = snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<AdminInvitation, 'id'>),
              }));
              setPendingSuperAdminInvite(list.find((i) => i.roleType === 'super_admin') || null);
              setPendingOrganizerInvite(list.find((i) => i.roleType === 'organizer') || null);
            },
            () => {
              setPendingSuperAdminInvite(null);
              setPendingOrganizerInvite(null);
            }
          );
        }

        let pushAlertsEnabled = false;
        let initializedNotifs = false;
        const seenNotifIds = new Set<string>();

        unsubPrefs = onSnapshot(
          doc(db, 'notificationPrefs', user.uid),
          (snap) => {
            pushAlertsEnabled = Boolean(snap.exists() && snap.data()?.pushAlerts);
          },
          () => {
            pushAlertsEnabled = false;
          }
        );

        unsubNotifs = onSnapshot(
          query(
            collection(db, 'notifications'),
            where('userId', '==', user.uid),
            where('read', '==', false),
            limit(99)
          ),
          (snap) => {
            setUnreadCount(snap.size);

            if (!initializedNotifs) {
              snap.docs.forEach((d) => seenNotifIds.add(d.id));
              initializedNotifs = true;
              return;
            }

            snap.docChanges().forEach((change) => {
              if (change.type !== 'added' || seenNotifIds.has(change.doc.id)) return;
              seenNotifIds.add(change.doc.id);
              if (
                !pushAlertsEnabled ||
                typeof window === 'undefined' ||
                !('Notification' in window) ||
                Notification.permission !== 'granted'
              ) {
                return;
              }
              const data = change.doc.data() as { title?: string; message?: string };
              try {
                new Notification(data.title || 'DLS ARENA', {
                  body: data.message || 'You have a new tournament alert.',
                  icon: `${import.meta.env.BASE_URL}pwa-192x192.png`,
                  tag: change.doc.id,
                });
              } catch {
                // Ignore browsers that restrict direct Notification constructor
              }
            });
          },
          (error) => {
            console.error('Notifications listener error:', error);
          }
        );
      } else {
        setUserProfile(null);
        setSuperAdminRecord(null);
        setOrganizerRecord(null);
        setPendingSuperAdminInvite(null);
        setPendingOrganizerInvite(null);
        setUnreadCount(0);
        setServerTrialStatus(null);
        setLoading(false);
      }
    });

    return () => {
      unsubAuth();
      cleanup();
    };
  }, []);

  async function register({
    email,
    password,
    username,
    fullName,
    country,
  }: RegisterPayload): Promise<User> {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    const photoURL = '';

    const playerId = generatePlayerId(country);
    const profileData = {
      uid: cred.user.uid,
      email,
      username: username.trim().slice(0, 40),
      fullName: fullName.trim().slice(0, 80),
      photoURL,
      country,
      playerId,
      role: 'player' as const,
      suspended: false,
      tournamentsPlayed: 0,
      tournamentsWon: 0,
      matchesPlayed: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      totalPoints: 0,
      subscriptionPlan: 'none' as const,
      subscriptionStatus: 'none' as const,
      freeTrialUsed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, 'users', cred.user.uid), profileData);
      await setDoc(doc(db, 'leaderboard', cred.user.uid), {
        userId: cred.user.uid,
        username: profileData.username,
        photoURL,
        country,
        playerId,
        matchesPlayed: 0,
        tournamentsPlayed: 0,
        tournamentsWon: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        totalPoints: 0,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${cred.user.uid}`);
    }

    try {
      await sendEmailVerification(cred.user);
    } catch {
      // Non-fatal: user can resend verification email from dashboard
    }

    return cred.user;
  }

  function login(email: string, password: string) {
    return signInWithEmailAndPassword(auth, email, password);
  }

  function loginWithGoogle() {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    return signInWithPopup(auth, provider);
  }

  async function logout() {
    await notifyServerLogout();
    setServerTrialStatus(null);
    return signOut(auth);
  }

  function resetPassword(email: string) {
    return sendPasswordResetEmail(auth, email);
  }

  async function sendVerificationEmail() {
    if (!auth.currentUser) throw new Error('Please sign in first.');
    await sendEmailVerification(auth.currentUser);
  }

  const rbacSubject: RbacSubject | null = currentUser
    ? {
        uid: currentUser.uid,
        email: currentUser.email,
        emailVerified: currentUser.emailVerified,
        userRole: userProfile?.role || 'player',
        userSuspended: Boolean(userProfile?.suspended),
        superAdminRecord,
        organizerRecord,
      }
    : null;

  const isRootOwner = isRootOwnerEmail(currentUser?.email, currentUser?.emailVerified);
  const isSuperAdmin = isSuperAdminSubject(rbacSubject);
  const isSuspendedOrganizer = isOrganizerSuspended(organizerRecord);
  const isOrganizer = isActiveOrganizerSubject(rbacSubject);
  const canonicalRole: CanonicalRole = isSuperAdmin
    ? 'super_admin'
    : isOrganizer
    ? 'organizer'
    : 'player';

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        userProfile,
        isAdmin: isSuperAdmin,
        isSuperAdmin,
        isRootOwner,
        isOrganizer,
        isSuspendedOrganizer,
        canonicalRole,
        rbacSubject,
        superAdminRecord,
        organizerRecord,
        pendingSuperAdminInvite,
        pendingOrganizerInvite,
        unreadCount,
        serverTrialStatus,
        loading,
        register,
        login,
        loginWithGoogle,
        logout,
        resetPassword,
        refreshTrialStatus,
        sendVerificationEmail,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
