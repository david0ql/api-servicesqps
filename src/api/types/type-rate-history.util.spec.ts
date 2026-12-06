import { applyTypeRateSnapshot, rateChanged, todayYmd } from './type-rate-history.util';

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
