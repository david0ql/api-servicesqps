import { applyTypeRateSnapshot, rateChanged, snapshotForDate, todayYmd } from './type-rate-history.util';

describe('type rate history', () => {
  it('uses the frozen values instead of the current type values', () => {
    const type = { id: '1', price: 165, commission: '100.00' };
    const service: any = { type, typePriceSnapshot: 150, typeCommissionSnapshot: '90.00' };
    applyTypeRateSnapshot(service);
    expect(service.type.price).toBe(150);
    expect(service.type.commission).toBe('90.00');
    // el objeto del tipo original no se toca (puede estar compartido)
    expect(type.commission).toBe('100.00');
  });

  it('leaves the type alone when the service has no frozen values', () => {
    const type = { price: 165, commission: '100.00' };
    const service: any = { type, typePriceSnapshot: null, typeCommissionSnapshot: null };
    applyTypeRateSnapshot(service);
    expect(service.type).toBe(type);
  });

  it('ignores services loaded without the type', () => {
    const service: any = { typePriceSnapshot: 1, typeCommissionSnapshot: 1 };
    applyTypeRateSnapshot(service);
    expect(service.type).toBeUndefined();
  });

  it('detects price or commission changes only', () => {
    expect(rateChanged({ price: 165, commission: '90.00' }, { commission: 100 })).toBe(true);
    expect(rateChanged({ price: 165, commission: '90.00' }, { price: 170 })).toBe(true);
    expect(rateChanged({ price: 165, commission: '90.00' }, { commission: '90', price: 165 })).toBe(false);
    expect(rateChanged({ price: 165, commission: '90.00' }, { description: 'x' } as any)).toBe(false);
  });

  it('today is computed in Florida time', () => {
    expect(todayYmd(new Date('2026-12-07T03:00:00Z'))).toBe('2026-12-06');
  });
});

describe('snapshotForDate (servicio que cambia de fecha)', () => {
  const type = { ratesEffectiveFrom: '2026-12-06', previousPrice: 165, previousCommission: '90.00' };
  const frozen = { typePriceSnapshot: 165, typeCommissionSnapshot: '90.00' };
  const none = { typePriceSnapshot: null, typeCommissionSnapshot: null };

  it('movido de antes a después del aumento: toma el valor nuevo', () => {
    expect(snapshotForDate(type, '2026-12-10', frozen)).toEqual(none);
    expect(snapshotForDate(type, '2026-12-06', frozen)).toEqual(none);
  });

  it('movido de después a antes del aumento: toma el valor anterior', () => {
    expect(snapshotForDate(type, '2026-12-01', none)).toEqual({ typePriceSnapshot: 165, typeCommissionSnapshot: '90.00' });
  });

  it('si ya tenía valor congelado y sigue antes del cambio, lo conserva', () => {
    const older = { typePriceSnapshot: 150, typeCommissionSnapshot: '80.00' };
    expect(snapshotForDate(type, '2026-11-01', older)).toBe(older);
  });

  it('sin historial de cambios no toca nada', () => {
    expect(snapshotForDate({ ratesEffectiveFrom: null }, '2026-12-10', frozen)).toBe(frozen);
    expect(snapshotForDate(null, '2026-12-10', frozen)).toBe(frozen);
  });
});
