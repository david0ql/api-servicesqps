import { shouldClearUserComment } from './user-comment.util';

describe('shouldClearUserComment', () => {
  it('borra la nota al reasignar a otra cleaner', () => {
    expect(shouldClearUserComment(true, false, 'No puedo disculpeme tengo cita')).toBe(true);
  });
  it('borra la nota al desasignar', () => {
    expect(shouldClearUserComment(false, true, 'No puedo')).toBe(true);
  });
  it('no toca la nota si no cambia la asignación', () => {
    expect(shouldClearUserComment(false, false, 'Llegué tarde por tráfico')).toBe(false);
  });
  it('no hace nada si no hay nota', () => {
    expect(shouldClearUserComment(true, false, null)).toBe(false);
    expect(shouldClearUserComment(true, false, '  ')).toBe(false);
  });
});
