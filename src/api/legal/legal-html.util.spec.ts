import { readFileSync } from 'fs';

import {
  decodeEntities,
  extractBodyFragment,
  extractFinalDeclarations,
  extractTitle,
  htmlToBlocks,
  sanitizeLegalHtml,
  sha256Hex,
} from './legal-html.util';
import { legalSeedPath, loadSeedDocument } from './legal-seed-data';

describe('legal-html.util', () => {
  it('sha256 estable: el mismo archivo fuente produce siempre el mismo html y hash', () => {
    const a = loadSeedDocument('QPS-LEGAL-001-EN.html');
    const b = loadSeedDocument('QPS-LEGAL-001-EN.html');
    expect(a.html).toBe(b.html);
    expect(sha256Hex(a.html)).toBe(sha256Hex(b.html));
    expect(sha256Hex(a.html)).toMatch(/^[0-9a-f]{64}$/);
    // Re-sanear lo ya saneado no cambia el hash (idempotente).
    expect(sha256Hex(sanitizeLegalHtml(a.html))).toBe(sha256Hex(a.html));
    // Hash de un string conocido.
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('ES y EN tienen hashes distintos', () => {
    expect(sha256Hex(loadSeedDocument('QPS-LEGAL-001-ES.html').html)).not.toBe(
      sha256Hex(loadSeedDocument('QPS-LEGAL-001-EN.html').html),
    );
  });

  it('el fragmento no trae head/style/comentarios y conserva el contenido', () => {
    const { html } = loadSeedDocument('QPS-LEGAL-001-ES.html');
    expect(html).not.toMatch(/<style|<head[\s>]|<!--|<html|<body/i);
    expect(html).toContain('<h2>16. Idioma del documento</h2>');
    expect(html).toContain('href="mailto:info@qps1.net"');
  });

  it('16 cláusulas + declaración final con 3 consentimientos, en ambos idiomas', () => {
    for (const file of ['QPS-LEGAL-001-ES.html', 'QPS-LEGAL-001-EN.html']) {
      const { html } = loadSeedDocument(file);
      const h2 = htmlToBlocks(html).filter((b) => b.type === 'h2');
      expect(h2).toHaveLength(17);
      expect(extractFinalDeclarations(html)).toHaveLength(3);
    }
    expect(
      extractTitle(loadSeedDocument('QPS-LEGAL-001-EN.html').html),
    ).toMatch(/^Independent Contractor Personal Information/);
  });

  it('sanitizeLegalHtml elimina scripts, eventos, estilos y enlaces javascript:', () => {
    const dirty =
      '<p onclick="x()">Hola<script>alert(1)</script></p><a href="javascript:alert(1)">x</a><img src=x onerror=alert(1)><style>p{}</style><iframe src="//e"></iframe><a href="https://qps1.net">ok</a>';
    const clean = sanitizeLegalHtml(dirty);
    expect(clean).toBe(
      '<p>Hola</p><a>x</a><a href="https://qps1.net" rel="noopener noreferrer" target="_blank">ok</a>',
    );
  });

  it('htmlToBlocks convierte títulos, párrafos con negrita y listas', () => {
    const blocks = htmlToBlocks(
      '<main><h2>1. T&iacute;tulo &amp; m&aacute;s</h2><p>Uno <strong>dos</strong></p><ul><li>a</li><li>b</li></ul></main>',
    );
    expect(blocks[0]).toMatchObject({ type: 'h2', section: 'main' });
    expect(blocks[1]).toMatchObject({
      type: 'p',
      runs: [{ text: 'Uno ' }, { text: 'dos', bold: true }],
    });
    expect(blocks[2]).toMatchObject({
      type: 'list',
      items: [[{ text: 'a' }], [{ text: 'b' }]],
    });
    expect(decodeEntities('&rsquo;&#233;&#x41;')).toBe('’éA');
  });

  it('extractBodyFragment funciona con el archivo fuente completo', () => {
    const full = readFileSync(legalSeedPath('QPS-LEGAL-001-EN.html'), 'utf8');
    expect(
      extractBodyFragment(full).startsWith(
        '<header><strong>QUALITY PROPERTY SERVICES FL, LLC</strong>',
      ),
    ).toBe(true);
  });
});
