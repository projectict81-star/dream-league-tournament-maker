import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

let configProjectId = '';
try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    configProjectId = (parsed.projectId || '').trim();
  }
} catch {
  // Fallback handled below
}
const RAW_PROJECT_ID = (configProjectId || process.env.VITE_FIREBASE_PROJECT_ID || '')
  .trim()
  .replace(/^["']|["']$/g, '');
const FIREBASE_PROJECT_ID = /^[a-z][a-z0-9-]{4,30}$/.test(RAW_PROJECT_ID)
  ? RAW_PROJECT_ID
  : '';

// Server-only signing secret for device cookies and trial grant tickets.
// In production, configure DEVICE_TOKEN_SECRET in Secrets / environment variables.
const DEVICE_TOKEN_SECRET =
  (process.env.DEVICE_TOKEN_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const SIGNAL_HASH_SALT =
  (process.env.DEVICE_SIGNAL_SALT || '').trim() || DEVICE_TOKEN_SECRET;
const PAYMENT_WEBHOOK_SECRET = (process.env.PAYMENT_WEBHOOK_SECRET || '').trim();

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const ADMIN_EMAIL = 'projectict81@gmail.com';
const TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const DEVICE_COOKIE_NAME = 'dls_dev_id';
const MAX_SECURITY_EVENTS = 500;
const REPLAY_WINDOW_MS = 5 * 60 * 1000;

// -------------------- TIMING-SAFE & CRYPTO HELPERS --------------------
function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hmacSign(payload: string, secret = DEVICE_TOKEN_SECRET): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function sha256Hex(value: string, salt = ''): string {
  return crypto.createHash('sha256').update(`${salt}:${value}`).digest('hex');
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function verifySignedCookie(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const value = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!/^dls_dev_[a-f0-9]{32}$/.test(value)) return null;
  const expected = hmacSign(value);
  return safeEqual(sig, expected) ? value : null;
}

function setDeviceCookie(res: Response, deviceId: string) {
  const signed = `${deviceId}.${hmacSign(deviceId)}`;
  // Set cookie compatible with proxied HTTPS iframes and standalone browsers
  res.cookie(DEVICE_COOKIE_NAME, signed, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: 365 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

function signTrialTicket(ticket: {
  uid: string;
  deviceId: string;
  issuedAt: number;
  expiresAt: number;
}): string {
  const encoded = Buffer.from(JSON.stringify(ticket), 'utf8').toString('base64url');
  return `${encoded}.${hmacSign(encoded)}`;
}

// -------------------- DURABLE ATOMIC SECURITY LEDGER --------------------
interface DeviceRegistrationRecord {
  deviceId: string;
  signalHash: string;
  firstSeenAt: string;
  lastSeenAt: string;
  associatedAccountIds: string[];
  firstAccountId: string | null;
  trialActivatedAt: string | null;
  trialExpiresAt: string | null;
  trialStatus: 'unused' | 'active' | 'expired' | 'revoked' | 'pending_review';
  eligibilityStatus: 'eligible' | 'used' | 'blocked_suspicious' | 'review_required';
  previousTrialUsage: number;
  suspiciousAttempts: number;
  riskScore: number;
  registrationHistory: { at: string; event: string; accountId?: string }[];
}

interface TrialReviewRequest {
  reviewId: string;
  userId: string;
  emailMasked: string;
  deviceId: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

interface TransactionClaimRecord {
  txHash: string;
  referenceMasked: string;
  userId: string;
  kind: 'subscription' | 'prize_deposit' | 'donation' | 'webhook';
  amountUgx: number;
  status: 'reserved' | 'confirmed' | 'rejected';
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

interface SecurityEventRecord {
  eventId: string;
  type:
    | 'DEVICE_REGISTERED'
    | 'TRIAL_GRANTED'
    | 'DUPLICATE_TRIAL_ATTEMPT'
    | 'UNVERIFIED_DEVICE_TRIAL_ATTEMPT'
    | 'TRIAL_REVIEW_REQUESTED'
    | 'TRIAL_REVIEW_DECIDED'
    | 'LOGIN_FAILED_LOCKOUT'
    | 'RATE_LIMIT_TRIGGERED'
    | 'DUPLICATE_TX_BLOCKED'
    | 'TX_RESERVED'
    | 'WEBHOOK_INVALID_SIG'
    | 'WEBHOOK_CONFIRMED'
    | 'REPLAY_BLOCKED'
    | 'ADMIN_SECURITY_READ'
    | 'USER_LOGOUT';
  severity: 'info' | 'warning' | 'high';
  actorUid?: string;
  deviceId?: string;
  detail: string;
  createdAt: string;
}

interface SecurityLedger {
  version: number;
  devices: Record<string, DeviceRegistrationRecord>;
  signalToDevice: Record<string, string>;
  accountToTrialDevice: Record<string, string>;
  trialReviews: Record<string, TrialReviewRequest>;
  txClaims: Record<string, TransactionClaimRecord>;
  idempotencyKeys: Record<string, { createdAt: string; result: unknown }>;
  events: SecurityEventRecord[];
}

const LEDGER_DIR = path.resolve(__dirname, 'data');
const LEDGER_FILE = path.resolve(LEDGER_DIR, 'security-ledger.json');

function createEmptyLedger(): SecurityLedger {
  return {
    version: 1,
    devices: {},
    signalToDevice: {},
    accountToTrialDevice: {},
    trialReviews: {},
    txClaims: {},
    idempotencyKeys: {},
    events: [],
  };
}

let cachedLedger: SecurityLedger | null = null;
let ledgerLock: Promise<unknown> = Promise.resolve();

function loadLedgerSync(): SecurityLedger {
  if (cachedLedger) return cachedLedger;
  try {
    if (fs.existsSync(LEDGER_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf8')) as Partial<SecurityLedger>;
      cachedLedger = {
        ...createEmptyLedger(),
        ...parsed,
        devices: parsed.devices || {},
        signalToDevice: parsed.signalToDevice || {},
        accountToTrialDevice: parsed.accountToTrialDevice || {},
        trialReviews: parsed.trialReviews || {},
        txClaims: parsed.txClaims || {},
        idempotencyKeys: parsed.idempotencyKeys || {},
        events: Array.isArray(parsed.events) ? parsed.events.slice(-MAX_SECURITY_EVENTS) : [],
      };
      return cachedLedger;
    }
  } catch (err) {
    console.error('Could not load security ledger, initializing fresh store:', err);
  }
  cachedLedger = createEmptyLedger();
  return cachedLedger;
}

function saveLedgerSync(ledger: SecurityLedger): void {
  fs.mkdirSync(LEDGER_DIR, { recursive: true, mode: 0o700 });
  const tmpFile = `${LEDGER_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(ledger, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, LEDGER_FILE);
  cachedLedger = ledger;
}

async function withLedger<T>(fn: (ledger: SecurityLedger) => T | Promise<T>, mutate = false): Promise<T> {
  const run = async () => {
    const ledger = loadLedgerSync();
    const result = await fn(ledger);
    if (mutate) {
      if (ledger.events.length > MAX_SECURITY_EVENTS) {
        ledger.events = ledger.events.slice(-MAX_SECURITY_EVENTS);
      }
      saveLedgerSync(ledger);
    }
    return result;
  };
  const next = ledgerLock.then(run, run);
  ledgerLock = next.catch(() => {});
  return next;
}

function appendSecurityEvent(
  ledger: SecurityLedger,
  event: Omit<SecurityEventRecord, 'eventId' | 'createdAt'>
): void {
  ledger.events.push({
    ...event,
    eventId: `evt_${crypto.randomBytes(8).toString('hex')}`,
    createdAt: new Date().toISOString(),
  });
  if (ledger.events.length > MAX_SECURITY_EVENTS) {
    ledger.events = ledger.events.slice(-MAX_SECURITY_EVENTS);
  }
}

function maskEmail(email: string): string {
  const clean = email.trim().toLowerCase();
  const [local, domain] = clean.split('@');
  if (!local || !domain) return '***';
  const visible = local.length <= 2 ? local[0] || '*' : `${local.slice(0, 2)}***`;
  return `${visible}@${domain}`;
}

function maskReference(ref: string): string {
  if (ref.length <= 6) return '***';
  return `${ref.slice(0, 3)}***${ref.slice(-3)}`;
}

// Privacy-conscious device signal hashing: accepts only coarse non-invasive attributes
// and stores only a salted SHA-256 hash (never raw signals, IP, or PII).
function computeDeviceSignalHash(rawSignals: unknown): string | null {
  if (!rawSignals || typeof rawSignals !== 'object') return null;
  const s = rawSignals as Record<string, unknown>;
  const safeStr = (v: unknown, max = 64) =>
    typeof v === 'string' ? v.replace(/[^\x20-\x7E]/g, '').trim().toLowerCase().slice(0, max) : '';
  const safeNum = (v: unknown, max = 100000) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0;

  const platform = safeStr(s.platform, 40);
  const timezone = safeStr(s.timezone, 50);
  const language = safeStr(s.language, 20);
  const screenBucket = safeStr(s.screenBucket, 24);
  const colorDepth = safeNum(s.colorDepth, 64);
  const cores = safeNum(s.cores, 256);
  const touchPoints = safeNum(s.touchPoints, 20);
  const gpuHash = safeStr(s.gpuHash, 64);

  if (!platform && !timezone && !screenBucket) return null;
  const canonical = [
    `p=${platform}`,
    `tz=${timezone}`,
    `lang=${language}`,
    `scr=${screenBucket}`,
    `cd=${colorDepth}`,
    `cpu=${cores}`,
    `tp=${touchPoints}`,
    `gpu=${gpuHash}`,
  ].join('|');

  return sha256Hex(canonical, SIGNAL_HASH_SALT);
}

// -------------------- RATE LIMITING & BRUTE-FORCE PROTECTION --------------------
interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();
const loginFailures = new Map<string, { count: number; lockUntil: number; lastAttempt: number }>();
const usedNonces = new Map<string, number>();

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateBuckets) {
    if (now >= v.resetAt) rateBuckets.delete(k);
  }
  for (const [k, v] of loginFailures) {
    if (now >= v.lockUntil && now - v.lastAttempt > 60 * 60 * 1000) {
      loginFailures.delete(k);
    }
  }
  for (const [k, expiresAt] of usedNonces) {
    if (now >= expiresAt) usedNonces.delete(k);
  }
}, 5 * 60 * 1000).unref();

function getClientKey(req: Request): string {
  // Never store raw IP in persistent ledger; hash it for transient in-memory rate limits
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const raw = fwd || req.socket.remoteAddress || 'unknown';
  return sha256Hex(raw, 'ratelimit').slice(0, 20);
}

function checkRateLimit(bucketKey: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const existing = rateBuckets.get(bucketKey);
  if (!existing || now >= existing.resetAt) {
    rateBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= maxRequests) return false;
  existing.count += 1;
  return true;
}

function makeRateLimiter(prefix: string, maxRequests: number, windowMs: number, byUser = false) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = (req as Request & { verifiedUser?: VerifiedUser }).verifiedUser;
    const identity = byUser && user ? `u:${user.uid}` : `ip:${getClientKey(req)}`;
    if (!checkRateLimit(`${prefix}:${identity}`, maxRequests, windowMs)) {
      void withLedger(
        (ledger) =>
          appendSecurityEvent(ledger, {
            type: 'RATE_LIMIT_TRIGGERED',
            severity: 'warning',
            actorUid: user?.uid,
            detail: `Rate limit hit on ${prefix}.`,
          }),
        true
      ).catch(() => {});
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
      });
      return;
    }
    next();
  };
}

function verifyReplayGuard(req: Request): { ok: boolean; error?: string } {
  const tsHeader = req.headers['x-request-timestamp'];
  const nonceHeader = req.headers['x-request-nonce'];
  if (!tsHeader && !nonceHeader) return { ok: true }; // Optional for legacy calls
  const ts = Number(tsHeader);
  const nonce = typeof nonceHeader === 'string' ? nonceHeader.trim() : '';
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > REPLAY_WINDOW_MS) {
    return { ok: false, error: 'Request timestamp expired. Please retry.' };
  }
  if (!/^[a-zA-Z0-9_-]{12,80}$/.test(nonce)) {
    return { ok: false, error: 'Invalid request nonce.' };
  }
  if (usedNonces.has(nonce)) {
    return { ok: false, error: 'Duplicate request detected.' };
  }
  usedNonces.set(nonce, Date.now() + REPLAY_WINDOW_MS);
  return { ok: true };
}

// -------------------- FIREBASE ID TOKEN VERIFICATION (ZERO-SECRET) --------------------
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    { signal: AbortSignal.timeout(8000) }
  );
  if (!resp.ok) {
    throw new Error('Could not fetch authentication certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = Date.now() + Math.max(60, maxAgeSec) * 1000;
  return cachedCerts;
}

function decodeBase64Url(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  signInProvider: string;
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedUser | null> {
  try {
    if (!FIREBASE_PROJECT_ID) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, signatureB64] = parts;

    const header = JSON.parse(decodeBase64Url(headerB64).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const certs = await getGooglePublicCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const validSig = verifier.verify(cert, decodeBase64Url(signatureB64));
    if (!validSig) return null;

    const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8')) as {
      aud?: string;
      iss?: string;
      exp?: number;
      iat?: number;
      auth_time?: number;
      sub?: string;
      email?: string;
      email_verified?: boolean;
      firebase?: { sign_in_provider?: string };
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) return null;
    if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 60) return null;
    if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email.toLowerCase() : '',
      emailVerified: payload.email_verified === true,
      signInProvider: payload.firebase?.sign_in_provider || 'unknown',
    };
  } catch {
    return null;
  }
}

async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in and try again.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token || token.length > 4096) {
    res.status(401).json({ error: 'Missing or invalid authentication token.' });
    return;
  }
  const user = await verifyFirebaseIdToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
    return;
  }
  (req as Request & { verifiedUser?: VerifiedUser }).verifiedUser = user;
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const user = (req as Request & { verifiedUser?: VerifiedUser }).verifiedUser;
  if (!user || user.email !== ADMIN_EMAIL || !user.emailVerified) {
    res.status(403).json({ error: 'Administrator access required.' });
    return;
  }
  next();
}

// -------------------- HELPERS --------------------
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB max decoded image size

function sanitizeName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60) || fallback;
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen);
}

function clampScore(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < 0 || rounded > 99) return null;
  return rounded;
}

function isDataUrlOrRawBase64(input: string): { mimeType: string; data: string } | null {
  const trimmed = input.trim();
  const dataUrlMatch = trimmed.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (dataUrlMatch) {
    return {
      mimeType: dataUrlMatch[1].toLowerCase(),
      data: dataUrlMatch[2].replace(/\s+/g, ''),
    };
  }
  if (/^[A-Za-z0-9+/=\s]+$/.test(trimmed)) {
    return {
      mimeType: '',
      data: trimmed.replace(/\s+/g, ''),
    };
  }
  return null;
}

function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>();
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (appUrl) origins.add(appUrl);
  const extra = (process.env.ALLOWED_ORIGINS || '').split(',');
  for (const item of extra) {
    const clean = item.trim().replace(/\/+$/, '');
    if (clean.startsWith('https://') || clean.startsWith('http://localhost')) {
      origins.add(clean);
    }
  }
  if (!IS_PROD) {
    origins.add(`http://localhost:${PORT}`);
    origins.add(`http://127.0.0.1:${PORT}`);
  }
  return origins;
}

interface ExtractedScoreResult {
  foundScore: boolean;
  player1Score: number | null;
  player2Score: number | null;
  penaltyDetected: boolean;
  penaltyWinnerSlot: 'player1' | 'player2' | 'unknown';
  confidence: 'high' | 'medium' | 'low';
  summary: string;
}

// -------------------- EXPRESS APP --------------------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const allowedOrigins = getAllowedOrigins();

// Hardened HTTP headers (iframe-safe for AI Studio preview; no X-Frame-Options)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (IS_PROD) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; " +
      "base-uri 'self'; " +
      "object-src 'none'; " +
      "img-src 'self' data: blob: https:; " +
      "font-src 'self' data: https://fonts.gstatic.com; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://www.google.com https://www.gstatic.com https://www.recaptcha.net; " +
      "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.google-analytics.com https://www.google.com https://www.recaptcha.net wss://*.firebaseio.com; " +
      "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://www.google.com https://www.recaptcha.net;"
  );

  // Strict CORS check for API requests (never wildcard on authenticated routes)
  const origin = req.headers.origin;
  if (origin && req.path.startsWith('/api/')) {
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    let isSameHost = false;
    try {
      isSameHost = Boolean(reqHost && new URL(origin).host === reqHost);
    } catch {
      isSameHost = false;
    }
    if (isSameHost || allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Request-Timestamp, X-Request-Nonce, X-Idempotency-Key'
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    } else if (req.method === 'OPTIONS') {
      res.status(403).json({ error: 'Cross-origin request denied.' });
      return;
    } else {
      res.status(403).json({ error: 'Cross-origin request denied.' });
      return;
    }
  }
  if (req.method === 'OPTIONS' && req.path.startsWith('/api/')) {
    res.status(204).end();
    return;
  }
  next();
});

// Default tight JSON body limit for API routes (image route overrides with 8mb)
app.use('/api', (req, res, next) => {
  if (req.path === '/extract-score' || req.path === '/payments/webhook') {
    next();
    return;
  }
  express.json({ limit: '32kb' })(req, res, next);
});

app.use('/api', makeRateLimiter('api_global', 120, 60 * 1000));

// -------------------- AUTH BRUTE-FORCE PROTECTION --------------------
function emailBucketKey(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  const clean = email.trim().toLowerCase();
  if (!clean || clean.length > 120 || !clean.includes('@')) return null;
  return sha256Hex(clean, 'login-guard').slice(0, 24);
}

app.post('/api/auth/check-attempt', makeRateLimiter('auth_check', 40, 15 * 60 * 1000), (req, res) => {
  const key = emailBucketKey((req.body as Record<string, unknown>)?.email);
  if (!key) {
    res.json({ allowed: true, retryAfterSeconds: 0 });
    return;
  }
  const entry = loginFailures.get(key);
  const now = Date.now();
  if (entry && entry.lockUntil > now) {
    const retryAfterSeconds = Math.ceil((entry.lockUntil - now) / 1000);
    res.status(429).json({
      allowed: false,
      retryAfterSeconds,
      error: `Too many failed sign-in attempts. Please wait ${Math.ceil(retryAfterSeconds / 60)} minute(s) before trying again.`,
    });
    return;
  }
  res.json({ allowed: true, retryAfterSeconds: 0 });
});

app.post('/api/auth/record-failure', makeRateLimiter('auth_fail', 40, 15 * 60 * 1000), async (req, res) => {
  const key = emailBucketKey((req.body as Record<string, unknown>)?.email);
  if (!key) {
    res.json({ locked: false });
    return;
  }
  const now = Date.now();
  const prev = loginFailures.get(key);
  const count = prev && now - prev.lastAttempt < 30 * 60 * 1000 ? prev.count + 1 : 1;
  let lockUntil = 0;
  if (count >= 5) {
    // Progressive temporary cooldown (never permanent lock purely on shared IP)
    const minutes = count >= 10 ? 30 : 15;
    lockUntil = now + minutes * 60 * 1000;
    await withLedger(
      (ledger) =>
        appendSecurityEvent(ledger, {
          type: 'LOGIN_FAILED_LOCKOUT',
          severity: 'warning',
          detail: `Temporary ${minutes}-minute login cooldown triggered after ${count} failed attempts.`,
        }),
      true
    );
  }
  loginFailures.set(key, { count, lockUntil, lastAttempt: now });
  res.json({
    locked: lockUntil > now,
    retryAfterSeconds: lockUntil > now ? Math.ceil((lockUntil - now) / 1000) : 0,
  });
});

app.post('/api/auth/record-success', makeRateLimiter('auth_ok', 40, 15 * 60 * 1000), (req, res) => {
  const key = emailBucketKey((req.body as Record<string, unknown>)?.email);
  if (key) loginFailures.delete(key);
  res.json({ ok: true });
});

app.post('/api/auth/logout', requireAuth, async (req, res) => {
  const user = (req as Request & { verifiedUser?: VerifiedUser }).verifiedUser;
  await withLedger(
    (ledger) =>
      appendSecurityEvent(ledger, {
        type: 'USER_LOGOUT',
        severity: 'info',
        actorUid: user?.uid,
        detail: 'User signed out and closed active session.',
      }),
    true
  );
  res.json({ ok: true });
});

// -------------------- DEVICE REGISTRATION & ONE-DEVICE ONE-FREE-TRIAL --------------------
app.post('/api/device/register', makeRateLimiter('device_reg', 30, 60 * 60 * 1000), async (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const existingCookieId = verifySignedCookie(cookies[DEVICE_COOKIE_NAME]);
  const signalHash = computeDeviceSignalHash((req.body as Record<string, unknown>)?.signals);

  if (!existingCookieId && !signalHash) {
    res.status(400).json({
      verified: false,
      error: 'Device verification signals are required to register this device.',
    });
    return;
  }

  const result = await withLedger((ledger) => {
    const nowIso = new Date().toISOString();
    let deviceId = existingCookieId;

    // Cross-browser / cleared-cookie recovery: link back to original device record
    if (!deviceId && signalHash && ledger.signalToDevice[signalHash]) {
      deviceId = ledger.signalToDevice[signalHash];
    }

    if (!deviceId || !ledger.devices[deviceId]) {
      deviceId = deviceId || `dls_dev_${crypto.randomBytes(16).toString('hex')}`;
      ledger.devices[deviceId] = {
        deviceId,
        signalHash: signalHash || '',
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        associatedAccountIds: [],
        firstAccountId: null,
        trialActivatedAt: null,
        trialExpiresAt: null,
        trialStatus: 'unused',
        eligibilityStatus: 'eligible',
        previousTrialUsage: 0,
        suspiciousAttempts: 0,
        riskScore: 0,
        registrationHistory: [{ at: nowIso, event: 'DEVICE_REGISTERED' }],
      };
      appendSecurityEvent(ledger, {
        type: 'DEVICE_REGISTERED',
        severity: 'info',
        deviceId,
        detail: 'New device registered with privacy-preserving attestation.',
      });
    } else {
      const rec = ledger.devices[deviceId];
      rec.lastSeenAt = nowIso;
      if (signalHash && !rec.signalHash) rec.signalHash = signalHash;
    }

    if (signalHash && !ledger.signalToDevice[signalHash]) {
      ledger.signalToDevice[signalHash] = deviceId;
    }

    const rec = ledger.devices[deviceId];
    return {
      deviceId,
      eligibilityStatus: rec.eligibilityStatus,
      trialStatus: rec.trialStatus,
      previousTrialUsage: rec.previousTrialUsage,
    };
  }, true);

  setDeviceCookie(res, result.deviceId);
  res.json({
    verified: true,
    deviceId: result.deviceId,
    eligibilityStatus: result.eligibilityStatus,
    trialStatus: result.trialStatus,
    previousTrialUsage: result.previousTrialUsage,
  });
});

app.get('/api/trial/status', requireAuth, async (req, res) => {
  const user = (req as Request & { verifiedUser?: VerifiedUser }).verifiedUser!;
  const cookies = parseCookies(req.headers.cookie);
  const cookieDeviceId = verifySignedCookie(cookies[DEVICE_COOKIE_NAME]);
  const signalHeader = req.headers['x-device-signal'];
  let signalHash: string | null = null;
  if (typeof signalHeader === 'string' && signalHeader.length <= 1024) {
    try {
      signalHash = computeDeviceSignalHash(JSON.parse(signalHeader));
    } catch {
      signalHash = null;
    }
  }

  const state = await withLedger((ledger) => {
    const accountDeviceId = ledger.accountToTrialDevice[user.uid];
    const matchedDeviceId =
      accountDeviceId ||
      cookieDeviceId ||
      (signalHash ? ledger.signalToDevice[signalHash] : undefined) ||
      null;

    if (user.email === ADMIN_EMAIL && user.emailVerified) {
      return {
        status: 'admin' as const,
        eligible: false,
        expiresAt: null,
        trialTicket: null,
        deviceId: matchedDeviceId,
        reason: 'Admin accounts already have full access.',
      };
    }

    const pendingReview = Object.values(ledger.trialReviews).find(
      (r) => r.userId === user.uid && r.status === 'pending'
    );

    if (accountDeviceId && ledger.devices[accountDeviceId]) {
      const rec = ledger.devices[accountDeviceId];
      const expiresMs = rec.trialExpiresAt ? Date.parse(rec.trialExpiresAt) : 0;
      const isActive = rec.trialStatus === 'active' && expiresMs > Date.now();
      return {
        status: isActive ? ('active' as const) : ('expired' as const),
        eligible: false,
        trialActivatedAt: rec.trialActivatedAt,
        expiresAt: rec.trialExpiresAt,
        trialTicket: isActive
          ? signTrialTicket({
              uid: user.uid,
              deviceId: rec.deviceId,
              issuedAt: rec.trialActivatedAt ? Date.parse(rec.trialActivatedAt) : Date.now(),
              expiresAt: expiresMs,
            })
          : null,
        deviceId: rec.deviceId,
        reason: isActive
          ? 'Your 7-day Starter Free Week is active.'
          : 'Your one-time 7-day Starter Free Week has ended.',
      };
    }

    if (matchedDeviceId && ledger.devices[matchedDeviceId]) {
      const rec = ledger.devices[matchedDeviceId];
      if (rec.previousTrialUsage > 0) {
        return {
          status: 'used_on_device' as const,
          eligible: false,
          trialActivatedAt: rec.trialActivatedAt,
          expiresAt: null,
          trialTicket: null,
          deviceId: rec.deviceId,
          reason:
            'A 7-day free trial has already been used on this device. Subscribe with a Weekly or Monthly Pass to continue.',
        };
      }
    }

    if (pendingReview) {
      return {
        status: 'pending_review' as const,
        eligible: false,
        trialActivatedAt: null,
        expiresAt: null,
        trialTicket: null,
        deviceId: matchedDeviceId,
        reason: 'Your free-trial verification request is awaiting admin review.',
      };
    }

    if (!cookieDeviceId && !signalHash) {
      return {
        status: 'verification_required' as const,
        eligible: false,
        trialActivatedAt: null,
        expiresAt: null,
        trialTicket: null,
        deviceId: null,
        reason: 'Device verification is required before activating a free trial.',
      };
    }

    return {
      status: 'eligible' as const,
      eligible: true,
      trialActivatedAt: null,
      expiresAt: null,
      trialTicket: null,
      deviceId: matchedDeviceId,
      reason: 'This device is eligible for one 7-day Starter Free Week.',
    };
  });

  res.setHeader('Cache-Control', 'no-store');
  res.json(state);
});

app.post(
  '/api/trial/claim',
  requireAuth,
  makeRateLimiter('trial_claim_uid', 8, 60 * 60 * 1000, true),
  async (req, res) => {
    const replay = verifyReplayGuard(req);
    if (!replay.ok) {
      res.status(409).json({ error: replay.error });
      return;
    }

    const user = (req as Request & { verifiedUser?: VerifiedUser }).verifiedUser!;
    if (user.email === ADMIN_EMAIL && user.emailVerified) {
      res.status(400).json({ error: 'Admin accounts already have full access.' });
      return;
    }
    if (!user.emailVerified && user.signInProvider === 'password') {
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Please verify your email address before activating your 7-day free trial.',
      });
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const cookieDeviceId = verifySignedCookie(cookies[DEVICE_COOKIE_NAME]);
    const signalHash = computeDeviceSignalHash((req.body as Record<string, unknown>)?.signals);

    // Never grant a trial if device identity cannot be verified
    if (!cookieDeviceId && !signalHash) {
      await withLedger(
        (ledger) =>
          appendSecurityEvent(ledger, {
            type: 'UNVERIFIED_DEVICE_TRIAL_ATTEMPT',
            severity: 'warning',
            actorUid: user.uid,
            detail: 'Free trial claim blocked because device identity could not be verified.',
          }),
        true
      );
      res.status(403).json({
        code: 'DEVICE_VERIFICATION_REQUIRED',
        error:
          'We could not verify this device automatically. Request a quick admin verification below to continue.',
      });
      return;
    }

    const outcome = await withLedger((ledger) => {
      const now = Date.now();
      const nowIso = new Date(now).toISOString();

      // 1. Account already claimed a trial previously
      if (ledger.accountToTrialDevice[user.uid]) {
        const existingDev = ledger.devices[ledger.accountToTrialDevice[user.uid]];
        appendSecurityEvent(ledger, {
          type: 'DUPLICATE_TRIAL_ATTEMPT',
          severity: 'warning',
          actorUid: user.uid,
          deviceId: existingDev?.deviceId,
          detail: 'Account attempted to claim a second free trial.',
        });
        return {
          statusCode: 403,
          body: {
            code: 'ACCOUNT_TRIAL_ALREADY_USED',
            error: 'This account has already used its one-time 7-day Starter Free Week.',
          },
        };
      }

      // 2. Match existing device by signed cookie OR privacy-preserving cross-browser signal hash
      const signalDeviceId = signalHash ? ledger.signalToDevice[signalHash] : undefined;
      const cookieDevice = cookieDeviceId ? ledger.devices[cookieDeviceId] : undefined;
      const signalDevice = signalDeviceId ? ledger.devices[signalDeviceId] : undefined;

      // Check BOTH records — if either already used a trial, block atomically!
      const usedDevice =
        cookieDevice && cookieDevice.previousTrialUsage > 0
          ? cookieDevice
          : signalDevice && signalDevice.previousTrialUsage > 0
            ? signalDevice
            : null;

      if (usedDevice) {
        usedDevice.suspiciousAttempts += 1;
        usedDevice.riskScore = Math.min(100, usedDevice.riskScore + 25);
        usedDevice.lastSeenAt = nowIso;
        if (!usedDevice.associatedAccountIds.includes(user.uid)) {
          usedDevice.associatedAccountIds.push(user.uid);
        }
        usedDevice.registrationHistory.push({
          at: nowIso,
          event: 'DUPLICATE_TRIAL_BLOCKED',
          accountId: user.uid,
        });
        if (signalHash && !ledger.signalToDevice[signalHash]) {
          ledger.signalToDevice[signalHash] = usedDevice.deviceId;
        }
        appendSecurityEvent(ledger, {
          type: 'DUPLICATE_TRIAL_ATTEMPT',
          severity: 'high',
          actorUid: user.uid,
          deviceId: usedDevice.deviceId,
          detail:
            'Blocked duplicate free-trial claim from a device that already used its 7-day trial.',
        });
        return {
          statusCode: 403,
          deviceId: usedDevice.deviceId,
          body: {
            code: 'DEVICE_TRIAL_ALREADY_USED',
            error:
              'A 7-day free trial has already been used on this device. Creating another account or clearing cookies does not reset the trial. Choose a Weekly or Monthly Pass to continue.',
          },
        };
      }

      // 3. Grant the one-time 7-day trial atomically
      const resolvedDeviceId =
        cookieDevice?.deviceId ||
        signalDevice?.deviceId ||
        cookieDeviceId ||
        `dls_dev_${crypto.randomBytes(16).toString('hex')}`;
      const expiresMs = now + TRIAL_DURATION_MS;
      const expiresIso = new Date(expiresMs).toISOString();

      const device: DeviceRegistrationRecord = ledger.devices[resolvedDeviceId] || {
        deviceId: resolvedDeviceId,
        signalHash: signalHash || '',
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        associatedAccountIds: [],
        firstAccountId: user.uid,
        trialActivatedAt: null,
        trialExpiresAt: null,
        trialStatus: 'unused',
        eligibilityStatus: 'eligible',
        previousTrialUsage: 0,
        suspiciousAttempts: 0,
        riskScore: 0,
        registrationHistory: [],
      };

      device.lastSeenAt = nowIso;
      if (signalHash && !device.signalHash) device.signalHash = signalHash;
      if (!device.firstAccountId) device.firstAccountId = user.uid;
      if (!device.associatedAccountIds.includes(user.uid)) {
        device.associatedAccountIds.push(user.uid);
      }
      device.trialActivatedAt = nowIso;
      device.trialExpiresAt = expiresIso;
      device.trialStatus = 'active';
      device.eligibilityStatus = 'used';
      device.previousTrialUsage = 1;
      device.registrationHistory.push({
        at: nowIso,
        event: 'TRIAL_GRANTED',
        accountId: user.uid,
      });

      ledger.devices[resolvedDeviceId] = device;
      if (signalHash) ledger.signalToDevice[signalHash] = resolvedDeviceId;
      ledger.accountToTrialDevice[user.uid] = resolvedDeviceId;

      const trialTicket = signTrialTicket({
        uid: user.uid,
        deviceId: resolvedDeviceId,
        issuedAt: now,
        expiresAt: expiresMs,
      });

      appendSecurityEvent(ledger, {
        type: 'TRIAL_GRANTED',
        severity: 'info',
        actorUid: user.uid,
        deviceId: resolvedDeviceId,
        detail: '7-day free trial granted atomically after device verification.',
      });

      return {
        statusCode: 200,
        deviceId: resolvedDeviceId,
        body: {
          ok: true,
          status: 'active',
          deviceId: resolvedDeviceId,
          trialActivatedAt: nowIso,
          expiresAt: expiresIso,
          trialTicket,
        },
      };
    }, true);

    if (outcome.deviceId) {
      setDeviceCookie(res, outcome.deviceId);
    }
    res.status(outcome.statusCode).json(outcome.body);
  }
);

app.post(
  '/api/trial/request-review',
  requireAuth,
  makeRateLimiter('trial_review_uid', 5, 24 * 60 * 60 * 1000, true),
  async (req, res) => {
    const user = (req as Request & { verifiedUser?: VerifiedUser }).verifiedUser!;
    const reason = sanitizeText((req.body as Record<string, unknown>)?.reason, 400);
    if (reason.length < 10) {
      res.status(400).json({ error: 'Please explain briefly why your device could not be verified.' });
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const deviceId = verifySignedCookie(cookies[DEVICE_COOKIE_NAME]) || 'unverified';

    const review = await withLedger((ledger) => {
      const existing = Object.values(ledger.trialReviews).find(
        (r) => r.userId === user.uid && r.status === 'pending'
      );
      if (existing) return existing;
      const reviewId = `rev_${crypto.randomBytes(8).toString('hex')}`;
      const record: TrialReviewRequest = {
        reviewId,
        userId: user.uid,
        emailMasked: maskEmail(user.email),
        deviceId,
        reason,
        status: 'pending',
        adminNote: '',
        reviewedBy: null,
        reviewedAt: null,
        createdAt: new Date().toISOString(),
      };
      ledger.trialReviews[reviewId] = record;
      appendSecurityEvent(ledger, {
        type: 'TRIAL_REVIEW_REQUESTED',
        severity: 'info',
        actorUid: user.uid,
        deviceId,
        detail: 'Player requested manual free-trial device verification.',
      });
      return record;
    }, true);

    res.json({ ok: true, reviewId: review.reviewId, status: review.status });
  }
);

// -------------------- FINANCIAL TRANSACTION IDEMPOTENCY & WEBHOOKS --------------------
app.post(
  '/api/payments/reserve-reference',
  requireAuth,
  makeRateLimiter('tx_reserve', 20, 60 * 60 * 1000, true),
  async (req, res) => {
    const replay = verifyReplayGuard(req);
    if (!replay.ok) {
      res.status(409).json({ error: replay.error });
      return;
    }

    const user = (req as Request & { verifiedUser?: VerifiedUser }).verifiedUser!;
    const body = (req.body || {}) as Record<string, unknown>;
    const rawTxId = typeof body.transactionId === 'string' ? body.transactionId.replace(/\s+/g, '').toUpperCase().trim() : '';
    const kind = body.kind;
    const amountUgx = typeof body.amountUgx === 'number' && Number.isFinite(body.amountUgx) ? Math.round(body.amountUgx) : 0;
    const idempotencyKey =
      sanitizeText(req.headers['x-idempotency-key'] || body.idempotencyKey, 80) ||
      `auto_${sha256Hex(`${user.uid}:${rawTxId}`).slice(0, 20)}`;

    if (!/^[A-Z0-9_-]{4,40}$/.test(rawTxId)) {
      res.status(400).json({ error: 'Invalid transaction reference format.' });
      return;
    }
    if (kind !== 'subscription' && kind !== 'prize_deposit' && kind !== 'donation') {
      res.status(400).json({ error: 'Invalid payment type.' });
      return;
    }
    if (amountUgx < 500 || amountUgx > 5000000) {
      res.status(400).json({ error: 'Payment amount is out of allowed bounds.' });
      return;
    }

    const txHash = sha256Hex(rawTxId, 'mtn-tx-global');
    const outcome = await withLedger((ledger) => {
      if (ledger.idempotencyKeys[idempotencyKey]) {
        return {
          statusCode: 200,
          body: ledger.idempotencyKeys[idempotencyKey].result,
        };
      }

      const existing = ledger.txClaims[txHash];
      if (existing && existing.status !== 'rejected') {
        appendSecurityEvent(ledger, {
          type: 'DUPLICATE_TX_BLOCKED',
          severity: 'high',
          actorUid: user.uid,
          detail: `Blocked duplicate payment transaction reference (${maskReference(rawTxId)}).`,
        });
        return {
          statusCode: 409,
          body: {
            code: 'DUPLICATE_TRANSACTION',
            error: 'This transaction reference has already been submitted and cannot be reused.',
          },
        };
      }

      const nowIso = new Date().toISOString();
      ledger.txClaims[txHash] = {
        txHash,
        referenceMasked: maskReference(rawTxId),
        userId: user.uid,
        kind,
        amountUgx,
        status: 'reserved',
        idempotencyKey,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const result = { ok: true, txHash, status: 'reserved', idempotencyKey };
      ledger.idempotencyKeys[idempotencyKey] = { createdAt: nowIso, result };
      appendSecurityEvent(ledger, {
        type: 'TX_RESERVED',
        severity: 'info',
        actorUid: user.uid,
        detail: `Payment reference ${maskReference(rawTxId)} reserved (${kind}, UGX ${amountUgx}).`,
      });
      return { statusCode: 200, body: result };
    }, true);

    res.status(outcome.statusCode).json(outcome.body);
  }
);

app.post(
  '/api/payments/webhook',
  express.raw({ type: 'application/json', limit: '64kb' }),
  makeRateLimiter('tx_webhook', 60, 60 * 1000),
  async (req, res) => {
    if (!PAYMENT_WEBHOOK_SECRET) {
      res.status(503).json({
        error: 'Automated payment webhook verification is not configured on this server.',
      });
      return;
    }

    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const sigHeader = String(req.headers['x-webhook-signature'] || '').trim();
    const tsHeader = String(req.headers['x-webhook-timestamp'] || '').trim();
    const tsMs = Number(tsHeader);

    if (!rawBody || !sigHeader || !Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > REPLAY_WINDOW_MS) {
      await withLedger(
        (ledger) =>
          appendSecurityEvent(ledger, {
            type: 'REPLAY_BLOCKED',
            severity: 'high',
            detail: 'Rejected payment webhook with missing signature or expired timestamp.',
          }),
        true
      );
      res.status(401).json({ error: 'Invalid webhook headers.' });
      return;
    }

    const expectedSig = hmacSign(`${tsHeader}.${rawBody}`, PAYMENT_WEBHOOK_SECRET);
    if (!safeEqual(sigHeader, expectedSig)) {
      await withLedger(
        (ledger) =>
          appendSecurityEvent(ledger, {
            type: 'WEBHOOK_INVALID_SIG',
            severity: 'high',
            detail: 'Rejected payment webhook with invalid HMAC signature.',
          }),
        true
      );
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    let payload: { reference?: string; amountUgx?: number; status?: string; eventId?: string };
    try {
      payload = JSON.parse(rawBody) as typeof payload;
    } catch {
      res.status(400).json({ error: 'Malformed webhook JSON.' });
      return;
    }

    const ref = sanitizeText(payload.reference, 40).toUpperCase();
    const eventId = sanitizeText(payload.eventId, 80);
    if (!ref || !eventId) {
      res.status(400).json({ error: 'Missing required webhook fields.' });
      return;
    }

    const txHash = sha256Hex(ref, 'mtn-tx-global');
    const result = await withLedger((ledger) => {
      const idemKey = `wh_${eventId}`;
      if (ledger.idempotencyKeys[idemKey]) {
        return { duplicate: true, status: 'already_processed' };
      }
      const nowIso = new Date().toISOString();
      const existing = ledger.txClaims[txHash];
      const nextStatus = payload.status === 'confirmed' ? 'confirmed' : 'rejected';
      if (existing) {
        existing.status = nextStatus;
        existing.updatedAt = nowIso;
      } else {
        ledger.txClaims[txHash] = {
          txHash,
          referenceMasked: maskReference(ref),
          userId: 'webhook',
          kind: 'webhook',
          amountUgx: typeof payload.amountUgx === 'number' ? Math.round(payload.amountUgx) : 0,
          status: nextStatus,
          idempotencyKey: idemKey,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }
      const out = { ok: true, status: nextStatus, duplicate: false };
      ledger.idempotencyKeys[idemKey] = { createdAt: nowIso, result: out };
      appendSecurityEvent(ledger, {
        type: 'WEBHOOK_CONFIRMED',
        severity: 'info',
        detail: `Verified payment webhook ${maskReference(ref)} -> ${nextStatus}.`,
      });
      return out;
    }, true);

    res.json(result);
  }
);

app.post('/api/admin/payments/release-reference', requireAuth, requireAdmin, async (req, res) => {
  const rawTxId = typeof (req.body as Record<string, unknown>)?.transactionId === 'string'
    ? String((req.body as Record<string, unknown>).transactionId).replace(/\s+/g, '').toUpperCase().trim()
    : '';
  if (!/^[A-Z0-9_-]{4,40}$/.test(rawTxId)) {
    res.status(400).json({ error: 'Invalid transaction reference.' });
    return;
  }
  const txHash = sha256Hex(rawTxId, 'mtn-tx-global');
  await withLedger((ledger) => {
    if (ledger.txClaims[txHash]) {
      ledger.txClaims[txHash].status = 'rejected';
      ledger.txClaims[txHash].updatedAt = new Date().toISOString();
    }
  }, true);
  res.json({ ok: true });
});

// -------------------- ADMIN SECURITY & FRAUD MONITORING --------------------
app.get(
  '/api/admin/security-summary',
  requireAuth,
  requireAdmin,
  makeRateLimiter('admin_sec', 60, 60 * 1000, true),
  async (req, res) => {
    const user = (req as Request & { verifiedUser?: VerifiedUser }).verifiedUser!;
    const summary = await withLedger((ledger) => {
      const deviceList = Object.values(ledger.devices);
      const activeTrials = deviceList.filter(
        (d) => d.trialStatus === 'active' && d.trialExpiresAt && Date.parse(d.trialExpiresAt) > Date.now()
      ).length;
      const usedDevices = deviceList.filter((d) => d.previousTrialUsage > 0).length;
      const suspiciousDevices = deviceList
        .filter((d) => d.suspiciousAttempts > 0 || d.riskScore > 0)
        .sort((a, b) => b.riskScore - a.riskScore)
        .slice(0, 20)
        .map((d) => ({
          deviceId: `${d.deviceId.slice(0, 14)}…`,
          associatedAccounts: d.associatedAccountIds.length,
          suspiciousAttempts: d.suspiciousAttempts,
          riskScore: d.riskScore,
          trialStatus: d.trialStatus,
          lastSeenAt: d.lastSeenAt,
        }));
      const pendingReviews = Object.values(ledger.trialReviews)
        .filter((r) => r.status === 'pending')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const blockedDuplicateTrials = ledger.events.filter(
        (e) => e.type === 'DUPLICATE_TRIAL_ATTEMPT'
      ).length;
      const blockedDuplicateTx = ledger.events.filter(
        (e) => e.type === 'DUPLICATE_TX_BLOCKED'
      ).length;
      const loginLockouts = ledger.events.filter(
        (e) => e.type === 'LOGIN_FAILED_LOCKOUT'
      ).length;

      appendSecurityEvent(ledger, {
        type: 'ADMIN_SECURITY_READ',
        severity: 'info',
        actorUid: user.uid,
        detail: 'Super Admin inspected security and fraud monitor.',
      });

      return {
        metrics: {
          registeredDevices: deviceList.length,
          activeTrials,
          usedDevices,
          blockedDuplicateTrials,
          blockedDuplicateTx,
          loginLockouts,
          pendingReviews: pendingReviews.length,
          webhookConfigured: Boolean(PAYMENT_WEBHOOK_SECRET),
          deviceSecretConfigured: Boolean((process.env.DEVICE_TOKEN_SECRET || '').trim()),
        },
        suspiciousDevices,
        pendingReviews,
        recentEvents: [...ledger.events].reverse().slice(0, 40),
      };
    }, true);

    res.setHeader('Cache-Control', 'no-store');
    res.json(summary);
  }
);

app.post('/api/admin/trial-decision', requireAuth, requireAdmin, async (req, res) => {
  const user = (req as Request & { verifiedUser?: VerifiedUser }).verifiedUser!;
  const body = (req.body || {}) as Record<string, unknown>;
  const reviewId = sanitizeText(body.reviewId, 60);
  const decision = body.decision === 'approved' ? 'approved' : body.decision === 'rejected' ? 'rejected' : '';
  const adminNote = sanitizeText(body.adminNote, 300);

  if (!reviewId || !decision || adminNote.length < 5) {
    res.status(400).json({ error: 'Review ID, decision, and a clear reason (min 5 chars) are required.' });
    return;
  }

  const outcome = await withLedger((ledger) => {
    const review = ledger.trialReviews[reviewId];
    if (!review || review.status !== 'pending') {
      return { statusCode: 404, body: { error: 'Pending trial review request not found.' } };
    }
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    review.status = decision;
    review.adminNote = adminNote;
    review.reviewedBy = user.uid;
    review.reviewedAt = nowIso;

    if (decision === 'approved' && !ledger.accountToTrialDevice[review.userId]) {
      const manualDeviceId = `dls_dev_manual_${review.reviewId.slice(-8)}`;
      ledger.devices[manualDeviceId] = {
        deviceId: manualDeviceId,
        signalHash: '',
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
        associatedAccountIds: [review.userId],
        firstAccountId: review.userId,
        trialActivatedAt: nowIso,
        trialExpiresAt: new Date(now + TRIAL_DURATION_MS).toISOString(),
        trialStatus: 'active',
        eligibilityStatus: 'used',
        previousTrialUsage: 1,
        suspiciousAttempts: 0,
        riskScore: 0,
        registrationHistory: [{ at: nowIso, event: 'MANUAL_TRIAL_APPROVED', accountId: review.userId }],
      };
      ledger.accountToTrialDevice[review.userId] = manualDeviceId;
    }

    appendSecurityEvent(ledger, {
      type: 'TRIAL_REVIEW_DECIDED',
      severity: 'info',
      actorUid: user.uid,
      detail: `Admin ${decision} manual trial review ${reviewId}: ${adminNote}`,
    });

    return { statusCode: 200, body: { ok: true, reviewId, status: decision } };
  }, true);

  res.status(outcome.statusCode).json(outcome.body);
});

// Score extraction endpoint — processes image in memory and NEVER saves or stores it.
app.post(
  '/api/extract-score',
  express.json({ limit: '8mb' }),
  requireAuth,
  makeRateLimiter('extract_score', 15, 60 * 60 * 1000, true),
  async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({
          error: 'Screenshot score scanner is not configured on the server yet. Please type your score manually.',
        });
        return;
      }

      const body = req.body as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Invalid request body.' });
        return;
      }

      const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      if (!rawImage) {
        res.status(400).json({ error: 'Please attach a match screenshot image.' });
        return;
      }

      const parsed = isDataUrlOrRawBase64(rawImage);
      if (!parsed) {
        res.status(400).json({ error: 'Invalid image format. Please choose a PNG, JPG, or WebP screenshot.' });
        return;
      }

      const mimeType = parsed.mimeType || rawMime;
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        res.status(400).json({ error: 'Only PNG, JPEG, and WebP screenshots are supported.' });
        return;
      }

      const byteLength = Buffer.byteLength(parsed.data, 'base64');
      if (byteLength === 0 || byteLength > MAX_IMAGE_BYTES) {
        res.status(413).json({ error: 'Screenshot is too large. Please use an image under 5 MB.' });
        return;
      }

      const player1Name = sanitizeName(body.player1Name, 'Player 1');
      const player2Name = sanitizeName(body.player2Name, 'Player 2');

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You read Dream League Soccer (DLS) full-time match result screenshots and extract only the final numeric scores. ' +
          'Never invent or guess a score if no match scoreboard is clearly visible. ' +
          'On DLS screens, the home/left team score corresponds to player1Score unless team/player names clearly map them differently; ' +
          'explain briefly in summary what you saw on the scoreboard (for example team names or penalty shootout score). ' +
          'Keep summary concise (under 180 characters).',
        input: [
          {
            type: 'image',
            mime_type: mimeType,
            data: parsed.data,
          },
          {
            type: 'text',
            text:
              `Extract the final full-time match score from this Dream League Soccer screenshot for the match between "${player1Name}" (Player 1) and "${player2Name}" (Player 2). ` +
              'Return JSON with foundScore, player1Score, player2Score, penaltyDetected, penaltyWinnerSlot ("player1", "player2", or "unknown"), confidence ("high", "medium", or "low"), and a short summary.',
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              foundScore: {
                type: 'boolean',
                description: 'True only if a match scoreboard with readable scores is visible.',
              },
              player1Score: {
                type: 'integer',
                description: 'Full-time goals for Player 1 (home/left side by default), or 0 if not found.',
              },
              player2Score: {
                type: 'integer',
                description: 'Full-time goals for Player 2 (away/right side by default), or 0 if not found.',
              },
              penaltyDetected: {
                type: 'boolean',
                description: 'True if a penalty shootout result is shown in the screenshot.',
              },
              penaltyWinnerSlot: {
                type: 'string',
                enum: ['player1', 'player2', 'unknown'],
                description: 'Which player won penalties if shown.',
              },
              confidence: {
                type: 'string',
                enum: ['high', 'medium', 'low'],
              },
              summary: {
                type: 'string',
                description: 'Short plain-text summary of the extracted scoreboard (under 180 chars).',
              },
            },
            required: [
              'foundScore',
              'player1Score',
              'player2Score',
              'penaltyDetected',
              'penaltyWinnerSlot',
              'confidence',
              'summary',
            ],
          },
        },
        generation_config: {
          thinking_level: 'low',
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Could not read a response from the score scanner. Please try again.' });
        return;
      }

      let data: Partial<ExtractedScoreResult>;
      try {
        data = JSON.parse(rawText) as Partial<ExtractedScoreResult>;
      } catch {
        res.status(502).json({ error: 'Score scanner returned an unexpected format. Please try again.' });
        return;
      }

      const foundScore = Boolean(data.foundScore);
      const p1 = foundScore ? clampScore(data.player1Score) : null;
      const p2 = foundScore ? clampScore(data.player2Score) : null;

      if (!foundScore || p1 === null || p2 === null) {
        res.status(422).json({
          error:
            (typeof data.summary === 'string' && data.summary.trim()) ||
            'No clear full-time match score was found in that screenshot. Please upload a clearer full-time scoreboard or type the score manually.',
        });
        return;
      }

      const confidence =
        data.confidence === 'high' || data.confidence === 'medium' || data.confidence === 'low'
          ? data.confidence
          : 'medium';
      const penaltyWinnerSlot =
        data.penaltyWinnerSlot === 'player1' ||
        data.penaltyWinnerSlot === 'player2' ||
        data.penaltyWinnerSlot === 'unknown'
          ? data.penaltyWinnerSlot
          : 'unknown';
      const summary =
        typeof data.summary === 'string'
          ? data.summary.trim().slice(0, 200)
          : `Extracted score ${p1} - ${p2} from screenshot.`;

      res.json({
        foundScore: true,
        player1Score: p1,
        player2Score: p2,
        penaltyDetected: Boolean(data.penaltyDetected),
        penaltyWinnerSlot,
        confidence,
        summary,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Score extraction error:', msg);
      if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error: 'Score scanner rate limit reached. Please wait a moment or type your score manually.',
        });
        return;
      }
      if (msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
        res.status(502).json({
          error: 'Score scanner service is unavailable. Please type your score manually.',
        });
        return;
      }
      res.status(500).json({
        error: 'Failed to scan screenshot. Please try a clearer image or enter the score manually.',
      });
    }
  }
);

app.get('/api/admin/firestore-rules', requireAuth, requireAdmin, (_req, res) => {
  try {
    const rulesPath = path.resolve(__dirname, 'firestore.rules');
    const content = fs.readFileSync(rulesPath, 'utf8');
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      rules: content,
      lines: content.split('\n').length,
      bytes: Buffer.byteLength(content, 'utf8'),
    });
  } catch {
    res.status(500).json({ error: 'Could not read firestore.rules file.' });
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in proxied preview */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          );
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.send('export default function registerDevSW() {}\n');
    });

    app.get('/dev-sw.js', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.send(
        "self.addEventListener('install', () => self.skipWaiting());\n" +
          "self.addEventListener('activate', (event) => {\n" +
          "  event.waitUntil((\n" +
          "    async () => {\n" +
          "      const keys = await caches.keys();\n" +
          "      await Promise.all(keys.map((key) => caches.delete(key)));\n" +
          "      await self.registration.unregister();\n" +
          "    }\n" +
          "  )());\n" +
          "});\n"
      );
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexPath = path.resolve(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DLS ARENA server listening on http://localhost:${PORT}`);
  });
}

void startServer();
