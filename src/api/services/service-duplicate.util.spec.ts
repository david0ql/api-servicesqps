import { normalizeUnit, ServiceDuplicateException } from './service-duplicate.util';

describe('servicios duplicados', () => {
  it('normaliza la unidad (espacios y mayúsculas)', () => {
    expect(normalizeUnit(' 2118 ')).toBe('2118');
    expect(normalizeUnit('Leasing  Center')).toBe('leasing center');
    expect(normalizeUnit(null)).toBe('');
  });

  it('el mensaje dice cuál servicio ya existe', () => {
    const e = new ServiceDuplicateException({ id: '8798', unitNumber: '2118', date: '2026-12-23', typeName: 'Glass Kitchen Stove Top Services' });
    expect(e.getStatus()).toBe(409);
    expect(e.message).toContain('#8798');
    expect(e.message).toContain('2118');
  });
});
