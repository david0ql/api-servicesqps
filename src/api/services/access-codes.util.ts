import { ROLE_ADMIN_PAPEL, ROLE_CLEANER, ROLE_MANAGER, ROLE_QA, ROLE_SUPER_ADMIN, ROLE_SUPERVISOR } from '../../constants/roles';

/**
 * Claves de acceso (portón del complex, edificio, apartamento y Wi-Fi).
 *
 * Quién las ve:
 *  - Admin, Admin Papel, manager y supervisor: siempre (las cargan y editan).
 *  - Cleaner: solo en SU servicio ya aceptado (estado 3 = Approved).
 *  - QA: en servicios activos (3 Approved o 5 Completed, esperando revisión).
 *  - Nadie más, ni servicios finalizados/rechazados, ni rutas sin sesión.
 * Una comunidad que llega sola (no dentro de un servicio) solo muestra sus
 * claves al staff.
 *
 * AccessCodesInterceptor aplica esto a TODAS las respuestas del API, así no
 * hay que acordarse en cada endpoint.
 */

export const SERVICE_CODE_FIELDS = ['buildingCode', 'apartmentCode'] as const;
export const COMMUNITY_CODE_FIELDS = ['gateCode', 'buildingCode', 'wifiName', 'wifiPassword'] as const;

const STAFF_ROLES = new Set([ROLE_SUPER_ADMIN, ROLE_ADMIN_PAPEL, ROLE_MANAGER, ROLE_SUPERVISOR]);

export interface CodesViewer {
  id?: string | number | null;
  roleId?: string | number | null;
}

const role = (user?: CodesViewer | null) => (user?.roleId === null || user?.roleId === undefined ? '' : String(user.roleId));

export const isCodesStaff = (user?: CodesViewer | null): boolean => STAFF_ROLES.has(role(user));

export const canSeeServiceCodes = (
  user: CodesViewer | null | undefined,
  service: { userId?: string | number | null; statusId?: string | number | null },
): boolean => {
  if (!user) return false;
  if (isCodesStaff(user)) return true;
  const status = String(service?.statusId ?? '');
  if (role(user) === ROLE_QA) return status === '3' || status === '5';
  if (role(user) === ROLE_CLEANER) {
    return status === '3' && service?.userId != null && String(service.userId) === String(user.id ?? '');
  }
  return false;
};

const isPlainObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date) && !Buffer.isBuffer(value);

// Un objeto con apartmentCode siempre se trata como servicio (si no trae
// statusId, solo el staff ve sus claves).
const looksLikeService = (obj: Record<string, any>) =>
  'apartmentCode' in obj || ('unitNumber' in obj && 'statusId' in obj);

const looksLikeCommunity = (obj: Record<string, any>) =>
  'wifiPassword' in obj || ('gateCode' in obj && ('communityName' in obj || 'buildingCode' in obj));

const blank = (obj: Record<string, any>, fields: readonly string[]) => {
  for (const field of fields) if (field in obj && obj[field] != null) obj[field] = null;
};

/** Recorre la respuesta y pone en null las claves que el usuario no debe ver. */
export const redactAccessCodes = <T>(value: T, user: CodesViewer | null | undefined, depth = 0): T => {
  walk(value, user, undefined, depth);
  return value;
};

const walk = (value: unknown, user: CodesViewer | null | undefined, parentAllowed: boolean | undefined, depth: number) => {
  if (depth > 8 || value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, user, parentAllowed, depth + 1);
    return;
  }
  if (!isPlainObject(value)) return;

  if (looksLikeService(value)) {
    const allowed = canSeeServiceCodes(user, value);
    if (!allowed) blank(value, SERVICE_CODE_FIELDS);
    for (const [key, child] of Object.entries(value)) {
      walk(child, user, key === 'community' ? allowed : undefined, depth + 1);
    }
    return;
  }

  if (looksLikeCommunity(value)) {
    const allowed = parentAllowed ?? isCodesStaff(user);
    if (!allowed) blank(value, COMMUNITY_CODE_FIELDS);
  }

  for (const child of Object.values(value)) walk(child, user, undefined, depth + 1);
};
