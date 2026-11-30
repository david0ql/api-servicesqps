import {
  compareVersions,
  computePendingLegal,
  selectActiveDocument,
  clientIp,
} from './legal-logic.util';

const doc = (over: Partial<any>) => ({
  id: '1',
  code: 'QPS-LEGAL-001',
  version: '1.0',
  language: 'en',
  title: 'T',
  html: '<p>x</p>',
  sha256: 'h',
  effectiveDate: '2026-12-01',
  issuedDate: '2026-11-25',
  isActive: true,
  requiresReacceptance: false,
  createdAt: new Date('2026-11-25T00:00:00Z'),
  ...over,
});

describe('legal-logic.util', () => {
  it('compareVersions compara por segmentos numéricos', () => {
    expect(compareVersions('1.10', '1.9')).toBeGreaterThan(0);
    expect(compareVersions('2', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0', '1')).toBe(0);
  });

  describe('selectActiveDocument', () => {
    const docs = [
      doc({ id: '1', version: '1.0', language: 'en', isActive: false }),
      doc({ id: '2', version: '1.1', language: 'en', isActive: true }),
      doc({ id: '3', version: '1.0', language: 'es', isActive: true }),
      doc({ id: '4', version: '2.0', language: 'en', isActive: false }),
      doc({
        id: '5',
        code: 'OTHER',
        version: '9.0',
        language: 'en',
        isActive: true,
      }),
    ];

    it('devuelve la versión activa del code+language', () => {
      expect(selectActiveDocument(docs, 'QPS-LEGAL-001', 'en')?.id).toBe('2');
      expect(selectActiveDocument(docs, 'QPS-LEGAL-001', 'es')?.id).toBe('3');
    });

    it('ignora versiones inactivas aunque sean más altas y otros códigos', () => {
      expect(selectActiveDocument(docs, 'QPS-LEGAL-001', 'en')?.version).toBe(
        '1.1',
      );
      expect(selectActiveDocument(docs, 'NOPE', 'en')).toBeNull();
    });

    it('si por error hay dos activas, gana la versión más alta', () => {
      const dup = [
        doc({ id: '7', version: '1.2' }),
        doc({ id: '8', version: '1.10' }),
      ];
      expect(selectActiveDocument(dup, 'QPS-LEGAL-001', 'en')?.id).toBe('8');
    });
  });

  describe('computePendingLegal', () => {
    const active = [
      doc({
        id: '10',
        version: '1.1',
        language: 'en',
        requiresReacceptance: true,
      }),
      doc({
        id: '11',
        version: '1.1',
        language: 'es',
        requiresReacceptance: true,
      }),
      doc({
        id: '12',
        code: 'QPS-LEGAL-002',
        version: '1.0',
        language: 'en',
        requiresReacceptance: false,
      }),
    ];

    it('pendiente si no firmó esa versión; en su idioma preferido', () => {
      const out = computePendingLegal(
        active,
        [{ code: 'QPS-LEGAL-001', version: '1.0' }],
        'es',
      );
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({
        id: '11',
        language: 'es',
        version: '1.1',
        availableLanguages: ['en', 'es'],
      });
    });

    it('no pendiente si ya firmó la versión (en cualquier idioma)', () => {
      expect(
        computePendingLegal(
          active,
          [{ code: 'QPS-LEGAL-001', version: '1.1', language: 'en' }],
          'es',
        ),
      ).toEqual([]);
    });

    it('documentos sin requiresReacceptance nunca quedan pendientes (usuarios existentes no se bloquean)', () => {
      const noReaccept = active.map((d) => ({
        ...d,
        requiresReacceptance: false,
      }));
      expect(computePendingLegal(noReaccept, [], 'en')).toEqual([]);
    });

    it('si no existe en el idioma preferido usa inglés', () => {
      const onlyEn = [
        doc({
          id: '20',
          version: '2.0',
          language: 'en',
          requiresReacceptance: true,
        }),
      ];
      expect(computePendingLegal(onlyEn, [], 'es')[0].id).toBe('20');
    });

    it('ignora documentos inactivos', () => {
      const inactive = [
        doc({ id: '30', isActive: false, requiresReacceptance: true }),
      ];
      expect(computePendingLegal(inactive, [], 'en')).toEqual([]);
    });
  });

  it('clientIp usa el primer X-Forwarded-For o la IP del socket', () => {
    expect(
      clientIp({ headers: { 'x-forwarded-for': '203.0.113.5, 10.0.0.1' } }),
    ).toBe('203.0.113.5');
    expect(clientIp({ headers: {}, ip: '::1' })).toBe('::1');
  });
});
