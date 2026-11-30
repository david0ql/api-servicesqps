import type { IncomingHttpHeaders } from 'http';

import { LegalDocumentsEntity } from '../../entities/legal_documents.entity';
import { LegalDocumentSummary, normalizeLanguage } from './legal.constants';

/**
 * Lógica pura (testeable sin BD): selección de versión activa y documentos
 * pendientes de re-aceptación.
 */

type DocLike = Pick<
  LegalDocumentsEntity,
  | 'id'
  | 'code'
  | 'version'
  | 'language'
  | 'title'
  | 'html'
  | 'sha256'
  | 'effectiveDate'
  | 'issuedDate'
  | 'isActive'
  | 'requiresReacceptance'
  | 'createdAt'
>;

/** Compara versiones tipo "1.0", "1.10", "2" numéricamente por segmentos. */
export const compareVersions = (a: string, b: string): number => {
  const pa = String(a)
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const pb = String(b)
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
};

/**
 * Versión activa para code+language. Si por un error de datos hubiera más de
 * una activa, gana la versión más alta (y luego la más reciente).
 */
export const selectActiveDocument = <T extends DocLike>(
  docs: T[],
  code: string,
  language: string,
): T | null => {
  const candidates = docs.filter(
    (d) => d.isActive && d.code === code && d.language === language,
  );
  if (!candidates.length) return null;
  return [...candidates].sort(
    (a, b) =>
      compareVersions(b.version, a.version) ||
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )[0];
};

export const toLegalSummary = (
  doc: DocLike,
  availableLanguages: string[] = [doc.language],
): LegalDocumentSummary => ({
  id: String(doc.id),
  code: doc.code,
  version: doc.version,
  language: doc.language,
  title: doc.title,
  html: doc.html,
  sha256: doc.sha256,
  effectiveDate: doc.effectiveDate,
  issuedDate: doc.issuedDate ?? null,
  requiresReacceptance: !!doc.requiresReacceptance,
  availableLanguages,
});

export interface SignatureLike {
  code: string;
  version: string;
  language?: string;
}

/**
 * Pendientes de un usuario: por cada código con versiones activas que exigen
 * re-aceptación, si el usuario no firmó ESA versión (en cualquier idioma), se
 * devuelve el documento en su idioma preferido (o en el otro si no existe).
 */
export const computePendingLegal = <T extends DocLike>(
  activeDocs: T[],
  signatures: SignatureLike[],
  preferredLanguage: string,
): LegalDocumentSummary[] => {
  const lang = normalizeLanguage(preferredLanguage);
  const signed = new Set(signatures.map((s) => `${s.code}::${s.version}`));
  const byCode = new Map<string, T[]>();
  for (const d of activeDocs) {
    if (!d.isActive || !d.requiresReacceptance) continue;
    if (signed.has(`${d.code}::${d.version}`)) continue;
    byCode.set(d.code, [...(byCode.get(d.code) ?? []), d]);
  }

  const out: LegalDocumentSummary[] = [];
  for (const [, docs] of [...byCode.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const chosen =
      docs.find((d) => d.language === lang) ??
      docs.find((d) => d.language === 'en') ??
      docs[0];
    const languages = docs
      .filter((d) => d.version === chosen.version)
      .map((d) => d.language)
      .sort();
    out.push(toLegalSummary(chosen, languages));
  }
  return out;
};

/** IP del cliente: primer valor de X-Forwarded-For (detrás de nginx) o la del socket. */
export const clientIp = (req: {
  headers?: IncomingHttpHeaders;
  ip?: string;
  socket?: { remoteAddress?: string };
}): string | null => {
  const xff = req?.headers?.['x-forwarded-for'];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
  const ip = first || req?.ip || req?.socket?.remoteAddress || null;
  return ip ? String(ip).slice(0, 64) : null;
};

export const clientUserAgent = (req: {
  headers?: IncomingHttpHeaders;
}): string | null => {
  const ua = req?.headers?.['user-agent'];
  return ua
    ? String(ua)
        .replace(/[\u0000-\u001f]/g, '')
        .slice(0, 500)
    : null;
};
