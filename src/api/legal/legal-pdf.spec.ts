import { PDFDocument, PDFName } from 'pdf-lib';

import { CONSENT_CODE, W9Data } from './legal.constants';
import { sha256Hex } from './legal-html.util';
import { generateConsentPdf } from './legal-pdf.util';
import { loadSeedDocument } from './legal-seed-data';
import { makeSignaturePng } from './legal-test.helpers';
import {
  applyW9Fields,
  fillW9Pdf,
  loadW9Template,
  validateW9Data,
  W9_FIELDS,
  winAnsiSafe,
} from './w9-pdf.util';

jest.setTimeout(30_000);

const seedDoc = (lang: 'en' | 'es') => {
  const { html, title } = loadSeedDocument(
    `QPS-LEGAL-001-${lang.toUpperCase()}.html`,
  );
  return {
    code: CONSENT_CODE,
    version: '1.0',
    language: lang,
    title,
    html,
    sha256: sha256Hex(html),
    issuedDate: '2026-11-25',
    effectiveDate: '2026-12-01',
  };
};

const baseSig = {
  id: '77',
  fullName: 'Jane Q. Doe',
  signedAt: new Date('2026-12-02T15:04:05Z'),
  ip: '203.0.113.9',
  userAgent: 'jest',
  applicationId: '5',
};

describe('consent PDF', () => {
  it('genera un PDF válido con el código del documento (firma escrita, EN)', async () => {
    const pdf = await generateConsentPdf({
      document: seedDoc('en'),
      signature: { ...baseSig, method: 'typed', typedName: 'Jane Q. Doe' },
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.includes(Buffer.from(CONSENT_CODE))).toBe(true);
    const parsed = await PDFDocument.load(pdf);
    expect(parsed.getPageCount()).toBeGreaterThanOrEqual(3);
    expect(parsed.getTitle()).toContain('QPS-LEGAL-001 v1.0 (EN)');
    expect(parsed.getKeywords()).toContain(seedDoc('en').sha256);
  });

  it('genera el PDF con firma dibujada (ES)', async () => {
    const png = await makeSignaturePng();
    const pdf = await generateConsentPdf({
      document: seedDoc('es'),
      signature: { ...baseSig, method: 'drawn', png },
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const parsed = await PDFDocument.load(pdf);
    expect(parsed.getTitle()).toContain('(ES)');
  });
});

const w9Data: W9Data = {
  name: 'Jane Q. Doe',
  businessName: 'Doe Cleaning',
  taxClassification: 'llc',
  llcCode: 's',
  exemptPayeeCode: '5',
  fatcaCode: 'A',
  address: '100 Main St Apt 2',
  cityStateZip: 'Orlando, FL 32801',
  tin: '123-45-6789',
  tinType: 'ssn',
  foreignPartners: true,
};

describe('W-9', () => {
  it('la plantilla oficial tiene los campos esperados (Rev. March 2024)', async () => {
    const doc = await PDFDocument.load(loadW9Template());
    const names = doc
      .getForm()
      .getFields()
      .map((f) => f.getName());
    const expected = [
      W9_FIELDS.line1Name,
      W9_FIELDS.line2Business,
      ...Object.values(W9_FIELDS.classification),
      W9_FIELDS.llcCode,
      W9_FIELDS.otherText,
      W9_FIELDS.line3bForeignPartners,
      W9_FIELDS.exemptPayeeCode,
      W9_FIELDS.fatcaCode,
      W9_FIELDS.line5Address,
      W9_FIELDS.line6CityStateZip,
      W9_FIELDS.requesterNameAddress,
      W9_FIELDS.line7AccountNumbers,
      W9_FIELDS.ssn1,
      W9_FIELDS.ssn2,
      W9_FIELDS.ssn3,
      W9_FIELDS.ein1,
      W9_FIELDS.ein2,
    ];
    for (const n of expected) expect(names).toContain(n);
    expect(doc.getTitle()).toBe('Form W-9 (Rev. March 2024)');
  });

  it('mapea los datos a los campos correctos (SSN y LLC)', async () => {
    const doc = await PDFDocument.load(loadW9Template());
    const form = doc.getForm();
    applyW9Fields(form, w9Data);
    const t = (n: string) => form.getTextField(n).getText();
    expect(t(W9_FIELDS.line1Name)).toBe('Jane Q. Doe');
    expect(t(W9_FIELDS.line2Business)).toBe('Doe Cleaning');
    expect(form.getCheckBox(W9_FIELDS.classification.llc).isChecked()).toBe(
      true,
    );
    expect(
      form.getCheckBox(W9_FIELDS.classification.individual).isChecked(),
    ).toBe(false);
    expect(t(W9_FIELDS.llcCode)).toBe('S');
    expect(form.getCheckBox(W9_FIELDS.line3bForeignPartners).isChecked()).toBe(
      true,
    );
    expect(t(W9_FIELDS.exemptPayeeCode)).toBe('5');
    expect(t(W9_FIELDS.fatcaCode)).toBe('A');
    expect(t(W9_FIELDS.line5Address)).toBe('100 Main St Apt 2');
    expect(t(W9_FIELDS.line6CityStateZip)).toBe('Orlando, FL 32801');
    expect([t(W9_FIELDS.ssn1), t(W9_FIELDS.ssn2), t(W9_FIELDS.ssn3)]).toEqual([
      '123',
      '45',
      '6789',
    ]);
    expect(t(W9_FIELDS.ein1)).toBeUndefined();
  });

  it('EIN va en las casillas de EIN; individual marca la casilla 1', async () => {
    const doc = await PDFDocument.load(loadW9Template());
    const form = doc.getForm();
    applyW9Fields(form, {
      ...w9Data,
      taxClassification: 'individual',
      llcCode: null,
      foreignPartners: true,
      tin: '12-3456789',
      tinType: 'ein',
    });
    expect(
      form.getCheckBox(W9_FIELDS.classification.individual).isChecked(),
    ).toBe(true);
    expect(form.getCheckBox(W9_FIELDS.line3bForeignPartners).isChecked()).toBe(
      false,
    );
    expect(form.getTextField(W9_FIELDS.ein1).getText()).toBe('12');
    expect(form.getTextField(W9_FIELDS.ein2).getText()).toBe('3456789');
    expect(form.getTextField(W9_FIELDS.ssn1).getText()).toBeUndefined();
  });

  it('genera el W-9 aplanado, 1 página, sin XFA ni JavaScript (firma escrita y dibujada)', async () => {
    for (const signature of [
      { method: 'typed' as const, typedName: 'Jane Q. Doe' },
      { method: 'drawn' as const, png: await makeSignaturePng() },
    ]) {
      const pdf = await fillW9Pdf(
        { ...w9Data, name: 'Zoë Nguyễn' },
        { ...signature, signedAt: new Date(), signatureId: '9' },
      );
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      const parsed = await PDFDocument.load(pdf);
      expect(parsed.getPageCount()).toBe(1);
      expect(parsed.getForm().getFields()).toHaveLength(0);
      const acro = parsed.catalog.lookup(PDFName.of('AcroForm')) as any;
      expect(acro?.get?.(PDFName.of('XFA'))).toBeUndefined();
      expect(pdf.includes(Buffer.from('/JavaScript'))).toBe(false);
      expect(pdf.includes(Buffer.from('/OpenAction'))).toBe(false);
    }
  });

  it('valida datos incompletos', () => {
    expect(
      validateW9Data({
        ...w9Data,
        tin: '123',
        taxClassification: 'xx',
        address: '',
      }),
    ).toEqual(['taxClassification', 'address', 'tin']);
    expect(validateW9Data({ ...w9Data, llcCode: null })).toEqual(['llcCode']);
    expect(winAnsiSafe('Nguyễn Zoë')).toBe('Nguyen Zoë');
  });
});
