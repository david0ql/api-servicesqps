import { assertNearCommunity, distanceMeters, startMaxMiles } from './start-distance.util';

const complex = { latitude: '28.4141720', longitude: '-81.5301510', communityName: 'Zen Apartments' };
/** Punto a `m` metros al norte del complex. */
const at = (m: number, accuracy?: number) => ({ latitude: 28.414172 + m / 111195, longitude: -81.530151, accuracy });
const error = (fn: () => void): any => {
  try { fn(); } catch (e: any) { return e.getResponse(); }
  return null;
};

describe('iniciar solo desde el complex (0.5 millas)', () => {
  afterEach(() => { delete process.env.START_MAX_MILES; });

  it('mide bien la distancia', () => {
    expect(distanceMeters({ lat: 28.414172, lng: -81.530151 }, { lat: 28.414172 + 1000 / 111195, lng: -81.530151 })).toBeCloseTo(1000, 0);
  });
  it('deja iniciar dentro de 0.5 millas', () => {
    expect(error(() => assertNearCommunity(at(0), complex))).toBeNull();
    expect(error(() => assertNearCommunity(at(790), complex))).toBeNull();
  });
  it('bloquea más lejos y dice a cuántas millas está', () => {
    expect(error(() => assertNearCommunity(at(830), complex))).toMatchObject({ code: 'TOO_FAR_TO_START', maxMiles: 0.5 });
    const far = error(() => assertNearCommunity(at(32187), complex));
    expect(far.distanceMiles).toBe(20);
    expect(far.message).toContain('20 millas de Zen Apartments');
  });
  it('descuenta el error del GPS, con tope', () => {
    expect(error(() => assertNearCommunity(at(880, 100), complex))).toBeNull();
    expect(error(() => assertNearCommunity(at(3000, 5000), complex))).toMatchObject({ code: 'TOO_FAR_TO_START' });
  });
  it('sin ubicación del complex no bloquea', () => {
    expect(error(() => assertNearCommunity(at(50000), { latitude: null, longitude: null }))).toBeNull();
    expect(error(() => assertNearCommunity(at(50000), null))).toBeNull();
  });
  it('START_MAX_MILES lo cambia o lo apaga; un valor inválido deja 0.5', () => {
    process.env.START_MAX_MILES = '0';
    expect(error(() => assertNearCommunity(at(50000), complex))).toBeNull();
    process.env.START_MAX_MILES = 'abc';
    expect(startMaxMiles()).toBe(0.5);
  });
});
