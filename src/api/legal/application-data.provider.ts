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
 * `cleaner_applications` (del módulo core de onboarding) de forma defensiva,
 * sin depender de su entidad. Al hacer merge, el core puede sustituirla con
 * `{ provide: APPLICATION_DATA_PROVIDER, useExisting: <su servicio> }`.
 *
 * Lo que espera encontrar (prueba varios nombres):
 *  - identidad: first_name/last_name (o full_name), email, phone (o phone_number), language.
 *  - datos de pasos: columna JSON `steps` (o `steps_data`/`step_data`/`data`) con
 *    `{ w9: { data: {...} }, ssn: { data: {...} }, identity: { data: {...} } }`
 *    (también acepta `{ w9: {...} }` sin `data`).
 *  - W-9: name, businessName, taxClassification, llcCode, otherClassification,
 *    foreignPartners, exemptPayeeCode, fatcaCode, address (o street + apt),
 *    cityStateZip (o city + state + zip), accountNumbers, tin, tinType.
 *  - TIN en claro solo si viene en w9.data.tin; si no, columna cifrada
 *    (`tin_enc`/`tax_id_enc`/`ssn_enc`, formato encryptField) y tipo en
 *    `tax_id_type`/`tin_type` o ssn.data.taxIdType.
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
      this.logger.warn(
        'No se pudo leer cleaner_applications (¿tabla aún no creada?)',
      );
      return null;
    }
  }

  async getApplicantIdentity(
    applicationId: string,
  ): Promise<ApplicantIdentity | null> {
    const row = await this.loadRow(applicationId);
    if (!row) return null;
    const fullName =
      pick(row, ['full_name', 'fullName']) ??
      [
        pick(row, ['first_name', 'firstName']),
        pick(row, ['last_name', 'lastName']),
      ]
        .filter(Boolean)
        .join(' ');
    return {
      fullName: String(fullName ?? '').trim(),
      email: pick(row, ['email']) ?? null,
      phone: pick(row, ['phone', 'phone_number', 'phoneNumber']) ?? null,
      language: pick(row, ['language', 'lang']) ?? null,
    };
  }

  async getW9Data(applicationId: string): Promise<W9Data | null> {
    const row = await this.loadRow(applicationId);
    if (!row) return null;
    try {
      const steps =
        parseJson(pick(row, ['steps', 'steps_data', 'step_data', 'data'])) ??
        {};
      const stepData = (key: string) => {
        const s = steps?.[key];
        return (
          (s && typeof s === 'object' && s.data && typeof s.data === 'object'
            ? s.data
            : s) ?? {}
        );
      };
      const w9 = stepData('w9');
      const ssn = stepData('ssn');
      const identity = stepData('identity');
      const residence = identity.address ?? identity.residence ?? identity;

      let tin: string | null = digits(w9.tin);
      if (!tin) {
        const enc =
          pick(row, [
            'tin_enc',
            'tax_id_enc',
            'ssn_enc',
            'tinEnc',
            'taxIdEnc',
          ]) ??
          w9.tinEnc ??
          ssn.tinEnc ??
          ssn.taxIdEnc;
        if (enc) tin = digits(decryptField(String(enc)));
      }
      const tinType = String(
        w9.tinType ??
          pick(row, ['tax_id_type', 'tin_type', 'taxIdType']) ??
          ssn.taxIdType ??
          'ssn',
      ).toLowerCase();

      const address =
        w9.address ??
        [w9.street ?? residence.street, w9.apt ?? residence.apt]
          .filter(Boolean)
          .join(' ');
      const cityStateZip =
        w9.cityStateZip ?? cityLine(w9.city ? w9 : residence);
      const identityModel = await this.getApplicantIdentity(applicationId);

      if (!tin) return null;
      return {
        name: String(w9.name ?? identityModel?.fullName ?? '').trim(),
        businessName: w9.businessName ?? null,
        taxClassification: String(w9.taxClassification ?? 'individual'),
        llcCode: w9.llcCode ?? null,
        otherClassification: w9.otherClassification ?? null,
        foreignPartners: !!w9.foreignPartners,
        exemptPayeeCode: w9.exemptPayeeCode ?? null,
        fatcaCode: w9.fatcaCode ?? null,
        address: String(address ?? '').trim(),
        cityStateZip: String(cityStateZip ?? '').trim(),
        accountNumbers: w9.accountNumbers ?? null,
        tin,
        tinType: (['ssn', 'ein', 'itin'].includes(tinType)
          ? tinType
          : 'ssn') as W9Data['tinType'],
      };
    } catch {
      this.logger.warn('Datos de W-9 ilegibles para la solicitud');
      return null;
    }
  }
}

const pick = (row: Record<string, any>, keys: string[]): any => {
  for (const k of keys)
    if (row?.[k] !== undefined && row?.[k] !== null && row?.[k] !== '')
      return row[k];
  return undefined;
};

const parseJson = (v: unknown): any => {
  if (v == null) return null;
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

const cityLine = (o: any): string => {
  if (!o) return '';
  const cityState = [o.city, o.state].filter(Boolean).join(', ');
  return [cityState, o.zip ?? o.zipCode].filter(Boolean).join(' ');
};
