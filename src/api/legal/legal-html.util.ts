import { createHash } from 'crypto';

/**
 * Utilidades de HTML para documentos legales:
 *  - extractBodyFragment: del archivo fuente (documento completo) al fragmento que se guarda/muestra.
 *  - sanitizeLegalHtml: lista blanca de etiquetas (sin scripts, estilos ni atributos salvo href seguro).
 *  - htmlToBlocks: estructura simple (títulos, párrafos, listas) para el PDF.
 */

export const sha256Hex = (data: string | Buffer): string =>
  createHash('sha256')
    .update(typeof data === 'string' ? Buffer.from(data, 'utf8') : data)
    .digest('hex');

const ALLOWED_TAGS = new Set([
  'header',
  'main',
  'footer',
  'section',
  'article',
  'div',
  'span',
  'h1',
  'h2',
  'h3',
  'h4',
  'p',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'br',
  'a',
  'hr',
]);

/** Elementos cuyo contenido se descarta por completo. */
const DROP_WITH_CONTENT =
  /<(script|style|iframe|object|embed|noscript|template|svg|math|head|title)\b[\s\S]*?<\/\1\s*>/gi;

const escapeAttr = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const safeHref = (raw: string): string | null => {
  const v = decodeEntities(raw).trim();
  if (/^(https?:|mailto:)/i.test(v)) return v;
  return null;
};

export const sanitizeLegalHtml = (input: string): string => {
  let html = String(input ?? '');
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  html = html.replace(/<!DOCTYPE[^>]*>/gi, '');
  html = html.replace(DROP_WITH_CONTENT, '');
  html = html.replace(
    /<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g,
    (full, rawTag: string, attrs: string) => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) return '';
      const closing = full.startsWith('</');
      if (closing) return tag === 'br' || tag === 'hr' ? '' : `</${tag}>`;
      if (tag === 'a') {
        const m = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
        const href = m ? safeHref(m[2] ?? m[3] ?? m[4] ?? '') : null;
        return href
          ? `<a href="${escapeAttr(href)}" rel="noopener noreferrer" target="_blank">`
          : '<a>';
      }
      return `<${tag}>`;
    },
  );
  // Restos de "<" sueltos que no son etiquetas permitidas ya se eliminaron; normaliza espacios de los bordes.
  return html.trim();
};

/** Del documento HTML completo al contenido de <body> saneado. */
export const extractBodyFragment = (fullHtml: string): string => {
  const m = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(fullHtml ?? '');
  return sanitizeLegalHtml(m ? m[1] : fullHtml);
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  middot: '·',
  hellip: '…',
  copy: '©',
  reg: '®',
};

export const decodeEntities = (s: string): string =>
  String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code =
        e[1] === 'x' || e[1] === 'X'
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : '';
    }
    return NAMED_ENTITIES[e.toLowerCase()] ?? m;
  });

/** Texto plano (para títulos y validaciones). */
export const htmlToText = (html: string): string =>
  decodeEntities(String(html ?? '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

export interface TextRun {
  text: string;
  bold?: boolean;
  italics?: boolean;
}

export type LegalBlock =
  | { type: 'h1' | 'h2' | 'h3' | 'p'; runs: TextRun[]; section?: string }
  | { type: 'list'; ordered: boolean; items: TextRun[][]; section?: string };

const BLOCK_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'p', 'li', 'div']);
const SECTION_TAGS = new Set([
  'header',
  'main',
  'footer',
  'section',
  'article',
]);

/**
 * Convierte el fragmento HTML (ya saneado) en bloques. Soporta lo que usan los
 * documentos legales: h1-h4, p, ul/ol/li, strong/b, em/i, br. Cada bloque lleva
 * la sección contenedora (header/main/footer) para que el PDF decida qué imprimir.
 */
export const htmlToBlocks = (html: string): LegalBlock[] => {
  const blocks: LegalBlock[] = [];
  const tokens = String(html ?? '')
    .split(/(<[^>]+>)/g)
    .filter((t) => t !== '');

  let section: string | undefined;
  let bold = 0;
  let italics = 0;
  let current: { type: string; runs: TextRun[] } | null = null;
  const listStack: { ordered: boolean; items: TextRun[][] }[] = [];

  const pushRun = (text: string) => {
    if (!text) return;
    if (!current) current = { type: 'p', runs: [] };
    const prev = current.runs[current.runs.length - 1];
    const run: TextRun = { text };
    if (bold) run.bold = true;
    if (italics) run.italics = true;
    if (prev && !!prev.bold === !!run.bold && !!prev.italics === !!run.italics)
      prev.text += text;
    else current.runs.push(run);
  };

  const flush = () => {
    if (!current) return;
    const runs = normalizeRuns(current.runs);
    const type = current.type;
    current = null;
    if (!runs.length) return;
    if (type === 'li' && listStack.length) {
      listStack[listStack.length - 1].items.push(runs);
      return;
    }
    const t =
      type === 'h4' ? 'h3' : type === 'li' || type === 'div' ? 'p' : type;
    blocks.push({ type: t as 'h1' | 'h2' | 'h3' | 'p', runs, section });
  };

  for (const tok of tokens) {
    const tag = /^<\s*(\/)?\s*([a-zA-Z0-9]+)/.exec(tok);
    if (!tag) {
      pushRun(decodeEntities(tok).replace(/\s+/g, ' '));
      continue;
    }
    const closing = !!tag[1];
    const name = tag[2].toLowerCase();

    if (SECTION_TAGS.has(name)) {
      flush();
      section = closing ? undefined : name;
    } else if (name === 'ul' || name === 'ol') {
      flush();
      if (!closing) listStack.push({ ordered: name === 'ol', items: [] });
      else {
        const list = listStack.pop();
        if (list && list.items.length)
          blocks.push({
            type: 'list',
            ordered: list.ordered,
            items: list.items,
            section,
          });
      }
    } else if (BLOCK_TAGS.has(name)) {
      flush();
      if (!closing) current = { type: name, runs: [] };
    } else if (name === 'strong' || name === 'b') {
      bold = Math.max(0, bold + (closing ? -1 : 1));
    } else if (name === 'em' || name === 'i') {
      italics = Math.max(0, italics + (closing ? -1 : 1));
    } else if (name === 'br') {
      pushRun('\n');
    }
  }
  flush();
  return blocks;
};

const normalizeRuns = (runs: TextRun[]): TextRun[] => {
  const out = runs.map((r) => ({ ...r, text: r.text.replace(/[ \t]+/g, ' ') }));
  if (out.length) {
    out[0].text = out[0].text.replace(/^\s+/, '');
    out[out.length - 1].text = out[out.length - 1].text.replace(/\s+$/, '');
  }
  return out.filter((r) => r.text.length > 0);
};

export const runsToText = (runs: TextRun[]): string =>
  runs.map((r) => r.text).join('');

/** Título del documento: el primer h1. */
export const extractTitle = (html: string): string | null => {
  const h1 = htmlToBlocks(html).find((b) => b.type === 'h1');
  return h1 && h1.type !== 'list' ? runsToText(h1.runs) : null;
};

/** Las declaraciones finales: los ítems de la última lista del documento. */
export const extractFinalDeclarations = (html: string): string[] => {
  const lists = htmlToBlocks(html).filter(
    (b) => b.type === 'list' && b.section !== 'footer',
  );
  const last = lists[lists.length - 1];
  return last && last.type === 'list' ? last.items.map(runsToText) : [];
};
