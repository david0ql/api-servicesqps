import {
  isAdultBirthDate,
  isFutureDate,
  isUsState,
  isUsZip,
  isValidAbaRouting,
  isValidBankAccountNumber,
  isValidEin,
  isValidItin,
  isValidSsn,
  normalizeUsPhone,
  sanitizeText,
} from '../validators/us-validators';

describe('validadores US', () => {
  describe('teléfono', () => {
    it('normaliza a E.164', () => {
      expect(normalizeUsPhone('(786) 555-1234')).toBe('+17865551234');
      expect(normalizeUsPhone('+1 786 555 1234')).toBe('+17865551234');
      expect(normalizeUsPhone('17865551234')).toBe('+17865551234');
    });
    it('rechaza números no NANP', () => {
      expect(normalizeUsPhone('123')).toBeNull();
      expect(normalizeUsPhone('+44 20 7946 0958')).toBeNull();
      expect(normalizeUsPhone('0865551234')).toBeNull(); // área empieza en 0
      expect(normalizeUsPhone('7860551234')).toBeNull(); // central empieza en 0
      expect(normalizeUsPhone('9115551234')).toBeNull(); // N11
      expect(normalizeUsPhone('786abc1234')).toBeNull();
    });
  });

  describe('SSN', () => {
    it('acepta válidos con o sin guiones', () => {
      expect(isValidSsn('212-45-6789')).toBe(true);
      expect(isValidSsn('212456789')).toBe(true);
    });
    it.each(['000-12-3456', '666-12-3456', '900-12-3456', '999-12-3456', '212-00-3456', '212-45-0000', '123-45-6789', '078-05-1120', '21-245-6789', '2124567890'])(
      'rechaza %s',
      (v) => expect(isValidSsn(v)).toBe(false),
    );
  });

  describe('ITIN', () => {
    it.each(['912-50-1234', '912-65-1234', '912-70-1234', '912-88-1234', '912-90-1234', '912-92-1234', '912-94-1234', '912-99-1234'])('acepta %s', (v) =>
      expect(isValidItin(v)).toBe(true),
    );
    it.each(['812-70-1234', '912-49-1234', '912-66-1234', '912-89-1234', '912-93-1234', '912-00-1234'])('rechaza %s', (v) =>
      expect(isValidItin(v)).toBe(false),
    );
  });

  describe('EIN', () => {
    it('acepta prefijos asignados', () => {
      expect(isValidEin('12-3456789')).toBe(true);
      expect(isValidEin('983456789')).toBe(true);
    });
    it.each(['00-1234567', '07-1234567', '89-1234567', '96-1234567', '12-0000000', '123-456789', '1234567'])('rechaza %s', (v) =>
      expect(isValidEin(v)).toBe(false),
    );
  });

  describe('routing ABA', () => {
    it.each(['011000015', '021000021', '026009593', '121000358', '063100277'])('acepta %s', (v) => expect(isValidAbaRouting(v)).toBe(true));
    it.each(['021000022', '000000000', '12345678', '1210003580', '991000016', 'abcdefghi'])('rechaza %s', (v) =>
      expect(isValidAbaRouting(v)).toBe(false),
    );
  });

  it('cuenta bancaria 4-17 dígitos', () => {
    expect(isValidBankAccountNumber('1234')).toBe(true);
    expect(isValidBankAccountNumber('12345678901234567')).toBe(true);
    expect(isValidBankAccountNumber('123')).toBe(false);
    expect(isValidBankAccountNumber('123456789012345678')).toBe(false);
    expect(isValidBankAccountNumber('12a4')).toBe(false);
  });

  it('estados y ZIP', () => {
    expect(isUsState('fl')).toBe(true);
    expect(isUsState('DC')).toBe(true);
    expect(isUsState('XX')).toBe(false);
    expect(isUsZip('33101')).toBe(true);
    expect(isUsZip('33101-1234')).toBe(true);
    expect(isUsZip('3310')).toBe(false);
  });

  it('fechas: vencimiento futuro y mayoría de edad', () => {
    const now = new Date('2026-11-30T15:00:00Z');
    expect(isFutureDate('2026-12-01', now)).toBe(true);
    expect(isFutureDate('2026-11-30', now)).toBe(false);
    expect(isFutureDate('2026-02-30', now)).toBe(false);
    expect(isAdultBirthDate('2008-11-30', now)).toBe(true);
    expect(isAdultBirthDate('2008-12-01', now)).toBe(false);
    expect(isAdultBirthDate('1900-01-01', now)).toBe(false);
  });

  it('sanitizeText quita HTML y controles', () => {
    expect(sanitizeText('  <b>Ana</b>\u0000 María <script>x</script> ')).toBe('Ana María x');
    expect(sanitizeText('<>')).toBeNull();
  });
});
