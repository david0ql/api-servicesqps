import { TRAINING_COMPLETE_RATIO } from '../onboarding.constants';

/**
 * Regla anti-salto de los videos de capacitación (pura).
 *
 * El cliente reporta { positionSec, durationSec } cada ~10 s. Solo se acredita
 * avance hacia adelante que sea creíble según el reloj del SERVIDOR: como mucho
 * `elapsed * SPEED_TOLERANCE + SLACK_SEC` desde el reporte anterior (elapsed
 * con tope, para que una pausa larga no habilite un salto grande). Retroceder
 * no quita avance. `complete` solo se acepta con avance >= 95% de la duración.
 */
export const SPEED_TOLERANCE = 1.25;
export const SLACK_SEC = 3;
export const MAX_ELAPSED_SEC = 30;
export const FIRST_REPORT_ALLOWANCE_SEC = 15;

export interface ProgressState {
  lastPositionSec: number;
  maxPositionSec: number;
  watchedSec: number;
  durationSec: number | null;
  lastReportAt: Date | null;
  completedAt: Date | null;
}

export const emptyProgress = (): ProgressState => ({
  lastPositionSec: 0,
  maxPositionSec: 0,
  watchedSec: 0,
  durationSec: null,
  lastReportAt: null,
  completedAt: null,
});

const toInt = (v: unknown): number => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Duración efectiva: la configurada por el admin manda; si no, la mayor reportada. */
export const effectiveDuration = (state: ProgressState, configuredDuration?: number | null): number | null => {
  if (configuredDuration && configuredDuration > 0) return configuredDuration;
  return state.durationSec && state.durationSec > 0 ? state.durationSec : null;
};

export const applyProgressReport = (
  state: ProgressState,
  report: { positionSec: number; durationSec?: number | null },
  now: Date,
  configuredDuration?: number | null,
): ProgressState => {
  const next: ProgressState = { ...state };
  const reportedDuration = toInt(report.durationSec);
  if (reportedDuration > 0 && (!next.durationSec || reportedDuration > next.durationSec)) {
    next.durationSec = reportedDuration;
  }
  const duration = effectiveDuration(next, configuredDuration);
  let position = toInt(report.positionSec);
  if (duration) position = Math.min(position, duration);

  if (position > next.maxPositionSec) {
    const allowance = next.lastReportAt
      ? Math.min(Math.max(0, (now.getTime() - new Date(next.lastReportAt).getTime()) / 1000), MAX_ELAPSED_SEC) * SPEED_TOLERANCE + SLACK_SEC
      : FIRST_REPORT_ALLOWANCE_SEC;
    const credit = Math.min(position - next.maxPositionSec, Math.floor(allowance));
    next.maxPositionSec += credit;
    next.watchedSec = next.maxPositionSec;
  }
  next.lastPositionSec = position;
  next.lastReportAt = now;
  return next;
};

export const canComplete = (state: ProgressState, configuredDuration?: number | null): boolean => {
  const duration = effectiveDuration(state, configuredDuration);
  if (!duration) return false;
  return state.watchedSec >= Math.floor(duration * TRAINING_COMPLETE_RATIO);
};
