import { existsSync } from 'fs';
import { join } from 'path';
import moment from 'moment-timezone';
import PdfPrinter from 'pdfmake';
import type { TDocumentDefinitions } from 'pdfmake/interfaces';

// Los tipos de pdfmake no modelan bien columnas/svg anidados: el contenido se arma como objetos planos.
type Content = any;

import { fonts as baseFonts } from '../../printer/printer.service';
import {
  LEGAL_JURISDICTION,
  OFFICIAL_FOOTER,
  OFFICIAL_HEADER_COMPANY,
  OFFICIAL_HEADER_TITLE,
} from './legal.constants';
import {
  extractFinalDeclarations,
  htmlToBlocks,
  LegalBlock,
  TextRun,
} from './legal-html.util';

/** Ruta de un asset del módulo (fw9.pdf, fuentes). Funciona desde src (ts-node/jest) y desde dist. */
export const legalAssetPath = (...parts: string[]): string => {
  const candidates = [
    join(process.cwd(), 'src', 'api', 'legal', 'assets', ...parts),
    join(__dirname, 'assets', ...parts),
  ];
  return candidates.find((p) => existsSync(p)) ?? candidates[0];
};

const fontPath = (p: string) =>
  p.startsWith('/') ? p : join(process.cwd(), p);

/** Fuentes de reportes (Roboto) + cursiva OFL para firmas escritas. */
export const legalPdfFonts = () => ({
  Roboto: {
    normal: fontPath(baseFonts.Roboto.normal),
    bold: fontPath(baseFonts.Roboto.bold),
    italics: fontPath(baseFonts.Roboto.italics),
    bolditalics: fontPath(baseFonts.Roboto.bolditalics),
  },
  Signature: {
    normal: legalAssetPath('fonts', 'GreatVibes-Regular.ttf'),
    bold: legalAssetPath('fonts', 'GreatVibes-Regular.ttf'),
    italics: legalAssetPath('fonts', 'GreatVibes-Regular.ttf'),
    bolditalics: legalAssetPath('fonts', 'GreatVibes-Regular.ttf'),
  },
});

let printer: PdfPrinter | null = null;
const getPrinter = () => (printer ??= new PdfPrinter(legalPdfFonts()));

export const renderPdf = (
  docDefinition: TDocumentDefinitions,
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    try {
      const doc = getPrinter().createPdfKitDocument(docDefinition);
      const chunks: Buffer[] = [];
      doc.on('data', (c) =>
        chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)),
      );
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.end();
    } catch (e) {
      reject(e);
    }
  });

// ---------------------------------------------------------------- Consentimiento firmado

export interface ConsentPdfInput {
  document: {
    code: string;
    version: string;
    language: string;
    title: string;
    html: string;
    sha256: string;
    issuedDate: string | null;
    effectiveDate: string;
  };
  signature: {
    id: string;
    fullName: string;
    method: 'drawn' | 'typed';
    png?: Buffer;
    typedName?: string;
    signedAt: Date;
    ip: string | null;
    userAgent: string | null;
    applicationId?: string | null;
    userId?: string | null;
    email?: string | null;
    /** Idioma en que se leyó (se firma la versión en inglés). */
    readingLanguage?: string | null;
  };
}

const LABELS = {
  en: {
    code: 'Document code',
    version: 'Version',
    language: 'Language',
    issued: 'Issue date',
    effective: 'Effective date',
    jurisdiction: 'Jurisdiction',
    sha: 'Document SHA-256',
    languageName: 'English',
    record: 'ELECTRONIC SIGNATURE RECORD',
    declarations: 'Declarations accepted by the signer',
    signer: 'Full legal name',
    signature: 'Electronic signature',
    signedElectronically: 'Signed electronically',
    drawn: 'Handwritten signature drawn on screen',
    typed: 'Typed signature (full name)',
    dateUtc: 'Date/time (UTC)',
    dateNy: 'Date/time (America/New_York)',
    applicationId: 'Application ID',
    userId: 'QPS user ID',
    signatureId: 'Signature record ID',
    ip: 'IP address',
    userAgent: 'Device / browser',
    email: 'Email',
    notice:
      'This record was generated automatically by the QPS App at the moment of signature. The SHA-256 hash identifies the exact text that was displayed to and accepted by the signer.',
    page: (c: number, t: number) => `Page ${c} of ${t}`,
  },
  es: {
    code: 'Código del documento',
    version: 'Versión',
    language: 'Idioma',
    issued: 'Fecha de emisión',
    effective: 'Fecha de vigencia',
    jurisdiction: 'Jurisdicción',
    sha: 'SHA-256 del documento',
    languageName: 'Español',
    record: 'REGISTRO DE FIRMA ELECTRÓNICA',
    declarations: 'Declaraciones aceptadas por el firmante',
    signer: 'Nombre completo',
    signature: 'Firma electrónica',
    signedElectronically: 'Firmado electrónicamente',
    drawn: 'Firma manuscrita dibujada en pantalla',
    typed: 'Firma escrita (nombre completo)',
    dateUtc: 'Fecha/hora (UTC)',
    dateNy: 'Fecha/hora (America/New_York)',
    applicationId: 'ID de solicitud',
    userId: 'ID de usuario QPS',
    signatureId: 'ID del registro de firma',
    ip: 'Dirección IP',
    userAgent: 'Dispositivo / navegador',
    email: 'Correo electrónico',
    notice:
      'Este registro fue generado automáticamente por la App QPS en el momento de la firma. El hash SHA-256 identifica el texto exacto mostrado y aceptado por el firmante.',
    // Requisito del cliente: "Page X of Y" en ambos idiomas.
    page: (c: number, t: number) => `Page ${c} of ${t}`,
  },
};

const CHECKBOX_SVG =
  '<svg width="11" height="11" viewBox="0 0 11 11"><rect x="0.5" y="0.5" width="10" height="10" fill="#ffffff" stroke="#173650" stroke-width="1"/><path d="M2.2 5.6 L4.4 7.9 L8.8 2.8" fill="none" stroke="#173650" stroke-width="1.6"/></svg>';

const runsToPdf = (runs: TextRun[]) =>
  runs.map((r) => ({
    text: r.text,
    ...(r.bold ? { bold: true } : {}),
    ...(r.italics ? { italics: true } : {}),
  }));

const blocksToContent = (blocks: LegalBlock[]): Content[] =>
  blocks
    // El encabezado/pie del HTML se reemplazan por el encabezado oficial y el pie del PDF.
    .filter((b) => b.section !== 'footer')
    .map((b): Content => {
      if (b.type === 'list') {
        const items = b.items.map((it) => ({
          text: runsToPdf(it),
          margin: [0, 1, 0, 1],
        }));
        return b.ordered
          ? { ol: items, margin: [8, 2, 0, 6] }
          : { ul: items, margin: [8, 2, 0, 6] };
      }
      if (b.type === 'h1') return { text: runsToPdf(b.runs), style: 'h1' };
      if (b.type === 'h2' || b.type === 'h3')
        return { text: runsToPdf(b.runs), style: 'h2' };
      return {
        text: runsToPdf(b.runs),
        style: b.section === 'header' ? 'headerMeta' : 'p',
      };
    });

const fmt = (d: Date, tz: string) =>
  moment(d).tz(tz).format('MM/DD/YYYY hh:mm:ss A z');

export const buildConsentDocDefinition = (
  input: ConsentPdfInput,
): TDocumentDefinitions => {
  const { document: doc, signature: sig } = input;
  const L = doc.language === 'es' ? LABELS.es : LABELS.en;
  const declarations = extractFinalDeclarations(doc.html);
  // El HTML trae su propio encabezado (empresa/título/código): solo se omite la línea de empresa
  // duplicada; el título y la línea de versión se conservan como texto completo del documento.
  const blocks = htmlToBlocks(doc.html).filter(
    (b) =>
      !(
        b.section === 'header' &&
        b.type === 'p' &&
        b.runs.length === 1 &&
        b.runs[0].text.trim() === OFFICIAL_HEADER_COMPANY
      ),
  );

  const metaRow = (label: string, value: string) => [
    { text: label, bold: true, color: '#173650' },
    { text: value || '—' },
  ];

  const signatureVisual: Content =
    sig.method === 'drawn' && sig.png
      ? {
          image: `data:image/png;base64,${sig.png.toString('base64')}`,
          fit: [220, 70],
          margin: [0, 2, 0, 2],
        }
      : {
          text: sig.typedName || sig.fullName,
          font: 'Signature',
          // Cabe en una línea de ~300pt: nombres largos se achican.
          fontSize: Math.max(
            14,
            Math.min(
              28,
              Math.floor(
                620 / Math.max(1, (sig.typedName || sig.fullName).length),
              ),
            ),
          ),
          color: '#0d1f33',
          margin: [0, 2, 0, 0],
        };

  const recordRows: string[][] = [
    [L.signer, sig.fullName],
    [L.dateUtc, fmt(sig.signedAt, 'UTC')],
    [L.dateNy, fmt(sig.signedAt, 'America/New_York')],
    ...(sig.applicationId
      ? [[L.applicationId, String(sig.applicationId)]]
      : []),
    ...(sig.userId ? [[L.userId, String(sig.userId)]] : []),
    ...(sig.email ? [[L.email, sig.email]] : []),
    [L.signatureId, String(sig.id)],
    [L.ip, sig.ip || '—'],
    [L.userAgent, (sig.userAgent || '—').slice(0, 200)],
    [L.code, `${doc.code} · ${L.version} ${doc.version} · ${L.languageName}`],
    [L.sha, doc.sha256],
  ];

  return {
    pageSize: 'LETTER',
    pageMargins: [54, 72, 54, 60],
    info: {
      title: `${doc.code} v${doc.version} (${doc.language.toUpperCase()}) - signed`,
      subject: `${OFFICIAL_HEADER_COMPANY} — ${OFFICIAL_HEADER_TITLE}`,
      author: OFFICIAL_HEADER_COMPANY,
      keywords: `${doc.code} ${doc.version} ${doc.sha256}`,
    },
    header: (currentPage: number) =>
      currentPage === 1
        ? null
        : {
            margin: [54, 28, 54, 0],
            columns: [
              {
                text: `${OFFICIAL_HEADER_COMPANY} — ${OFFICIAL_HEADER_TITLE}`,
                fontSize: 7,
                color: '#6b7785',
              },
              {
                text: `${doc.code} v${doc.version}`,
                fontSize: 7,
                color: '#6b7785',
                alignment: 'right',
                width: 110,
              },
            ],
          },
    footer: (currentPage: number, pageCount: number) => ({
      margin: [54, 18, 54, 0],
      columns: [
        { text: OFFICIAL_FOOTER, fontSize: 8, color: '#6b7785' },
        {
          text: `${doc.code} v${doc.version}`,
          fontSize: 8,
          color: '#6b7785',
          alignment: 'center',
        },
        {
          text: L.page(currentPage, pageCount),
          fontSize: 8,
          color: '#6b7785',
          alignment: 'right',
        },
      ],
    }),
    content: [
      {
        stack: [
          {
            text: OFFICIAL_HEADER_COMPANY,
            bold: true,
            fontSize: 13,
            color: '#173650',
            alignment: 'center',
          },
          {
            text: OFFICIAL_HEADER_TITLE,
            bold: true,
            fontSize: 11,
            color: '#173650',
            alignment: 'center',
            margin: [0, 2, 0, 0],
          },
        ],
        margin: [0, -30, 0, 8],
      },
      {
        canvas: [
          {
            type: 'line',
            x1: 0,
            y1: 0,
            x2: 504,
            y2: 0,
            lineWidth: 2,
            lineColor: '#173650',
          },
        ],
        margin: [0, 0, 0, 8],
      },
      {
        table: {
          widths: [120, '*'],
          body: [
            metaRow(L.code, doc.code),
            metaRow(L.version, doc.version),
            metaRow(
              L.language,
              `${L.languageName} (${doc.language.toUpperCase()})`,
            ),
            ...(input.signature.readingLanguage && input.signature.readingLanguage !== doc.language
              ? [metaRow('Read in', input.signature.readingLanguage === 'es' ? 'Spanish (ES) — signed in the English version, which prevails (clause 16)' : String(input.signature.readingLanguage))]
              : []),
            metaRow(L.issued, doc.issuedDate ?? ''),
            metaRow(L.effective, doc.effectiveDate),
            metaRow(L.jurisdiction, LEGAL_JURISDICTION),
            metaRow(L.sha, doc.sha256),
          ],
        },
        layout: 'lightHorizontalLines',
        fontSize: 8.5,
        margin: [0, 0, 0, 12],
      },
      ...blocksToContent(blocks),
      {
        stack: [
          { text: L.record, style: 'h2', margin: [0, 0, 0, 6] },
          {
            text: L.declarations,
            bold: true,
            fontSize: 9,
            margin: [0, 0, 0, 4],
          },
          ...declarations.map((d) => ({
            columns: [
              { svg: CHECKBOX_SVG, width: 14 },
              { text: d, fontSize: 9.5 },
            ],
            columnGap: 4,
            margin: [0, 1, 0, 3],
          })),
          {
            margin: [0, 10, 0, 4],
            columns: [
              {
                width: 320,
                stack: [
                  {
                    text: L.signature,
                    bold: true,
                    fontSize: 9,
                    color: '#173650',
                  },
                  signatureVisual,
                  {
                    canvas: [
                      {
                        type: 'line',
                        x1: 0,
                        y1: 0,
                        x2: 300,
                        y2: 0,
                        lineWidth: 0.8,
                        lineColor: '#202a35',
                      },
                    ],
                  },
                  {
                    text: `${L.signedElectronically} · ${sig.method === 'drawn' ? L.drawn : L.typed}`,
                    fontSize: 7.5,
                    italics: true,
                    color: '#4a5563',
                    margin: [0, 2, 0, 0],
                  },
                ],
              },
              { width: '*', text: '' },
            ],
          },
          {
            table: {
              widths: [150, '*'],
              body: recordRows.map(([k, v]) => [
                { text: k, bold: true, color: '#173650' },
                { text: v },
              ]),
            },
            layout: 'lightHorizontalLines',
            fontSize: 8.5,
            margin: [0, 6, 0, 6],
          },
          { text: L.notice, fontSize: 7.5, italics: true, color: '#4a5563' },
        ],
        unbreakable: false,
        margin: [0, 16, 0, 0],
      },
    ],
    defaultStyle: {
      font: 'Roboto',
      fontSize: 9.5,
      lineHeight: 1.2,
      color: '#202a35',
    },
    styles: {
      h1: { fontSize: 13, bold: true, color: '#173650', margin: [0, 2, 0, 4] },
      h2: {
        fontSize: 10.5,
        bold: true,
        color: '#173650',
        margin: [0, 9, 0, 3],
      },
      p: { margin: [0, 2, 0, 4], alignment: 'justify' },
      headerMeta: { fontSize: 8.5, color: '#4a5563', margin: [0, 0, 0, 8] },
    },
  };
};

export const generateConsentPdf = (input: ConsentPdfInput): Promise<Buffer> =>
  renderPdf(buildConsentDocDefinition(input));

/** PDF mínimo (sin márgenes) con el nombre en cursiva: se incrusta como XObject en el W-9. */
export const generateTypedSignatureStamp = (
  name: string,
  width = 220,
  height = 26,
): Promise<Buffer> =>
  renderPdf({
    pageSize: { width, height },
    pageMargins: [0, 0, 0, 0],
    content: [
      {
        text: name,
        font: 'Signature',
        fontSize: 20,
        color: '#0d1f33',
        margin: [2, 0, 0, 0],
      },
    ],
    defaultStyle: { font: 'Roboto' },
  });
