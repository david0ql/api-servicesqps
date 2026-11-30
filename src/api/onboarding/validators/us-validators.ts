/**
 * Validadores puros (sin Nest) de datos de EE.UU. para el onboarding.
 * Nunca registran los valores que reciben.
 */
import { isEmail } from 'class-validator';
import moment from 'moment-timezone';

const digitsOnly = (value: unknown): string => String(value ?? '').replace(/\D/g, '');

/** "+1 (786) 555-1234", "7865551234", "17865551234" -> "+17865551234". null si no es un número NANP válido. */
export const normalizeUsPhone = (value: unknown): string | null => {
  const raw = String(value ?? '').trim();
  if (!raw || /[a-z]/i.test(raw)) return null;
  let digits = digitsOnly(raw);
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
  if (digits.length !== 10) return null;
  // Área y central: NXX (N = 2-9); el área no puede ser N11 (servicios: 211, 911...).
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return null;
  if (digits[1] === '1' && digits[2] === '1') return null;
  return `+1${digits}`;
};

export const isUsPhoneE164 = (value: unknown): boolean =>
  typeof value === 'string' && /^\+1\d{10}$/.test(value) && normalizeUsPhone(value) === value;

/** Routing ABA: 9 dígitos, prefijo Fed válido y checksum 3-7-1. */
export const isValidAbaRouting = (value: unknown): boolean => {
  const s = String(value ?? '').trim();
  if (!/^\d{9}$/.test(s)) return false;
  if (/^0{9}$/.test(s)) return false;
  const prefix = Number(s.slice(0, 2));
  const prefixOk = (prefix >= 0 && prefix <= 12) || (prefix >= 21 && prefix <= 32) || (prefix >= 61 && prefix <= 72) || prefix === 80;
  if (!prefixOk) return false;
  const d = s.split('').map(Number);
  const sum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
  return sum % 10 === 0;
};

export const isValidBankAccountNumber = (value: unknown): boolean => /^\d{4,17}$/.test(String(value ?? '').trim());

const splitTin = (value: unknown): string | null => {
  const s = String(value ?? '').trim();
  if (!/^(\d{3}-?\d{2}-?\d{4}|\d{2}-?\d{7})$/.test(s)) return null;
  return digitsOnly(s);
};

/** SSN: área 000/666/900-999, grupo 00 y serie 0000 no existen. */
export const isValidSsn = (value: unknown): boolean => {
  const s = String(value ?? '').trim();
  if (!/^\d{3}-?\d{2}-?\d{4}$/.test(s)) return false;
  const d = digitsOnly(s);
  const area = d.slice(0, 3);
  const group = d.slice(3, 5);
  const serial = d.slice(5);
  if (area === '000' || area === '666' || area[0] === '9') return false;
  if (group === '00' || serial === '0000') return false;
  // Números publicitarios conocidos.
  if (d === '078051120' || d === '219099999' || d === '123456789') return false;
  return true;
};

/** ITIN: empieza por 9 y los dígitos 4-5 están en 50-65, 70-88, 90-92 o 94-99. */
export const isValidItin = (value: unknown): boolean => {
  const s = String(value ?? '').trim();
  if (!/^\d{3}-?\d{2}-?\d{4}$/.test(s)) return false;
  const d = digitsOnly(s);
  if (d[0] !== '9') return false;
  const group = Number(d.slice(3, 5));
  return (group >= 50 && group <= 65) || (group >= 70 && group <= 88) || (group >= 90 && group <= 92) || (group >= 94 && group <= 99);
};

/** Prefijos de EIN asignados por el IRS. */
const EIN_PREFIX_RANGES: Array<[number, number]> = [
  [1, 6], [10, 16], [20, 27], [30, 48], [50, 68], [71, 77], [80, 88], [90, 95], [98, 99],
];

export const isValidEin = (value: unknown): boolean => {
  const s = String(value ?? '').trim();
  if (!/^\d{2}-?\d{7}$/.test(s)) return false;
  const d = digitsOnly(s);
  if (/^0+$/.test(d.slice(2))) return false;
  const prefix = Number(d.slice(0, 2));
  return EIN_PREFIX_RANGES.some(([a, b]) => prefix >= a && prefix <= b);
};

export type TaxIdType = 'ssn' | 'itin' | 'ein';

export const isValidTaxId = (type: TaxIdType, value: unknown): boolean => {
  if (type === 'ssn') return isValidSsn(value);
  if (type === 'itin') return isValidItin(value);
  if (type === 'ein') return isValidEin(value);
  return false;
};

/** Solo dígitos del TIN (para cifrar y comparar). */
export const normalizeTaxId = (value: unknown): string => splitTin(value) ?? digitsOnly(value);

/** Formato de presentación: SSN/ITIN 123-45-6789, EIN 12-3456789. */
export const formatTaxId = (type: TaxIdType, digits: string): string => {
  const d = digitsOnly(digits);
  if (d.length !== 9) return d;
  return type === 'ein' ? `${d.slice(0, 2)}-${d.slice(2)}` : `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
};

export const US_STATES = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'DC', 'PR', 'GU', 'VI', 'AS', 'MP',
] as const;

export const isUsState = (value: unknown): boolean => US_STATES.includes(String(value ?? '').trim().toUpperCase() as any);

export const isUsZip = (value: unknown): boolean => /^\d{5}(-\d{4})?$/.test(String(value ?? '').trim());

export const isValidEmail = (value: unknown): boolean => typeof value === 'string' && value.length <= 75 && isEmail(value);

const TZ = 'America/New_York';

/** Fecha de calendario estricta YYYY-MM-DD. */
export const isIsoDate = (value: unknown): boolean =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && moment.tz(value, 'YYYY-MM-DD', true, TZ).isValid();

/** Vencimiento estrictamente posterior a hoy (Nueva York). */
export const isFutureDate = (value: unknown, now: Date = new Date()): boolean => {
  if (!isIsoDate(value)) return false;
  const today = moment.tz(now, TZ).format('YYYY-MM-DD');
  return (value as string) > today;
};

/** Edad cumplida (Nueva York) a la fecha `now`. */
export const ageOn = (birthDate: string, now: Date = new Date()): number => {
  const b = moment.tz(birthDate, 'YYYY-MM-DD', true, TZ);
  const n = moment.tz(now, TZ);
  return n.diff(b, 'years');
};

export const isAdultBirthDate = (value: unknown, now: Date = new Date(), minAge = 18, maxAge = 100): boolean => {
  if (!isIsoDate(value)) return false;
  const age = ageOn(value as string, now);
  return age >= minAge && age <= maxAge;
};

/**
 * Texto libre seguro: sin etiquetas HTML ni caracteres de control, espacios
 * colapsados y recortado. Devuelve null si queda vacío.
 */
export const sanitizeText = (value: unknown, maxLength = 120): string | null => {
  if (value === null || value === undefined) return null;
  const s = String(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  return s.slice(0, maxLength);
};

export const last4 = (value: string | null | undefined): string | null => {
  const d = digitsOnly(value);
  return d ? d.slice(-4) : null;
};

export const maskLast4 = (l4: string | null | undefined): string | null => (l4 ? `•••• ${l4}` : null);
