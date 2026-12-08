import { readFileSync } from 'fs';
import moment from 'moment-timezone';
import {
  PDFDict,
  PDFDocument,
  PDFForm,
  PDFName,
  StandardFonts,
  rgb,
} from 'pdf-lib';

import { W9Data } from './legal.constants';
import { generateTypedSignatureStamp, legalAssetPath } from './legal-pdf.util';
import { sha256Hex } from './legal-html.util';

/**
 * Llenado del W-9 oficial del IRS (Rev. March 2024, src/api/legal/assets/fw9.pdf)
 * con pdf-lib. Los nombres de campo se obtuvieron inspeccionando el AcroForm
 * (ver legal.w9.spec.ts). Se conserva solo la página 1 (el formulario; las
 * páginas 2-6 son instrucciones), se aplana y se quitan XFA y JavaScript.
 */

const P = 'topmostSubform[0].Page1[0].';
const B = `${P}Boxes3a-b_ReadOrder[0].`;
const A = `${P}Address_ReadOrder[0].`;

export const W9_FIELDS = {
  line1Name: `${P}f1_01[0]`,
  line2Business: `${P}f1_02[0]`,
  /** 3a: c1_1[0..6] = individual, C corp, S corp, partnership, trust/estate, LLC, other */
  classification: {
    individual: `${B}c1_1[0]`,
    c_corp: `${B}c1_1[1]`,
    c_corporation: `${B}c1_1[1]`, // alias usado por el core
    s_corp: `${B}c1_1[2]`,
    s_corporation: `${B}c1_1[2]`, // alias usado por el core
    partnership: `${B}c1_1[3]`,
    trust_estate: `${B}c1_1[4]`,
    llc: `${B}c1_1[5]`,
    other: `${B}c1_1[6]`,
  } as Record<string, string>,
  llcCode: `${B}f1_03[0]`,
  otherText: `${B}f1_04[0]`,
  line3bForeignPartners: `${B}c1_2[0]`,
  exemptPayeeCode: `${P}f1_05[0]`,
  fatcaCode: `${P}f1_06[0]`,
  line5Address: `${A}f1_07[0]`,
  line6CityStateZip: `${A}f1_08[0]`,
  requesterNameAddress: `${P}f1_09[0]`,
  line7AccountNumbers: `${P}f1_10[0]`,
  ssn1: `${P}f1_11[0]`,
  ssn2: `${P}f1_12[0]`,
  ssn3: `${P}f1_13[0]`,
  ein1: `${P}f1_14[0]`,
  ein2: `${P}f1_15[0]`,
};

/** Zona "Sign Here" de la página 1 (coordenadas PDF, origen abajo-izquierda). */
export const W9_SIGN_AREA = { x: 122, y: 194, width: 200, height: 22 };
export const W9_DATE_POS = { x: 406, y: 197 };

export const W9_CLASSIFICATIONS = Object.keys(W9_FIELDS.classification);

export const loadW9Template = (): Buffer =>
  readFileSync(legalAssetPath('fw9.pdf'));

export const w9TemplateSha256 = (): string => sha256Hex(loadW9Template());

export interface W9SignatureInput {
  method: 'drawn' | 'typed';
  png?: Buffer;
  typedName?: string;
  signedAt: Date;
  signatureId?: string;
}

/** Helvetica estándar solo codifica WinAnsi: otros caracteres se transliteran (o '?'). */
export const winAnsiSafe = (s: string): string =>
  s
    .normalize('NFC')
    .replace(
      /[^\x20-\x7E\xA0-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/g,
      (ch) => ch.normalize('NFKD').replace(/[^\x20-\x7E]/g, '') || '?',
    );

const digitsOnly = (s: unknown) => String(s ?? '').replace(/\D/g, '');

export const validateW9Data = (data: W9Data): string[] => {
  const errors: string[] = [];
  if (!data?.name?.trim()) errors.push('name');
  if (!W9_CLASSIFICATIONS.includes(String(data?.taxClassification)))
    errors.push('taxClassification');
  if (
    data?.taxClassification === 'llc' &&
    !/^[CSP]$/i.test(String(data.llcCode ?? ''))
  )
    errors.push('llcCode');
  if (!data?.address?.trim()) errors.push('address');
  if (!data?.cityStateZip?.trim()) errors.push('cityStateZip');
  if (digitsOnly(data?.tin).length !== 9) errors.push('tin');
  if (!['ssn', 'ein', 'itin'].includes(String(data?.tinType)))
    errors.push('tinType');
  return errors;
};

/** Quita XFA (pdf-lib no lo soporta y el visor lo preferiría), JavaScript y acciones automáticas. */
const stripActiveContent = (doc: PDFDocument) => {
  const catalog = doc.catalog;
  const acroForm = catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  acroForm?.delete(PDFName.of('XFA'));
  catalog.delete(PDFName.of('OpenAction'));
  catalog.delete(PDFName.of('AA'));
  const names = catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  names?.delete(PDFName.of('JavaScript'));
  names?.delete(PDFName.of('EmbeddedFiles'));
};

/** Llena los campos del AcroForm (sin aplanar). Exportado para testear el mapeo. */
export const applyW9Fields = (form: PDFForm, data: W9Data) => {
  const F = W9_FIELDS;
  const text = (name: string, value: unknown) => {
    const v = winAnsiSafe(String(value ?? '').trim());
    if (v) form.getTextField(name).setText(v);
  };

  text(F.line1Name, data.name);
  text(F.line2Business, data.businessName);
  form.getCheckBox(F.classification[data.taxClassification]).check();
  if (data.taxClassification === 'llc')
    text(F.llcCode, String(data.llcCode).toUpperCase().slice(0, 1));
  if (data.taxClassification === 'other')
    text(F.otherText, data.otherClassification);
  if (
    data.foreignPartners &&
    ['partnership', 'trust_estate', 'llc'].includes(data.taxClassification)
  ) {
    form.getCheckBox(F.line3bForeignPartners).check();
  }
  text(F.exemptPayeeCode, data.exemptPayeeCode);
  text(F.fatcaCode, data.fatcaCode);
  text(F.line5Address, data.address);
  text(F.line6CityStateZip, data.cityStateZip);
  text(F.line7AccountNumbers, data.accountNumbers);

  const tin = digitsOnly(data.tin);
  if (data.tinType === 'ein') {
    text(F.ein1, tin.slice(0, 2));
    text(F.ein2, tin.slice(2));
  } else {
    // SSN e ITIN van en las casillas de "Social security number".
    text(F.ssn1, tin.slice(0, 3));
    text(F.ssn2, tin.slice(3, 5));
    text(F.ssn3, tin.slice(5));
  }
};

/** Exportado para tests. */
export { stripActiveContent };

export const fillW9Pdf = async (
  data: W9Data,
  signature: W9SignatureInput,
): Promise<Buffer> => {
  const errors = validateW9Data(data);
  if (errors.length) throw new Error(`W-9 incompleto: ${errors.join(', ')}`);

  const doc = await PDFDocument.load(loadW9Template());
  stripActiveContent(doc);
  const form = doc.getForm();
  applyW9Fields(form, data);

  const helvetica = await doc.embedFont(StandardFonts.Helvetica);
  form.updateFieldAppearances(helvetica);
  form.flatten();

  // Solo la página 1 (formulario), copiada a un documento nuevo: pdf-lib no descarta
  // objetos huérfanos, así se van XFA, scripts y las páginas de instrucciones.
  const out = await PDFDocument.create();
  const [copied] = await out.copyPages(doc, [0]);
  const page = out.addPage(copied);
  page.node.delete(PDFName.of('AA'));
  const S = W9_SIGN_AREA;

  if (signature.method === 'drawn' && signature.png) {
    const img = await out.embedPng(signature.png);
    const scale = Math.min(S.width / img.width, S.height / img.height);
    page.drawImage(img, {
      x: S.x,
      y: S.y,
      width: img.width * scale,
      height: img.height * scale,
    });
  } else {
    const stampPdf = await generateTypedSignatureStamp(
      String(signature.typedName ?? data.name),
      S.width,
      S.height + 4,
    );
    const [stamp] = await out.embedPdf(stampPdf, [0]);
    page.drawPage(stamp, {
      x: S.x,
      y: S.y - 3,
      width: S.width,
      height: S.height + 4,
    });
  }

  const font = await out.embedFont(StandardFonts.Helvetica);
  const ny = moment(signature.signedAt).tz('America/New_York');
  page.drawText(ny.format('MM/DD/YYYY'), {
    x: W9_DATE_POS.x,
    y: W9_DATE_POS.y,
    size: 10,
    font,
    color: rgb(0, 0, 0),
  });

  const legend =
    `Signed electronically ${moment(signature.signedAt).utc().format('MM/DD/YYYY hh:mm:ss A')} UTC` +
    (signature.signatureId ? ` · Record #${signature.signatureId}` : '') +
    ' · QPS App';
  page.drawText(legend, {
    x: W9_DATE_POS.x - 2,
    y: W9_SIGN_AREA.y - 5,
    size: 4.5,
    font,
    color: rgb(0.25, 0.25, 0.3),
  });

  out.setTitle('Form W-9 (Rev. March 2024) - signed');
  out.setSubject(
    'Request for Taxpayer Identification Number and Certification',
  );
  out.setProducer('QPS App');
  out.setCreator('QPS App');
  out.setKeywords(['W-9', 'QPS']);

  return Buffer.from(await out.save({ useObjectStreams: false }));
};
