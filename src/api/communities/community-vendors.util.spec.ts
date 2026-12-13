import { applyVendors, mondayOf, sameSegments, segmentsFromLegacy, VendorSegment } from './community-vendors.util';

const HOY = '2026-12-13'; // domingo
const seg = (vendorUserId: string, rate: number, from: string, to: string | null = null): VendorSegment => ({ vendorUserId, rate, from, to });

describe('vendedores del complex', () => {
  it('la semana empieza el lunes', () => {
    expect(mondayOf('2026-12-13')).toBe('2026-12-07');
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
    expect(mondayOf('2026-12-14')).toBe('2026-12-14');
  });

  it('guardar el complex sin tocar los vendedores no cambia nada', () => {
    const actual = [seg('250', 0.1, '2026-09-07', '2026-12-06'), seg('250', 0.2, '2026-12-07')];
    expect(sameSegments(applyVendors(actual, [{ vendorUserId: '250', rate: 0.2, from: '2026-12-07' }], HOY), actual)).toBe(true);
    expect(sameSegments(applyVendors(actual, [{ vendorUserId: '250', rate: 0.2 }], HOY), actual)).toBe(true);
  });

  it('Sanctuary: Diego pasa de 20% a 10% y entra Félix con 10%', () => {
    const res = applyVendors([seg('249', 0.2, '2026-12-10')], [
      { vendorUserId: '249', rate: 0.1, from: '2026-12-07' },
      { vendorUserId: '250', rate: 0.1, from: '2026-12-07' },
    ], HOY);
    expect(res).toEqual([seg('249', 0.1, '2026-12-07'), seg('250', 0.1, '2026-12-07')]);
  });

  it('cambiar el % cierra el tramo anterior el día antes; sin fecha, rige desde el lunes', () => {
    const res = applyVendors([seg('250', 0.2, '2026-09-07')], [{ vendorUserId: '250', rate: 0.1 }], HOY);
    expect(res).toEqual([seg('250', 0.2, '2026-09-07', '2026-12-06'), seg('250', 0.1, '2026-12-07')]);
  });

  it('mismo % con otra fecha corrige el inicio', () => {
    expect(applyVendors([seg('249', 0.2, '2026-12-10')], [{ vendorUserId: '249', rate: 0.2, from: '2026-12-01' }], HOY))
      .toEqual([seg('249', 0.2, '2026-12-01')]);
    expect(applyVendors([seg('249', 0.2, '2026-12-01')], [{ vendorUserId: '249', rate: 0.2, from: '2026-12-10' }], HOY))
      .toEqual([seg('249', 0.2, '2026-12-10')]);
  });

  it('quitar a un vendedor le respeta lo cobrado hasta ayer y no toca al otro', () => {
    const res = applyVendors([seg('249', 0.1, '2026-12-01'), seg('250', 0.1, '2026-12-01')], [{ vendorUserId: '250', rate: 0.1, from: '2026-12-01' }], HOY);
    expect(res).toEqual([seg('249', 0.1, '2026-12-01', '2026-12-12'), seg('250', 0.1, '2026-12-01')]);
    expect(applyVendors([seg('249', 0.2, HOY)], [], HOY)).toEqual([]);
  });

  it('volver a poner a alguien que se había quitado no duplica tramos', () => {
    const res = applyVendors([seg('249', 0.2, '2026-11-01', '2026-12-09')], [{ vendorUserId: '249', rate: 0.2, from: '2026-12-07' }], HOY);
    expect(res).toEqual([seg('249', 0.2, '2026-11-01', '2026-12-06'), seg('249', 0.2, '2026-12-07')]);
  });

  describe('paso desde el modelo anterior', () => {
    const felix = [{ from: '2026-09-07', rate: 0.1 }, { from: '2026-12-07', rate: 0.2 }];
    it('Origin conserva su historial', () => {
      expect(segmentsFromLegacy({ vendorUserId: '250', vendorAssignedAt: '2026-09-07' }, felix))
        .toEqual([seg('250', 0.1, '2026-09-07', '2026-12-06'), seg('250', 0.2, '2026-12-07')]);
    });
    it('% fijo, % propio del complex y sin configuración', () => {
      expect(segmentsFromLegacy({ vendorUserId: '249', vendorAssignedAt: '2026-12-04' }, 0.2)).toEqual([seg('249', 0.2, '2026-12-04')]);
      expect(segmentsFromLegacy({ vendorUserId: '249', vendorAssignedAt: '2026-12-04', vendorCommissionRate: '0.0500' }, 0.2)).toEqual([seg('249', 0.05, '2026-12-04')]);
      expect(segmentsFromLegacy({ vendorUserId: '217', vendorAssignedAt: null })).toEqual([seg('217', 0.1, '2000-01-01')]);
    });
  });
});
