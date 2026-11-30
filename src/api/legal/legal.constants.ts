/** Código del consentimiento de datos personales (paso `consent` del onboarding). */
export const CONSENT_CODE = 'QPS-LEGAL-001';
/** Código de las firmas de W-9 en legal_signatures. */
export const W9_CODE = 'W9';
export const W9_VERSION = 'Rev. March 2024';

export const LEGAL_LANGUAGES = ['en', 'es'] as const;
export type LegalLanguage = (typeof LEGAL_LANGUAGES)[number];

export const OFFICIAL_HEADER_COMPANY = 'QUALITY PROPERTY SERVICES FL, LLC';
export const OFFICIAL_HEADER_TITLE =
  'QPS APP – PERSONAL DATA PROTECTION & CONSENT AGREEMENT';
export const OFFICIAL_FOOTER = 'www.qps1.net · info@qps1.net';
export const LEGAL_JURISDICTION = 'Florida, USA';

export const normalizeLanguage = (
  lang: unknown,
  fallback: LegalLanguage = 'en',
): LegalLanguage => {
  const v = String(lang ?? '')
    .trim()
    .toLowerCase()
    .slice(0, 2);
  return (LEGAL_LANGUAGES as readonly string[]).includes(v)
    ? (v as LegalLanguage)
    : fallback;
};

// ---------------------------------------------------------------- Providers (contrato con el core)

/** Datos del W-9 (paso `w9`) + TIN en claro (paso `ssn`). */
export interface W9Data {
  name: string;
  businessName?: string | null;
  /** individual | c_corp | s_corp | partnership | trust_estate | llc | other */
  taxClassification: string;
  /** Solo LLC: C | S | P */
  llcCode?: string | null;
  /** Solo 'other': texto libre */
  otherClassification?: string | null;
  /** 3b: socios/beneficiarios extranjeros (solo partnership/trust/llc) */
  foreignPartners?: boolean | null;
  exemptPayeeCode?: string | null;
  fatcaCode?: string | null;
  /** Línea 5: número, calle, apt */
  address: string;
  /** Línea 6: ciudad, estado, ZIP */
  cityStateZip: string;
  /** Línea 7 (opcional) */
  accountNumbers?: string | null;
  tin: string;
  tinType: 'ssn' | 'ein' | 'itin';
}

export interface ApplicantIdentity {
  fullName: string;
  email: string | null;
  phone: string | null;
  language: string | null;
}

export interface ApplicationDataProvider {
  getW9Data(applicationId: string): Promise<W9Data | null>;
  getApplicantIdentity(
    applicationId: string,
  ): Promise<ApplicantIdentity | null>;
}

export const APPLICATION_DATA_PROVIDER = 'APPLICATION_DATA_PROVIDER';

export interface LegalDocumentSummary {
  id: string;
  code: string;
  version: string;
  language: string;
  title: string;
  html: string;
  sha256: string;
  effectiveDate: string;
  issuedDate: string | null;
  requiresReacceptance: boolean;
  availableLanguages: string[];
}

export interface PendingLegalProvider {
  getPendingForUser(
    userId: string,
    preferredLanguage?: string | null,
  ): Promise<LegalDocumentSummary[]>;
}

export const PENDING_LEGAL_PROVIDER = 'PENDING_LEGAL_PROVIDER';
