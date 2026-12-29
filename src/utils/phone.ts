export interface CountryDialOption {
  code: string;
  name: string;
  flag: string;
  dialCode: string;
  example: string;
}

export const DEFAULT_COUNTRY_DIAL: CountryDialOption = {
  code: 'UG',
  name: 'Uganda',
  flag: '🇺🇬',
  dialCode: '+256',
  example: '0772 123 456',
};

export const COUNTRY_DIAL_OPTIONS: CountryDialOption[] = [
  DEFAULT_COUNTRY_DIAL,
  { code: 'KE', name: 'Kenya', flag: '🇰🇪', dialCode: '+254', example: '0712 345 678' },
  { code: 'TZ', name: 'Tanzania', flag: '🇹🇿', dialCode: '+255', example: '0754 123 456' },
  { code: 'RW', name: 'Rwanda', flag: '🇷🇼', dialCode: '+250', example: '0788 123 456' },
  { code: 'SS', name: 'South Sudan', flag: '🇸🇸', dialCode: '+211', example: '0921 123 456' },
  { code: 'NG', name: 'Nigeria', flag: '🇳🇬', dialCode: '+234', example: '0803 123 4567' },
  { code: 'GH', name: 'Ghana', flag: '🇬🇭', dialCode: '+233', example: '0244 123 456' },
  { code: 'ZA', name: 'South Africa', flag: '🇿🇦', dialCode: '+27', example: '071 123 4567' },
];

/**
 * Normalizes a Ugandan phone number (or another supported country dial code) into strict E.164 format.
 * Examples for Uganda (+256):
 * - "0772 123 456"     -> "+256772123456"
 * - "772123456"        -> "+256772123456"
 * - "256772123456"     -> "+256772123456"
 * - "+256772123456"    -> "+256772123456"
 * - "+2560772123456"   -> "+256772123456"
 * - "00256772123456"   -> "+256772123456"
 * - "+256+256772123456" -> "+256772123456"
 * Never double-prefixes the country code.
 */
export function normalizePhoneToE164(raw: string, dialCode = '+256'): string {
  const cleanDialDigits = dialCode.replace(/\D/g, '') || '256';
  let value = (raw || '').trim().replace(/[\s().-]+/g, '');
  if (!value) return '';

  // Convert international 00 prefix to +
  if (value.startsWith('00')) {
    value = `+${value.slice(2)}`;
  }

  // Strip duplicate leading +dialCode occurrences
  const dupPlusDial = new RegExp(`^(\\+${cleanDialDigits}){2,}`);
  if (dupPlusDial.test(value)) {
    value = `+${cleanDialDigits}${value.replace(dupPlusDial, '')}`;
  }

  // Keep only digits after handling leading +
  const hadPlus = value.startsWith('+');
  let digits = value.replace(/\D/g, '');
  if (!digits) return '';

  // If user pasted another country's full E.164 number with +, preserve it unless it matches selected dial code
  if (hadPlus && !digits.startsWith(cleanDialDigits)) {
    return `+${digits}`;
  }

  // Strip duplicate leading dialCode digits (e.g. 2562567...)
  while (digits.startsWith(`${cleanDialDigits}${cleanDialDigits}`)) {
    digits = digits.slice(cleanDialDigits.length);
  }

  if (digits.startsWith(cleanDialDigits)) {
    let national = digits.slice(cleanDialDigits.length);
    // Handle common mistake like +256 07XXXXXXXX
    if (national.startsWith('0')) {
      national = national.slice(1);
    }
    return `+${cleanDialDigits}${national}`;
  }

  // Local format starting with 0 (e.g. 0772123456)
  if (digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  return `+${cleanDialDigits}${digits}`;
}

export function normalizeUgandanPhone(raw: string): string {
  return normalizePhoneToE164(raw, '+256');
}

/**
 * Validates Ugandan mobile phone numbers strictly in E.164 format (+2567XXXXXXXX or +2563XXXXXXXX).
 */
export function isValidUgandanPhone(e164: string): boolean {
  return /^\+256(?:7|3|2)\d{8}$/.test((e164 || '').trim());
}

/**
 * General E.164 validation for Firebase Phone Auth (country code + subscriber digits, 8–15 digits total).
 */
export function isValidE164Phone(e164: string, dialCode = '+256'): boolean {
  if (dialCode === '+256') {
    return isValidUgandanPhone(e164);
  }
  return /^\+[1-9]\d{7,14}$/.test((e164 || '').trim());
}

/**
 * Formats an E.164 phone number cleanly for UI display (e.g. "+256 772 123 456").
 */
export function formatPhoneDisplay(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (/^\+256\d{9}$/.test(trimmed)) {
    return `+256 ${trimmed.slice(4, 7)} ${trimmed.slice(7, 10)} ${trimmed.slice(10, 13)}`;
  }
  return trimmed;
}

/**
 * Validates a 6-digit SMS OTP code.
 */
export function isValidOtpCode(code: string): boolean {
  return /^\d{6}$/.test((code || '').trim());
}

/**
 * Masks phone number for non-privileged summary displays while keeping last 3 digits visible.
 */
export function maskPhoneNumber(raw?: string | null): string {
  const clean = (raw || '').trim();
  if (clean.length < 7) return '••••••';
  return `${clean.slice(0, 5)}•••${clean.slice(-3)}`;
}
