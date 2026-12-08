import { canTransition, nextStatus } from '../status-machine';

describe('máquina de estados de la solicitud', () => {
  it('flujo feliz', () => {
    expect(nextStatus('draft', 'submit')).toBe('submitted');
    expect(nextStatus('submitted', 'start_review')).toBe('in_review');
    expect(nextStatus('in_review', 'approve')).toBe('approved');
  });

  it('correcciones y reenvío', () => {
    expect(nextStatus('in_review', 'request_changes')).toBe('needs_changes');
    expect(nextStatus('needs_changes', 'request_changes')).toBe('needs_changes');
    expect(nextStatus('needs_changes', 'submit')).toBe('submitted');
  });

  it('transiciones inválidas', () => {
    expect(canTransition('draft', 'approve')).toBe(false);
    expect(canTransition('approved', 'reject')).toBe(false);
    expect(canTransition('approved', 'withdraw')).toBe(false);
    expect(canTransition('approved', 'purge')).toBe(false);
    expect(canTransition('submitted', 'submit')).toBe(false);
    expect(canTransition('purged', 'submit')).toBe(false);
    expect(() => nextStatus('rejected', 'approve')).toThrow(/Transición inválida/);
  });

  it('retención solo purga estados cerrados o borradores', () => {
    expect(canTransition('rejected', 'purge')).toBe(true);
    expect(canTransition('withdrawn', 'purge')).toBe(true);
    expect(canTransition('draft', 'purge')).toBe(true);
    expect(canTransition('in_review', 'purge')).toBe(false);
  });
});
