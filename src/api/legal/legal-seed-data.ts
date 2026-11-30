import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

import { CONSENT_CODE } from './legal.constants';
import { extractBodyFragment, extractTitle } from './legal-html.util';

/** Ruta de los HTML fuente (copiados de los originales del cliente). */
export const legalSeedPath = (file: string): string => {
  const candidates = [
    join(process.cwd(), 'src', 'api', 'legal', 'seed', file),
    join(__dirname, 'seed', file),
  ];
  return candidates.find((p) => existsSync(p)) ?? candidates[0];
};

export const LEGAL_SEED_DOCUMENTS = [
  {
    file: 'QPS-LEGAL-001-EN.html',
    code: CONSENT_CODE,
    version: '1.0',
    language: 'en',
  },
  {
    file: 'QPS-LEGAL-001-ES.html',
    code: CONSENT_CODE,
    version: '1.0',
    language: 'es',
  },
].map((d) => ({ ...d, issuedDate: '2026-11-25', effectiveDate: '2026-12-01' }));

/** Lee un HTML fuente y lo deja como se guarda/sirve (fragmento de <body> saneado). */
export const loadSeedDocument = (file: string) => {
  const html = extractBodyFragment(readFileSync(legalSeedPath(file), 'utf8'));
  return { html, title: extractTitle(html) ?? CONSENT_CODE };
};
