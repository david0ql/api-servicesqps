import { canSeeServiceCodes, redactAccessCodes } from './access-codes.util';

const svc = (over: any = {}) => ({
  id: '1', unitNumber: '101', statusId: '3', userId: '40', communityId: '7',
  buildingCode: 'B1', apartmentCode: 'A1',
  community: { id: '7', communityName: 'X', gateCode: 'G1', buildingCode: 'BG' },
  ...over,
});

describe('access codes', () => {
  it('staff always sees the codes', () => {
    for (const roleId of ['1', '9', '3', '6']) {
      const s = redactAccessCodes(svc({ statusId: '6' }), { id: '1', roleId });
      expect(s.apartmentCode).toBe('A1');
      expect(s.community.gateCode).toBe('G1');
    }
  });

  it('assigned cleaner sees them only once the service is accepted', () => {
    expect(redactAccessCodes(svc(), { id: '40', roleId: '4' }).apartmentCode).toBe('A1');
    const pending = redactAccessCodes(svc({ statusId: '2' }), { id: '40', roleId: '4' });
    expect(pending.apartmentCode).toBeNull();
    expect(pending.buildingCode).toBeNull();
    expect(pending.community.gateCode).toBeNull();
    expect(pending.community.buildingCode).toBeNull();
  });

  it('other cleaners and finished services hide them', () => {
    expect(redactAccessCodes(svc(), { id: '41', roleId: '4' }).community.gateCode).toBeNull();
    expect(redactAccessCodes(svc({ statusId: '6' }), { id: '40', roleId: '4' }).apartmentCode).toBeNull();
  });

  it('QA sees active services (3 and 5) but not finished ones', () => {
    expect(canSeeServiceCodes({ id: '9', roleId: '7' }, { statusId: '5' })).toBe(true);
    expect(canSeeServiceCodes({ id: '9', roleId: '7' }, { statusId: '3' })).toBe(true);
    expect(canSeeServiceCodes({ id: '9', roleId: '7' }, { statusId: '6' })).toBe(false);
  });

  it('walks paginated responses and lone communities', () => {
    const page = { data: [svc(), svc({ userId: '99' })], meta: { page: 1 } };
    redactAccessCodes(page, { id: '40', roleId: '4' });
    expect(page.data[0].apartmentCode).toBe('A1');
    expect(page.data[1].apartmentCode).toBeNull();
    const list = [{ id: '7', communityName: 'X', gateCode: 'G1', buildingCode: 'BG' }];
    redactAccessCodes(list, { id: '40', roleId: '4' });
    expect(list[0].gateCode).toBeNull();
    const staffList = [{ id: '7', communityName: 'X', gateCode: 'G1', buildingCode: 'BG' }];
    redactAccessCodes(staffList, { id: '1', roleId: '3' });
    expect(staffList[0].gateCode).toBe('G1');
  });

  it('no session = no codes', () => {
    expect(redactAccessCodes(svc(), null).community.gateCode).toBeNull();
  });

  it('el Wi-Fi del complex sigue las mismas reglas', () => {
    const wifi = (over = {}) => ({ id: '1', unitNumber: '1', statusId: '3', userId: '40', community: { id: '7', communityName: 'X', wifiName: 'Guest', wifiPassword: 'secret' }, ...over });
    expect(redactAccessCodes(wifi(), { id: '40', roleId: '4' }).community.wifiPassword).toBe('secret');
    expect(redactAccessCodes(wifi({ statusId: '2' }), { id: '40', roleId: '4' }).community.wifiPassword).toBeNull();
    expect(redactAccessCodes(wifi(), { id: '41', roleId: '4' }).community).toMatchObject({ wifiName: null, wifiPassword: null });
    expect(redactAccessCodes(wifi({ statusId: '5' }), { id: '9', roleId: '7' }).community.wifiName).toBe('Guest');
    expect(redactAccessCodes(wifi(), null).community.wifiPassword).toBeNull();
  });
});
