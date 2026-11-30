import { applyProgressReport, canComplete, emptyProgress } from '../training/training-progress';

const at = (sec: number) => new Date(Date.UTC(2026, 10, 30, 12, 0, 0) + sec * 1000);

describe('anti-salto de videos', () => {
  it('ver el video de forma normal permite completar', () => {
    let s = emptyProgress();
    for (let t = 0; t <= 120; t += 10) s = applyProgressReport(s, { positionSec: t, durationSec: 120 }, at(t));
    expect(s.maxPositionSec).toBe(120);
    expect(canComplete(s)).toBe(true);
  });

  it('saltar al final no acredita el avance', () => {
    let s = applyProgressReport(emptyProgress(), { positionSec: 5, durationSec: 600 }, at(0));
    s = applyProgressReport(s, { positionSec: 600, durationSec: 600 }, at(10));
    expect(s.maxPositionSec).toBeLessThan(30);
    expect(canComplete(s)).toBe(false);
  });

  it('una pausa larga no habilita un salto grande', () => {
    let s = applyProgressReport(emptyProgress(), { positionSec: 10, durationSec: 600 }, at(0));
    s = applyProgressReport(s, { positionSec: 590, durationSec: 600 }, at(3600));
    expect(s.maxPositionSec).toBeLessThanOrEqual(10 + 30 * 1.25 + 3);
  });

  it('acortar la duración reportada no sirve; la configurada manda', () => {
    let s = applyProgressReport(emptyProgress(), { positionSec: 10, durationSec: 600 }, at(0));
    s = applyProgressReport(s, { positionSec: 11, durationSec: 11 }, at(5));
    expect(s.durationSec).toBe(600);
    expect(canComplete(s)).toBe(false);
    expect(canComplete({ ...s, watchedSec: 96, maxPositionSec: 96 }, 100)).toBe(true);
  });

  it('retroceder no quita avance; sin duración no se puede completar', () => {
    let s = emptyProgress();
    for (let t = 0; t <= 60; t += 10) s = applyProgressReport(s, { positionSec: t }, at(t));
    s = applyProgressReport(s, { positionSec: 5 }, at(70));
    expect(s.maxPositionSec).toBe(60);
    expect(s.lastPositionSec).toBe(5);
    expect(canComplete(s)).toBe(false);
  });
});
