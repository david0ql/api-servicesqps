import { applyStepPatch, validateStepComplete } from '../validators/step-validation';

const ctx = { phone: '+17865551234', fileKinds: [] as any[], now: new Date('2026-11-30T15:00:00Z') };

describe('validación por paso', () => {
  it('ssn: guarda cifrable aparte, solo last4 en data, y exige confirmación', () => {
    const r1 = applyStepPatch('ssn', { taxIdType: 'ssn', taxId: '212-45-6789' }, { data: {}, sensitive: {} }, ctx);
    expect(r1.errors).toEqual({});
    expect(r1.sensitive.taxId).toBe('212456789');
    expect(r1.data).toEqual({ taxIdType: 'ssn', ssnLast4: '6789', taxIdConfirmed: false });
    expect(JSON.stringify(r1.data)).not.toContain('212456789');
    expect(validateStepComplete('ssn', r1.data, r1.sensitive, ctx)).toEqual({ taxIdConfirm: 'mismatch' });

    const bad = applyStepPatch('ssn', { taxIdConfirm: '212-45-6780' }, r1, ctx);
    expect(bad.errors).toEqual({ taxIdConfirm: 'mismatch' });

    const ok = applyStepPatch('ssn', { taxIdConfirm: '212456789' }, r1, ctx);
    expect(ok.data.taxIdConfirmed).toBe(true);
    expect(validateStepComplete('ssn', ok.data, ok.sensitive, ctx)).toEqual({});
  });

  it('ssn: un SSN inválido no se guarda', () => {
    const r = applyStepPatch('ssn', { taxIdType: 'ssn', taxId: '666-12-3456' }, { data: {}, sensitive: {} }, ctx);
    expect(r.errors.taxId).toBe('invalid');
    expect(r.sensitive.taxId).toBeUndefined();
  });

  it('banking: routing con checksum, cuenta confirmada, last4', () => {
    const r = applyStepPatch(
      'banking',
      { bankName: 'Chase', accountHolderName: 'Ana Pérez', routingNumber: '021000021', accountNumber: '000123456789', accountNumberConfirm: '000123456789', accountType: 'checking' },
      { data: {}, sensitive: {} },
      ctx,
    );
    expect(r.errors).toEqual({});
    expect(r.data.routingLast4).toBe('0021');
    expect(r.data.accountLast4).toBe('6789');
    expect(validateStepComplete('banking', r.data, r.sensitive, ctx)).toEqual({});
    const bad = applyStepPatch('banking', { routingNumber: '021000022' }, r, ctx);
    expect(bad.errors.routingNumber).toBe('invalid');
    expect(bad.sensitive.routingNumber).toBe('021000021');
  });

  it('identity: vencimiento pasado, menor de edad, estado y archivos', () => {
    const r = applyStepPatch(
      'identity',
      { idType: 'driver_license', idNumber: 'P123-456-78', issuingState: 'fl', idExpiration: '2020-01-01', dateOfBirth: '2010-01-01', address: { street: '1 Main', city: 'Miami', state: 'FL', zip: '33101' } },
      { data: {}, sensitive: {} },
      ctx,
    );
    expect(r.errors).toEqual({ idExpiration: 'expired', dateOfBirth: 'underage' });
    expect(r.data.idNumberLast4).toBe('5678');
    expect(r.data.issuingState).toBe('FL');
    const errors = validateStepComplete('identity', r.data, r.sensitive, ctx);
    expect(errors).toMatchObject({ idExpiration: 'required', dateOfBirth: 'required', id_front: 'file_required', id_back: 'file_required' });
  });

  it('account: el teléfono verificado no se puede cambiar', () => {
    const r = applyStepPatch('account', { phone: '+13055550000', firstName: 'Ana' }, { data: {}, sensitive: {} }, ctx);
    expect(r.errors.phone).toBe('phone_locked');
    expect(r.data.phone).toBe('+17865551234');
  });

  it('rechaza campos desconocidos', () => {
    const r = applyStepPatch('language', { language: 'es', foo: 1 }, { data: {}, sensitive: {} }, ctx);
    expect(r.errors).toEqual({ foo: 'unknown_field' });
    expect(r.data.language).toBe('es');
  });

  it('w9: TIN prellenado desde el paso ssn', () => {
    const w9 = applyStepPatch('w9', { name: 'Ana Pérez', address: { street: '1 Main', city: 'Miami', state: 'FL', zip: '33101' } }, { data: {}, sensitive: {} }, ctx);
    expect(w9.data.taxClassification).toBe('individual');
    expect(validateStepComplete('w9', w9.data, {}, ctx)).toEqual({ tin: 'required' });
    expect(validateStepComplete('w9', w9.data, { taxId: '212456789' }, ctx)).toEqual({});
  });

  it('w9: acepta foreignPartners (línea 3b) como booleano', () => {
    const ok = applyStepPatch('w9', { taxClassification: 'llc', foreignPartners: true }, { data: {}, sensitive: {} }, ctx);
    expect(ok.errors).toEqual({});
    expect(ok.data.foreignPartners).toBe(true);
    const off = applyStepPatch('w9', { foreignPartners: 'false' }, { data: ok.data, sensitive: {} }, ctx);
    expect(off.data.foreignPartners).toBe(false);
    const bad = applyStepPatch('w9', { foreignPartners: 'maybe' }, { data: {}, sensitive: {} }, ctx);
    expect(bad.errors).toEqual({ foreignPartners: 'invalid' });
  });
});
