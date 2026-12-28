import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAuth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getAnalytics, isSupported } from 'firebase/analytics';
import firebaseConfig from '../firebase-applet-config.json';

const appConfig = {
  ...firebaseConfig,
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY || '').trim(),
};

export const isFirebaseConfigured = Boolean(
  appConfig.apiKey && appConfig.projectId && appConfig.appId
);

const app = initializeApp(appConfig);

// Optional Firebase App Check (activates automatically once VITE_FIREBASE_APPCHECK_SITE_KEY is configured)
const appCheckSiteKey = (import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY || '').trim();
if (typeof window !== 'undefined' && appCheckSiteKey) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(appCheckSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    console.warn('Firebase App Check initialization skipped:', err);
  }
}

export const auth = getAuth(app);
export const db = getFirestore(app, appConfig.firestoreDatabaseId);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(errInfo.error || 'Database operation failed.');
}

export function formatFirebaseError(error: unknown, fallback = 'Operation failed.'): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (raw.includes('auth/configuration-not-found') || raw.includes('CONFIGURATION_NOT_FOUND')) {
    return 'Email/Password sign-in is not enabled on this project yet. Use Continue with Google, or enable Email/Password under Authentication → Sign-in method in the Firebase Console.';
  }
  if (raw.includes('auth/operation-not-allowed')) {
    return 'This sign-in method is disabled. Use Continue with Google, or enable Email/Password under Authentication → Sign-in method in the Firebase Console.';
  }
  if (raw.includes('auth/popup-closed-by-user')) {
    return 'Google sign-in popup was closed before completing.';
  }
  // Account-enumeration-safe generic message for credential errors
  if (
    raw.includes('auth/invalid-credential') ||
    raw.includes('auth/wrong-password') ||
    raw.includes('auth/user-not-found') ||
    raw.includes('auth/invalid-email')
  ) {
    return 'Invalid email or password.';
  }
  if (raw.includes('auth/too-many-requests')) {
    return 'Too many attempts detected. Please wait a few minutes before trying again.';
  }
  if (raw.includes('auth/email-already-in-use')) {
    return 'Unable to complete registration with that email. Try signing in or resetting your password.';
  }
  if (raw.includes('the client is offline') || raw.includes('unavailable')) {
    return 'Cloud Firestore is temporarily unreachable. Please check your connection and try again.';
  }
  if (
    raw.toLowerCase().includes('missing or insufficient permissions') ||
    raw.includes('permission-denied')
  ) {
    return 'Permission denied by Firestore rules. Please verify your account permissions or redeploy security rules.';
  }
  return raw || fallback;
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn(
        'Cloud Firestore could not be reached. Please check the database configuration.'
      );
    }
  }
}

void testConnection();

isSupported()
  .then((supported) => {
    if (supported && firebaseConfig.measurementId) {
      getAnalytics(app);
    }
  })
  .catch(() => {
    // Analytics is optional and unsupported in some restricted environments.
  });
