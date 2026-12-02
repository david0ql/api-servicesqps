import { ROLE_ADMIN_PAPEL, ROLE_MANAGER, ROLE_SUPER_ADMIN, ROLE_SUPERVISOR } from '../../constants/roles';

export type ServiceDeleteDecision = 'allow' | 'approval' | 'forbidden';

/**
 * Quién puede borrar servicios (apartamentos):
 * - Super admin: directo.
 * - Admin Papel: lo intercepta ApprovalInterceptor (todas sus escrituras van a aprobación).
 * - Manager y supervisor: queda como solicitud que un super admin aprueba (SMS o web).
 *   Antes borraban directo y las cleaners llegaban a un apartamento que ya no existía.
 * - Cualquier otro rol (cleaner, QA, vendedor...): no puede borrar.
 * Una re-ejecución ya aprobada (x-approval-token) siempre se permite.
 */
export const serviceDeleteDecision = (
  roleId: unknown,
  approvedReplay?: boolean,
): ServiceDeleteDecision => {
  if (approvedReplay === true) return 'allow';
  const role = roleId === null || roleId === undefined ? '' : String(roleId);
  if (role === ROLE_SUPER_ADMIN || role === ROLE_ADMIN_PAPEL) return 'allow';
  if (role === ROLE_MANAGER || role === ROLE_SUPERVISOR) return 'approval';
  return 'forbidden';
};
