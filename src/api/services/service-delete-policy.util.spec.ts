import { serviceDeleteDecision } from './service-delete-policy.util';

describe('serviceDeleteDecision', () => {
  it('super admin and admin papel delete directly (papel is handled by the interceptor)', () => {
    expect(serviceDeleteDecision('1')).toBe('allow');
    expect(serviceDeleteDecision('9')).toBe('allow');
  });
  it('managers and supervisors need super admin approval', () => {
    expect(serviceDeleteDecision('3')).toBe('approval');
    expect(serviceDeleteDecision('6')).toBe('approval');
    expect(serviceDeleteDecision(3)).toBe('approval');
  });
  it('an approved replay is executed', () => {
    expect(serviceDeleteDecision('3', true)).toBe('allow');
    expect(serviceDeleteDecision('6', true)).toBe('allow');
  });
  it('other roles cannot delete', () => {
    for (const role of ['4', '5', '7', '8', '', null, undefined]) {
      expect(serviceDeleteDecision(role)).toBe('forbidden');
    }
  });
});
