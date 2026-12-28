// Privacy-conscious device signals & password strength utilities

export interface PasswordCheckResult {
  valid: boolean;
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Weak' | 'Fair' | 'Good' | 'Strong';
  issues: string[];
}

const COMMON_WEAK_PASSWORDS = new Set([
  'password',
  'password123',
  '1234567890',
  'qwerty1234',
  'dlsarena123',
  'letmein123',
  'admin12345',
  'football123',
]);

export function evaluatePasswordStrength(password: string): PasswordCheckResult {
  const issues: string[] = [];
  const lower = password.toLowerCase();

  if (password.length < 10) issues.push('At least 10 characters');
  if (!/[A-Z]/.test(password)) issues.push('One uppercase letter (A-Z)');
  if (!/[a-z]/.test(password)) issues.push('One lowercase letter (a-z)');
  if (!/\d/.test(password)) issues.push('One number (0-9)');
  if (!/[^A-Za-z0-9]/.test(password)) issues.push('One symbol (!@#$%^&*...)');
  if (COMMON_WEAK_PASSWORDS.has(lower)) issues.push('Avoid common passwords');

  const met = 5 - Math.min(5, issues.length);
  const score = (Math.max(0, Math.min(4, met - (password.length < 10 ? 1 : 0)))) as 0 | 1 | 2 | 3 | 4;
  const label: PasswordCheckResult['label'] =
    issues.length === 0 ? 'Strong' : score >= 3 ? 'Good' : score >= 2 ? 'Fair' : 'Weak';

  return {
    valid: issues.length === 0,
    score,
    label,
    issues,
  };
}

export interface PrivacyDeviceSignals {
  platform: string;
  timezone: string;
  language: string;
  screenBucket: string;
  colorDepth: number;
  cores: number;
  touchPoints: number;
  gpuHash: string;
}

async function sha256Short(text: string): Promise<string> {
  if (!text) return '';
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 32);
    }
  } catch {
    // Fallback below
  }
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function getGpuRendererString(): string {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return '';
    const webgl = gl as WebGLRenderingContext;
    const ext = webgl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return String(webgl.getParameter(webgl.RENDERER) || '');
    return `${webgl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || ''}|${webgl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || ''}`;
  } catch {
    return '';
  }
}

function roundBucket(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value / step) * step;
}

// Collects only coarse, non-invasive device attributes hashed server-side
// (never reads contacts, files, GPS, camera, or personal identifiers).
export async function collectDeviceSignals(): Promise<PrivacyDeviceSignals | null> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return null;
  try {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    const platform = (nav.userAgentData?.platform || navigator.platform || '').toLowerCase().slice(0, 40);
    const timezone = (Intl.DateTimeFormat().resolvedOptions().timeZone || '').toLowerCase().slice(0, 50);
    const language = (navigator.language || '').toLowerCase().split('-')[0].slice(0, 12);
    const w = roundBucket(window.screen?.width || 0, 20);
    const h = roundBucket(window.screen?.height || 0, 20);
    const screenBucket = w && h ? `${w}x${h}` : '';
    const colorDepth = window.screen?.colorDepth || 0;
    const cores = Math.min(256, Math.max(0, navigator.hardwareConcurrency || 0));
    const touchPoints = Math.min(20, Math.max(0, navigator.maxTouchPoints || 0));
    const rawGpu = getGpuRendererString();
    const gpuHash = rawGpu ? await sha256Short(rawGpu.toLowerCase()) : '';

    return {
      platform,
      timezone,
      language,
      screenBucket,
      colorDepth,
      cores,
      touchPoints,
      gpuHash,
    };
  } catch {
    return null;
  }
}

export function createNonce(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildReplayHeaders(): Record<string, string> {
  return {
    'X-Request-Timestamp': String(Date.now()),
    'X-Request-Nonce': createNonce(),
  };
}
