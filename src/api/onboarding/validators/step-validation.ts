/**
 * Validación por paso del wizard (pura, sin BD). El servicio la usa para:
 *  - autosave parcial (`applyStepPatch`): aplica los campos válidos y devuelve
 *    errores por campo de los inválidos (que NO se guardan);
 *  - completar (`validateStepComplete`): valida el paso entero.
 *
 * Datos sensibles: nunca quedan en `data` (que se devuelve al cliente). Van a
 * `sensitive` (que el servicio cifra entero) y en `data` solo queda el last4.
 *
 * Códigos de error (el front los traduce): required, invalid, mismatch,
 * expired, underage, phone_locked, unknown_field, file_required.
 */
import { FileKind, StepKey } from '../onboarding.constants';
import {
  TaxIdType,
  isAdultBirthDate,
  isFutureDate,
  isIsoDate,
  isUsState,
  isUsZip,
  isValidAbaRouting,
  isValidBankAccountNumber,
  isValidEmail,
  isValidTaxId,
  last4,
  normalizeTaxId,
  normalizeUsPhone,
  sanitizeText,
} from './us-validators';

export type FieldErrors = Record<string, string>;

export interface SensitiveData {
  idNumber?: string;
  dateOfBirth?: string;
  taxId?: string;
  routingNumber?: string;
  accountNumber?: string;
  permitNumber?: string;
  w9Tin?: string;
}

export interface StepContext {
  /** Teléfono verificado por OTP (no se puede cambiar desde el paso account). */
  phone: string;
  /** Tipos de archivo vivos de la solicitud. */
  fileKinds: FileKind[];
  now?: Date;
}

export interface PatchResult {
  data: Record<string, any>;
  sensitive: SensitiveData;
  errors: FieldErrors;
}

type Patch = Record<string, unknown>;

const ID_TYPES = ['driver_license', 'state_id', 'passport'];
const TAX_ID_TYPES: TaxIdType[] = ['ssn', 'itin', 'ein'];
const ACCOUNT_TYPES = ['checking', 'savings'];
const PERMIT_TYPES = ['ead', 'other'];
const W9_CLASSIFICATIONS = ['individual', 'c_corporation', 's_corporation', 'partnership', 'trust_estate', 'llc', 'other'];
const W9_LLC_CLASSES = ['C', 'S', 'P'];
const W9_TIN_TYPES = ['ssn', 'ein'];
const ADDRESS_FIELDS = ['street', 'apt', 'city', 'state', 'zip'];

const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

const cleanIdNumber = (v: unknown): string | null => {
  const s = String(v ?? '').replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{4,20}$/.test(s) ? s : null;
};

const toBool = (v: unknown): boolean | null => {
  if (v === true || v === 'true') return true;
  if (v === false || v === 'false') return false;
  return null;
};

/** Aplica un texto libre opcional/obligatorio. undefined = no viene en el patch. */
const applyText = (patch: Patch, key: string, data: Record<string, any>, errors: FieldErrors, max = 120) => {
  if (!(key in patch)) return;
  const v = patch[key];
  if (isBlank(v)) {
    data[key] = null;
    return;
  }
  const clean = sanitizeText(v, max);
  if (!clean) errors[key] = 'invalid';
  else data[key] = clean;
};

const applyEnum = (patch: Patch, key: string, allowed: readonly string[], data: Record<string, any>, errors: FieldErrors) => {
  if (!(key in patch)) return;
  const v = patch[key];
  if (isBlank(v)) {
    data[key] = null;
    return;
  }
  if (typeof v === 'string' && allowed.includes(v)) data[key] = v;
  else errors[key] = 'invalid';
};

const applyAddress = (patch: Patch, key: string, data: Record<string, any>, errors: FieldErrors) => {
  if (!(key in patch)) return;
  const v = patch[key];
  if (v === null) {
    data[key] = null;
    return;
  }
  if (typeof v !== 'object' || Array.isArray(v)) {
    errors[key] = 'invalid';
    return;
  }
  const current = { ...(data[key] ?? {}) };
  for (const [field, raw] of Object.entries(v as Record<string, unknown>)) {
    const path = `${key}.${field}`;
    if (!ADDRESS_FIELDS.includes(field)) {
      errors[path] = 'unknown_field';
      continue;
    }
    if (isBlank(raw)) {
      current[field] = null;
      continue;
    }
    if (field === 'state') {
      if (isUsState(raw)) current.state = String(raw).trim().toUpperCase();
      else errors[path] = 'invalid';
    } else if (field === 'zip') {
      if (isUsZip(raw)) current.zip = String(raw).trim();
      else errors[path] = 'invalid';
    } else {
      const clean = sanitizeText(raw, field === 'apt' ? 30 : 120);
      if (clean) current[field] = clean;
      else errors[path] = 'invalid';
    }
  }
  data[key] = current;
};

const requireAddress = (addr: any, key: string, errors: FieldErrors) => {
  for (const f of ['street', 'city', 'state', 'zip']) {
    if (isBlank(addr?.[f])) errors[`${key}.${f}`] = 'required';
  }
};

const ALLOWED_FIELDS: Record<StepKey, string[]> = {
  language: ['language'],
  account: ['firstName', 'lastName', 'email', 'phone'],
  consent: [],
  photo: [],
  identity: ['idType', 'idNumber', 'issuingState', 'issuingCountry', 'idExpiration', 'dateOfBirth', 'address'],
  ssn: ['taxIdType', 'taxId', 'taxIdConfirm'],
  work_permit: ['needsWorkPermit', 'permitType', 'permitTypeOther', 'permitNumber', 'permitExpiration'],
  banking: ['bankName', 'accountHolderName', 'routingNumber', 'accountNumber', 'accountNumberConfirm', 'accountType'],
  w9: ['name', 'businessName', 'taxClassification', 'llcClassification', 'otherClassification', 'foreignPartners', 'exemptPayeeCode', 'fatcaCode', 'address', 'tinType', 'tin'],
  review: [],
};

/**
 * Autosave parcial: devuelve copias nuevas de data/sensitive con los campos
 * válidos del patch aplicados, y los errores de los inválidos.
 */
export const applyStepPatch = (
  step: StepKey,
  patch: Patch,
  current: { data: Record<string, any>; sensitive: SensitiveData },
  ctx: StepContext,
): PatchResult => {
  const data: Record<string, any> = { ...(current.data ?? {}) };
  const sensitive: SensitiveData = { ...(current.sensitive ?? {}) };
  const errors: FieldErrors = {};
  const now = ctx.now ?? new Date();
  patch = patch ?? {};

  for (const key of Object.keys(patch)) {
    if (!ALLOWED_FIELDS[step].includes(key)) errors[key] = 'unknown_field';
  }

  switch (step) {
    case 'language':
      applyEnum(patch, 'language', ['en', 'es'], data, errors);
      break;

    case 'account':
      applyText(patch, 'firstName', data, errors, 60);
      applyText(patch, 'lastName', data, errors, 60);
      if ('email' in patch) {
        const email = String(patch.email ?? '').trim().toLowerCase();
        if (!email) data.email = null;
        else if (isValidEmail(email)) data.email = email;
        else errors.email = 'invalid';
      }
      if ('phone' in patch && normalizeUsPhone(patch.phone) !== ctx.phone) errors.phone = 'phone_locked';
      data.phone = ctx.phone;
      break;

    case 'identity': {
      applyEnum(patch, 'idType', ID_TYPES, data, errors);
      if ('idNumber' in patch) {
        if (isBlank(patch.idNumber)) {
          delete sensitive.idNumber;
          data.idNumberLast4 = null;
        } else {
          const id = cleanIdNumber(patch.idNumber);
          if (!id) errors.idNumber = 'invalid';
          else {
            sensitive.idNumber = id;
            data.idNumberLast4 = id.slice(-4);
          }
        }
      }
      if ('issuingState' in patch) {
        if (isBlank(patch.issuingState)) data.issuingState = null;
        else if (isUsState(patch.issuingState)) data.issuingState = String(patch.issuingState).trim().toUpperCase();
        else errors.issuingState = 'invalid';
      }
      applyText(patch, 'issuingCountry', data, errors, 60);
      if ('idExpiration' in patch) {
        if (isBlank(patch.idExpiration)) data.idExpiration = null;
        else if (!isIsoDate(patch.idExpiration)) errors.idExpiration = 'invalid';
        else if (!isFutureDate(patch.idExpiration, now)) errors.idExpiration = 'expired';
        else data.idExpiration = patch.idExpiration;
      }
      if ('dateOfBirth' in patch) {
        if (isBlank(patch.dateOfBirth)) {
          delete sensitive.dateOfBirth;
          data.dateOfBirthSet = false;
        } else if (!isIsoDate(patch.dateOfBirth)) errors.dateOfBirth = 'invalid';
        else if (!isAdultBirthDate(patch.dateOfBirth, now)) errors.dateOfBirth = 'underage';
        else {
          sensitive.dateOfBirth = patch.dateOfBirth as string;
          data.dateOfBirthSet = true;
        }
      }
      applyAddress(patch, 'address', data, errors);
      break;
    }

    case 'ssn': {
      applyEnum(patch, 'taxIdType', TAX_ID_TYPES, data, errors);
      const type = (data.taxIdType ?? 'ssn') as TaxIdType;
      if ('taxId' in patch) {
        if (isBlank(patch.taxId)) {
          delete sensitive.taxId;
          data.ssnLast4 = null;
          data.taxIdConfirmed = false;
        } else if (!isValidTaxId(type, patch.taxId)) {
          errors.taxId = 'invalid';
        } else {
          const tin = normalizeTaxId(patch.taxId);
          if (sensitive.taxId !== tin) data.taxIdConfirmed = false;
          sensitive.taxId = tin;
          data.ssnLast4 = last4(tin);
        }
      } else if ('taxIdType' in patch && sensitive.taxId && !isValidTaxId(type, sensitive.taxId)) {
        errors.taxId = 'invalid';
      }
      if ('taxIdConfirm' in patch && !isBlank(patch.taxIdConfirm)) {
        const match = !!sensitive.taxId && normalizeTaxId(patch.taxIdConfirm) === sensitive.taxId && !errors.taxId;
        data.taxIdConfirmed = match;
        if (!match) errors.taxIdConfirm = 'mismatch';
      }
      break;
    }

    case 'work_permit': {
      if ('needsWorkPermit' in patch) {
        const b = toBool(patch.needsWorkPermit);
        if (b === null) errors.needsWorkPermit = 'invalid';
        else data.needsWorkPermit = b;
      }
      applyEnum(patch, 'permitType', PERMIT_TYPES, data, errors);
      applyText(patch, 'permitTypeOther', data, errors, 60);
      if ('permitNumber' in patch) {
        if (isBlank(patch.permitNumber)) {
          delete sensitive.permitNumber;
          data.permitNumberLast4 = null;
        } else {
          const n = cleanIdNumber(patch.permitNumber);
          if (!n) errors.permitNumber = 'invalid';
          else {
            sensitive.permitNumber = n;
            data.permitNumberLast4 = n.slice(-4);
          }
        }
      }
      if ('permitExpiration' in patch) {
        if (isBlank(patch.permitExpiration)) data.permitExpiration = null;
        else if (!isIsoDate(patch.permitExpiration)) errors.permitExpiration = 'invalid';
        else if (!isFutureDate(patch.permitExpiration, now)) errors.permitExpiration = 'expired';
        else data.permitExpiration = patch.permitExpiration;
      }
      break;
    }

    case 'banking': {
      applyText(patch, 'bankName', data, errors, 80);
      applyText(patch, 'accountHolderName', data, errors, 80);
      applyEnum(patch, 'accountType', ACCOUNT_TYPES, data, errors);
      if ('routingNumber' in patch) {
        if (isBlank(patch.routingNumber)) {
          delete sensitive.routingNumber;
          data.routingLast4 = null;
        } else if (!isValidAbaRouting(String(patch.routingNumber).trim())) errors.routingNumber = 'invalid';
        else {
          sensitive.routingNumber = String(patch.routingNumber).trim();
          data.routingLast4 = last4(sensitive.routingNumber);
        }
      }
      if ('accountNumber' in patch) {
        if (isBlank(patch.accountNumber)) {
          delete sensitive.accountNumber;
          data.accountLast4 = null;
          data.accountNumberConfirmed = false;
        } else if (!isValidBankAccountNumber(patch.accountNumber)) errors.accountNumber = 'invalid';
        else {
          const acct = String(patch.accountNumber).trim();
          if (sensitive.accountNumber !== acct) data.accountNumberConfirmed = false;
          sensitive.accountNumber = acct;
          data.accountLast4 = last4(acct);
        }
      }
      if ('accountNumberConfirm' in patch && !isBlank(patch.accountNumberConfirm)) {
        const match = !!sensitive.accountNumber && String(patch.accountNumberConfirm).trim() === sensitive.accountNumber && !errors.accountNumber;
        data.accountNumberConfirmed = match;
        if (!match) errors.accountNumberConfirm = 'mismatch';
      }
      break;
    }

    case 'w9': {
      applyText(patch, 'name', data, errors, 100);
      applyText(patch, 'businessName', data, errors, 100);
      applyEnum(patch, 'taxClassification', W9_CLASSIFICATIONS, data, errors);
      applyEnum(patch, 'llcClassification', W9_LLC_CLASSES, data, errors);
      applyText(patch, 'otherClassification', data, errors, 60);
      // Línea 3b del W-9 (socios/beneficiarios extranjeros): solo aplica a partnership, trust_estate y llc.
      if ('foreignPartners' in patch) {
        const b = patch.foreignPartners === null ? false : toBool(patch.foreignPartners);
        if (b === null) errors.foreignPartners = 'invalid';
        else data.foreignPartners = b;
      }
      if ('exemptPayeeCode' in patch) {
        if (isBlank(patch.exemptPayeeCode)) data.exemptPayeeCode = null;
        else if (/^([1-9]|1[0-3])$/.test(String(patch.exemptPayeeCode).trim())) data.exemptPayeeCode = String(patch.exemptPayeeCode).trim();
        else errors.exemptPayeeCode = 'invalid';
      }
      if ('fatcaCode' in patch) {
        if (isBlank(patch.fatcaCode)) data.fatcaCode = null;
        else if (/^[A-M]$/i.test(String(patch.fatcaCode).trim())) data.fatcaCode = String(patch.fatcaCode).trim().toUpperCase();
        else errors.fatcaCode = 'invalid';
      }
      applyAddress(patch, 'address', data, errors);
      applyEnum(patch, 'tinType', W9_TIN_TYPES, data, errors);
      if ('tin' in patch) {
        const tinType = (data.tinType ?? 'ssn') as string;
        if (isBlank(patch.tin)) {
          delete sensitive.w9Tin;
          data.tinLast4 = null;
        } else {
          // En la casilla "SSN" del W-9 también va el ITIN.
          const ok = tinType === 'ein' ? isValidTaxId('ein', patch.tin) : isValidTaxId('ssn', patch.tin) || isValidTaxId('itin', patch.tin);
          if (!ok) errors.tin = 'invalid';
          else {
            sensitive.w9Tin = normalizeTaxId(patch.tin);
            data.tinLast4 = last4(sensitive.w9Tin);
          }
        }
      }
      if (!data.taxClassification && !('taxClassification' in patch)) data.taxClassification = 'individual';
      break;
    }

    default:
      break;
  }

  return { data, sensitive, errors };
};

const hasFile = (ctx: StepContext, kind: FileKind) => ctx.fileKinds.includes(kind);

/** TIN efectivo del W-9: el del paso w9 o, si no se escribió, el del paso ssn. */
export const effectiveW9Tin = (
  steps: Partial<Record<StepKey, { data?: Record<string, any> }>>,
  sensitive: SensitiveData,
): { tin: string | null; tinType: 'ssn' | 'ein'; prefilled: boolean } => {
  if (sensitive.w9Tin) return { tin: sensitive.w9Tin, tinType: (steps.w9?.data?.tinType ?? 'ssn') as any, prefilled: false };
  if (sensitive.taxId) {
    const type = steps.ssn?.data?.taxIdType === 'ein' ? 'ein' : 'ssn';
    return { tin: sensitive.taxId, tinType: type, prefilled: true };
  }
  return { tin: null, tinType: 'ssn', prefilled: false };
};

/** Validación completa del paso (para marcarlo completo y para enviar). */
export const validateStepComplete = (
  step: StepKey,
  data: Record<string, any>,
  sensitive: SensitiveData,
  ctx: StepContext,
  steps: Partial<Record<StepKey, { data?: Record<string, any> }>> = {},
): FieldErrors => {
  const errors: FieldErrors = {};
  const now = ctx.now ?? new Date();
  data = data ?? {};
  const req = (key: string) => {
    if (isBlank(data[key])) errors[key] = 'required';
  };

  switch (step) {
    case 'language':
      if (!['en', 'es'].includes(data.language)) errors.language = 'required';
      break;

    case 'account':
      req('firstName');
      req('lastName');
      if (isBlank(data.email)) errors.email = 'required';
      else if (!isValidEmail(data.email)) errors.email = 'invalid';
      if (!ctx.phone) errors.phone = 'required';
      break;

    case 'photo':
      if (!hasFile(ctx, 'profile_photo')) errors.profile_photo = 'file_required';
      break;

    case 'identity':
      req('idType');
      if (!sensitive.idNumber) errors.idNumber = 'required';
      if (data.idType === 'passport') req('issuingCountry');
      else if (data.idType) req('issuingState');
      if (isBlank(data.idExpiration)) errors.idExpiration = 'required';
      else if (!isFutureDate(data.idExpiration, now)) errors.idExpiration = 'expired';
      if (!sensitive.dateOfBirth) errors.dateOfBirth = 'required';
      else if (!isAdultBirthDate(sensitive.dateOfBirth, now)) errors.dateOfBirth = 'underage';
      requireAddress(data.address, 'address', errors);
      if (!hasFile(ctx, 'id_front')) errors.id_front = 'file_required';
      if (data.idType && data.idType !== 'passport' && !hasFile(ctx, 'id_back')) errors.id_back = 'file_required';
      break;

    case 'ssn': {
      req('taxIdType');
      if (!sensitive.taxId) errors.taxId = 'required';
      else if (data.taxIdType && !isValidTaxId(data.taxIdType, sensitive.taxId)) errors.taxId = 'invalid';
      if (sensitive.taxId && !data.taxIdConfirmed) errors.taxIdConfirm = 'mismatch';
      break;
    }

    case 'work_permit':
      if (typeof data.needsWorkPermit !== 'boolean') errors.needsWorkPermit = 'required';
      if (data.needsWorkPermit === true) {
        req('permitType');
        if (data.permitType === 'other') req('permitTypeOther');
        if (!sensitive.permitNumber) errors.permitNumber = 'required';
        if (isBlank(data.permitExpiration)) errors.permitExpiration = 'required';
        else if (!isFutureDate(data.permitExpiration, now)) errors.permitExpiration = 'expired';
        if (!hasFile(ctx, 'work_permit')) errors.work_permit = 'file_required';
      }
      break;

    case 'banking':
      req('bankName');
      req('accountHolderName');
      req('accountType');
      if (!sensitive.routingNumber) errors.routingNumber = 'required';
      else if (!isValidAbaRouting(sensitive.routingNumber)) errors.routingNumber = 'invalid';
      if (!sensitive.accountNumber) errors.accountNumber = 'required';
      else if (!data.accountNumberConfirmed) errors.accountNumberConfirm = 'mismatch';
      break;

    case 'w9': {
      req('name');
      req('taxClassification');
      if (data.taxClassification === 'llc') req('llcClassification');
      if (data.taxClassification === 'other') req('otherClassification');
      requireAddress(data.address, 'address', errors);
      const { tin } = effectiveW9Tin({ ...steps, w9: { data } }, sensitive);
      if (!tin) errors.tin = 'required';
      break;
    }

    default:
      break;
  }

  return errors;
};
