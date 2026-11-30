/** Claves fijas de los pasos del wizard (contrato compartido con web/admin). */
export const STEP_KEYS = [
  'language',
  'account',
  'consent',
  'photo',
  'identity',
  'ssn',
  'work_permit',
  'banking',
  'w9',
  'review',
] as const;
export type StepKey = (typeof STEP_KEYS)[number];

/** Pasos que se pueden editar con PATCH /onboarding/me/steps/:stepKey. */
export const EDITABLE_STEPS: readonly StepKey[] = ['language', 'account', 'photo', 'identity', 'ssn', 'work_permit', 'banking', 'w9'];

/** Pasos que requieren el consentimiento firmado (índice >= 3). */
export const STEPS_REQUIRING_CONSENT: readonly StepKey[] = ['photo', 'identity', 'ssn', 'work_permit', 'banking', 'w9', 'review'];

/** Pasos que deben estar completos para enviar (consent y w9 los resuelve el módulo legal). */
export const REQUIRED_DATA_STEPS: readonly StepKey[] = ['language', 'account', 'photo', 'identity', 'ssn', 'work_permit', 'banking', 'w9'];

export const APPLICATION_STATUSES = [
  'draft',
  'submitted',
  'in_review',
  'approved',
  'rejected',
  'needs_changes',
  'withdrawn',
  'purged',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** Estados en los que el aspirante puede editar pasos / subir archivos. */
export const EDITABLE_STATUSES: readonly ApplicationStatus[] = ['draft', 'needs_changes'];

/** Solicitud "abierta": con ese teléfono no se crea otra, se reanuda. */
export const OPEN_STATUSES: readonly ApplicationStatus[] = ['draft', 'submitted', 'in_review', 'needs_changes', 'approved'];

export const FILE_KINDS = ['profile_photo', 'id_front', 'id_back', 'ssn_card', 'work_permit', 'bank_proof'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

/** Máximo de archivos vivos por tipo. Con máximo 1, subir otro reemplaza al anterior. */
export const FILE_KIND_LIMITS: Record<FileKind, number> = {
  profile_photo: 1,
  id_front: 1,
  id_back: 1,
  ssn_card: 2,
  work_permit: 4,
  bank_proof: 2,
};

/** Tipos cuyo contenido equivale a un dato sensible (el rol 9 no puede verlos). */
export const SENSITIVE_FILE_KINDS: readonly FileKind[] = ['ssn_card', 'bank_proof'];

/** Campos que se guardan cifrados (blob `sensitive_enc`) y se pueden revelar. */
export const REVEALABLE_FIELDS = ['ssn', 'accountNumber', 'routingNumber', 'idNumber'] as const;
export type RevealableField = (typeof REVEALABLE_FIELDS)[number];

export const LEGAL_CONSENT_CODE = 'QPS-LEGAL-001';
export const LEGAL_W9_CODES = ['W9', 'W-9', 'IRS-W9'];

/** Tokens de inyección para integrar el módulo legal (ver legal/legal-lookup.ts). */
export const LEGAL_SIGNATURE_LOOKUP = 'LEGAL_SIGNATURE_LOOKUP';
export const PENDING_LEGAL_PROVIDER = 'PENDING_LEGAL_PROVIDER';

export const APPLICANT_AUDIENCE = 'applicant';

export const TRAINING_KEYS = ['app_usage', 'cleaning_tips'] as const;
export const TRAINING_COMPLETE_RATIO = 0.95;

export const USER_ONBOARDING_TRAINING_PENDING = 'training_pending';
export const USER_ONBOARDING_ACTIVE = 'active';
