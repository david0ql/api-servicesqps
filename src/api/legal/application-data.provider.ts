import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { decryptField } from '../../common/crypto/field-crypto';
import {
  ApplicantIdentity,
  ApplicationDataProvider,
  W9Data,
} from './legal.constants';

/**
 * Implementación de respaldo de APPLICATION_DATA_PROVIDER: lee la tabla
 * `cleaner_applications` del core de onboarding con SQL crudo (sin depender de
 * su entidad). Al integrar, el core puede sustituirla con
 * `{ provide: APPLICATION_DATA_PROVIDER, useExisting: <su servicio> }`.
 *
 * Formato esperado (el del core en feat/onb-api-core):
 *  - first_name, last_name, email, phone, language.
 *  - `steps` (JSON longtext): { [stepKey]: { complete, data } }. Para el W-9 usa
 *    steps.w9.data = { name, businessName, taxClassification ('individual' |
 *    'c_corporation' | 's_corporation' | 'partnership' | 'trust_estate' | 'llc' |
 *    'other'), llcClassification ('C'|'S'|'P'), otherClassification,
 *    exemptPayeeCode, fatcaCode, address: { street, apt, city, state, zip },
 *    tinType ('ssn'|'ein'), foreignPartners?, accountNumbers? }.
 *    Si w9.data.address falta, usa steps.identity.data.address.
 *  - `sensitive_enc` (encryptField de un JSON): { w9Tin?, taxId? }. TIN efectivo =
 *    w9Tin (tipo w9.data.tinType) o taxId (tipo steps.ssn.data.taxIdType).
 * Nunca registra valores; ante cualquier error devuelve null.
 */
@Injectable()
export class CleanerApplicationsDataProvider implements ApplicationDataProvider {
  private readonly logger = new Logger(CleanerApplicationsDataProvider.name);

  constructor(private readonly dataSource: DataSource) {}

  private async loadRow(
    applicationId: string,
  ): Promise<Record<string, any> | null> {
    try {
      const rows = await this.dataSource.query(
        'SELECT * FROM `cleaner_applications` WHERE `id` = ? LIMIT 1',
        [applicationId],
      );
      return rows?.[0] ?? null;
    } catch {
      this.logger.warn('No se pudo leer cleaner_applications');
      return null;
    }
  }

  async getApplicantIdentity(
    applicationId: string,
  ): Promise<ApplicantIdentity | null> {
    const row = await this.loadRow(applicationId);
    return row ? identityFromRow(row) : null;
  }

  async getW9Data(applicationId: string): Promise<W9Data | null> {
    const row = await this.loadRow(applicationId);
    if (!row) return null;
    try {
      return w9FromRow(row);
    } catch {
      this.logger.warn('Datos de W-9 ilegibles para la solicitud');
      return null;
    }
  }
}

export const identityFromRow = (
  row: Record<string, any>,
): ApplicantIdentity => ({
  fullName: String(
    row.full_name ??
      [row.first_name, row.last_name].filter(Boolean).join(' ') ??
      '',
  ).trim(),
  email: row.email ?? null,
  phone: row.phone ?? row.phone_number ?? null,
  language: row.language ?? null,
});

/** Mapea una fila de cleaner_applications a W9Data (exportado para tests). */
export const w9FromRow = (row: Record<string, any>): W9Data | null => {
  const steps = parseJson(row.steps) ?? {};
  const stepData = (key: string): Record<string, any> => {
    const s = steps?.[key];
    if (!s || typeof s !== 'object') return {};
    return s.data && typeof s.data === 'object' ? s.data : s;
  };
  const w9 = stepData('w9');
  const ssn = stepData('ssn');
  const identity = stepData('identity');

  const sensitive = row.sensitive_enc
    ? (parseJson(decryptField(String(row.sensitive_enc))) ?? {})
    : {};

  let tin: string | null = null;
  let tinType: string = 'ssn';
  if (sensitive.w9Tin) {
    tin = digits(sensitive.w9Tin);
    tinType = w9.tinType ?? 'ssn';
  } else if (sensitive.taxId) {
    tin = digits(sensitive.taxId);
    tinType = ssn.taxIdType ?? 'ssn';
  }
  if (!tin) return null;

  const addr =
    w9.address && typeof w9.address === 'object'
      ? w9.address
      : identity.address && typeof identity.address === 'object'
        ? identity.address
        : {};
  const line5 =
    typeof w9.address === 'string'
      ? w9.address
      : [addr.street, addr.apt].filter(Boolean).join(' ');
  const cityState = [addr.city, addr.state].filter(Boolean).join(', ');
  const line6 =
    w9.cityStateZip ?? [cityState, addr.zip].filter(Boolean).join(' ');

  const name = w9.name ?? identityFromRow(row).fullName ?? '';

  return {
    name: String(name).trim(),
    businessName: w9.businessName ?? null,
    taxClassification: String(w9.taxClassification ?? 'individual'),
    llcCode: w9.llcClassification ?? w9.llcCode ?? null,
    otherClassification: w9.otherClassification ?? null,
    foreignPartners: !!w9.foreignPartners,
    exemptPayeeCode: w9.exemptPayeeCode ?? null,
    fatcaCode: w9.fatcaCode ?? null,
    address: String(line5 ?? '').trim(),
    cityStateZip: String(line6 ?? '').trim(),
    accountNumbers: w9.accountNumbers ?? null,
    tin,
    tinType: (['ssn', 'ein', 'itin'].includes(String(tinType))
      ? tinType
      : 'ssn') as W9Data['tinType'],
  };
};

const parseJson = (v: unknown): any => {
  if (v == null || v === '') return null;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(String(v));
  } catch {
    return null;
  }
};

const digits = (v: unknown): string | null => {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length ? d : null;
};
