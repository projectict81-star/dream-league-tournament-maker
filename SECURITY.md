# DLS ARENA — Security Architecture & Operations Guide

This document describes the security controls, anti-fraud protections, database rules, GitHub hygiene, deployment checklist, and incident response procedures for **DLS ARENA**.

---

## 1. Free-Trial Enforcement (One Physical Device — One 7-Day Trial)

- **Server-Side Authority Only**: Client self-service trial activation in Firestore has been completely removed (`firestore.rules` blocks any client update to `subscriptionPlan`, `subscriptionStatus`, `subscriptionExpiresAt`, or `freeTrialUsed`).
- **Dual Device Recognition (Privacy-Conscious)**:
  1. **Server-Signed Device Token**: `POST /api/device/register` issues an HMAC-SHA256 signed `HttpOnly; Secure; SameSite=None; Partitioned` cookie (`dls_dev_id`).
  2. **Salted Signal Digest**: Coarse, non-invasive device attributes (platform, timezone, language, rounded screen bucket, color depth, CPU core count, touch points, and hashed WebGL renderer string) are hashed server-side with `SHA-256` and `DEVICE_SIGNAL_SALT`. Raw IP addresses, personal files, contacts, GPS, and invasive trackers are never stored.
- **Atomic Concurrency Lock**: Trial claims (`POST /api/trial/claim`) run through an async mutex and atomic temp-file-and-rename ledger (`data/security-ledger.json`, gitignored). Simultaneous requests from the same device or account cannot claim multiple trials.
- **Cross-Account / Cookie-Clear / Browser-Switch Protection**: Claiming from another Google account, another email, cleared cookies, or a second browser on the same machine matches either the signed device token OR the salted signal hash and returns `403 DEVICE_TRIAL_ALREADY_USED` while logging a high-severity security event.
- **Fail-Closed Unknown Devices**: If device identity cannot be verified automatically (e.g., strict privacy browser blocking signals and cookies), the trial is **not** auto-granted. Players can submit a manual verification request (`POST /api/trial/request-review`) reviewed by the Super Admin inside **Admin → Security & Fraud**.
- **Scaling Note**: In a multi-replica production cluster, back the security ledger with a centralized atomic datastore (such as Cloud SQL/PostgreSQL with unique constraints, Redis, or Firestore via a dedicated Admin SDK service on a user-owned GCP project).

---

## 2. Authentication & Session Security

- **Google Sign-In & Email/Password**: Firebase Auth manages credentials and RS256 signed ID tokens.
- **Strong Password Policy**: New email/password accounts require at least 10 characters with uppercase, lowercase, number, and symbol (`src/utils/security.ts`), plus common weak password rejection and a live strength meter.
- **Email Verification Gate**: Email/password signups automatically send a verification email; unverified password accounts cannot claim free trials or access privileged actions until verified.
- **Account Enumeration Protection**: Sign-in errors and password-reset confirmations return generic messages regardless of whether an email exists.
- **Brute-Force Cooldowns**: `/api/auth/check-attempt` and `/api/auth/record-failure` apply progressive temporary cooldowns (15–30 minutes after repeated failures) without permanently banning shared IPs (families, schools, cafés).
- **Server Token Verification**: Every protected `/api/*` route verifies the Firebase ID token's RS256 signature against Google's public certificates (`aud`, `iss`, `exp`, `iat`, `sub`). Email addresses sent in request bodies are never trusted.
- **Logout Auditing**: `POST /api/auth/logout` logs session closure before signing out of Firebase Auth.

### Optional MFA & Email Change Controls
- In Firebase Console → **Authentication → Sign-in method / Settings**, enable **Multi-Factor Authentication (SMS or TOTP)** for administrator accounts, and enable **Email enumeration protection** and **Password policy enforcement** on the Firebase Auth backend.
- Use Firebase Auth's `verifyBeforeUpdateEmail` whenever building an email-change screen so ownership of the new address is verified before switching.

---

## 3. Financial & Transaction Security

- **No Card/PIN Storage**: The platform never collects or stores card numbers, CVVs, banking passwords, or mobile money PINs.
- **Server-Side Reference Reservation & Idempotency**: Every MTN Mobile Money submission (subscriptions, prize deposits, and tips) reserves a salted hash of the normalized transaction ID via `POST /api/payments/reserve-reference` using `X-Idempotency-Key` and replay headers (`X-Request-Timestamp`, `X-Request-Nonce`). Reusing a reference anywhere on the platform is blocked globally with `409 Conflict`.
- **Webhook Verification Ready**: `POST /api/payments/webhook` validates `X-Webhook-Signature` (HMAC-SHA256 using `PAYMENT_WEBHOOK_SECRET` and timing-safe comparison), rejects timestamps older than 5 minutes, and deduplicates `eventId`. When `PAYMENT_WEBHOOK_SECRET` is not configured, it returns `503` rather than falsely confirming payments.
- **Immutable Financial Records**: In `firestore.rules`, `subscriptionPayments`, `prizeDeposits`, and `donations` have `allow delete: if false`. Users cannot modify payment `status`, `amountUgx`, `durationDays`, or grant themselves paid plans. Only the Super Admin can approve or reject pending records.

---

## 4. Database Security (`firestore.rules` & `storage.rules`)

- **Default Deny**: Both `firestore.rules` and `storage.rules` deny all reads and writes by default unless explicitly permitted.
- **PII Isolation**: `users/{userId}` `allow get` is restricted to `isOwn(userId) || isAdmin()`. Other players' public stats are read from `leaderboard/{userId}` (no email, phone, or billing records).
- **Anti-Forgery Checks**:
  - `users/{userId}` cannot self-promote `role`, clear `suspended`, edit stats, change `email`, or activate `subscriptionPlan`/`freeTrialUsed`.
  - `leaderboard/{userId}` `allow create` requires all numeric stats to start at `0`.
  - `tournaments/{tournamentId}` `participantCount` updates must be exact `+1` or `-1` deltas.
  - `deviceRegistrations`, `trialClaims`, and `securityEvents` are admin-read-only with client writes completely blocked.
  - `transactionClaims` are create-once, non-updatable, and non-deletable.
- **Storage Hardening**: `storage.rules` enforces a strict raster image allowlist (`image/png`, `image/jpeg`, `image/webp`) to block SVG script uploads and confines writes to the authenticated owner's folder.
- **Firebase App Check**: Set `VITE_FIREBASE_APPCHECK_SITE_KEY` after enabling reCAPTCHA Enterprise in Firebase Console → **App Check** to enforce attestation across Firestore and Auth.

---

## 5. API & Backend Hardening (`server.ts`)

- **Security Headers**: `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Content-Security-Policy`, and `Strict-Transport-Security` (production).
- **Strict CORS**: API requests are checked against same-origin host, `APP_URL`, and `ALLOWED_ORIGINS` (no wildcard `*` on authenticated routes).
- **Body Limits**: `32kb` default JSON limit; `8mb` strictly on `/api/extract-score`; `64kb` raw body strictly on `/api/payments/webhook`.
- **Rate Limiting**: Global API limit plus per-route / per-user buckets for auth, device registration, trial claims, payments, score extraction, and admin endpoints.
- **Zero Secrets in Frontend**: Only public Firebase identifiers and optional App Check site key use `VITE_`. All secrets remain strictly in server `process.env`.

---

## 6. GitHub & Source Code Hygiene

- Comprehensive `.gitignore` blocks `.env*` (except `.env.example`), `*.pem`, `*.key`, `*serviceAccount*`, `firebase-adminsdk-*.json`, and `data/` runtime ledgers.
- `.github/dependabot.yml` schedules weekly dependency updates.
- `.github/workflows/security.yml` runs reproducible `npm ci`, TypeScript, build, dependency-audit, and Gitleaks checks on pushes and pull requests.
- `package.json` overrides Workbox's vulnerable transitive `glob`/`minimatch` releases with patched versions until upstream updates its dependency ranges; the PWA production build is verified against the override.
- If a real secret is ever committed to Git history, **rotate/revoke it immediately** in the provider console — deleting it from the latest commit alone is not sufficient.
- Firebase browser API keys are public identifiers, not server secrets. Keep them out of source control, supply `VITE_FIREBASE_API_KEY` through the local/deployment environment, and restrict the key by allowed APIs and HTTP referrers in Google Cloud.

---

## 7. Production Deployment Checklist

1. Generate and set strong random server secrets (`openssl rand -hex 32`):
   - `DEVICE_TOKEN_SECRET`
   - `DEVICE_SIGNAL_SALT`
   - `PAYMENT_WEBHOOK_SECRET` (when connecting a payment gateway)
2. Set `APP_URL` to your exact production `https://` origin and `GEMINI_API_KEY` in server Secrets.
3. Enable **Firebase App Check** (reCAPTCHA Enterprise) and set `VITE_FIREBASE_APPCHECK_SITE_KEY`.
4. Enable **Email enumeration protection**, **strong password policy**, and **Admin MFA** in Firebase Console → Authentication.
5. Enable **GitHub Secret Scanning** and **Push Protection** in Repository Settings → Security.
6. Confirm `firestore.rules` and `storage.rules` are deployed to your production Firebase project.
7. Run `npm run lint` and `npm run build` before deploying.
8. Regularly review **Admin → Security & Fraud** for flagged devices, duplicate payment blocks, and pending trial reviews.

---

## 8. Incident Response Instructions

1. **Suspected Credential Leak**: Rotate the affected secret (`DEVICE_TOKEN_SECRET`, `GEMINI_API_KEY`, `PAYMENT_WEBHOOK_SECRET`) immediately in the provider console and restart the server.
2. **Compromised Admin Account**: Sign in with the root owner account, revoke the affected co-admin in **Admin → Co-Admins**, suspend the account, and revoke refresh tokens in Firebase Console → Authentication.
3. **Trial Abuse Spike**: Open **Admin → Security & Fraud**, inspect flagged devices and recent security events, reject abusive manual review requests with audit reasons, and suspend repeat-offender accounts in **Admin → Players**.
4. **Payment Fraud / Duplicate Receipt**: Verify the SMS receipt directly against your MTN Mobile Money merchant statement. Mark unconfirmed requests **Rejected** with an audit reason; never rely solely on client screenshots.
5. **Post-Incident Review**: Document the timeline, affected records, remediation steps, and any additional rules/rate limits needed.
