import { ApplicationStatus } from './onboarding.constants';

export type ApplicationAction =
  | 'submit'
  | 'withdraw'
  | 'start_review'
  | 'approve'
  | 'reject'
  | 'request_changes'
  | 'purge';

/** Transiciones válidas: acción -> estados de origen -> estado destino. */
const TRANSITIONS: Record<ApplicationAction, { from: ApplicationStatus[]; to: ApplicationStatus }> = {
  submit: { from: ['draft', 'needs_changes'], to: 'submitted' },
  withdraw: { from: ['draft', 'submitted', 'in_review', 'needs_changes'], to: 'withdrawn' },
  start_review: { from: ['submitted'], to: 'in_review' },
  approve: { from: ['submitted', 'in_review'], to: 'approved' },
  reject: { from: ['submitted', 'in_review', 'needs_changes'], to: 'rejected' },
  // needs_changes -> needs_changes: el revisor puede agregar o ajustar correcciones mientras el aspirante aún no reenvía.
  request_changes: { from: ['submitted', 'in_review', 'needs_changes'], to: 'needs_changes' },
  purge: { from: ['draft', 'rejected', 'withdrawn', 'needs_changes'], to: 'purged' },
};

export const canTransition = (from: ApplicationStatus, action: ApplicationAction): boolean =>
  TRANSITIONS[action].from.includes(from);

/** Estado destino, o lanza si la transición no es válida. */
export const nextStatus = (from: ApplicationStatus, action: ApplicationAction): ApplicationStatus => {
  if (!canTransition(from, action)) {
    const error = new Error(`Transición inválida: ${action} desde ${from}`);
    (error as any).code = 'INVALID_TRANSITION';
    throw error;
  }
  return TRANSITIONS[action].to;
};
