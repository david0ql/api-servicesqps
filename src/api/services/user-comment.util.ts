/**
 * La nota de la cleaner (user_comment) pertenece a la asignación en curso: si el
 * servicio se reasigna (o vuelve a pendiente para otra cleaner) o se desasigna,
 * la nota anterior se borra para que la nueva cleaner no herede, por ejemplo,
 * "No puedo, tengo cita" de quien lo rechazó.
 */
export const shouldClearUserComment = (
  isNewAssignment: boolean,
  isManualUnassignment: boolean,
  currentComment: string | null | undefined,
): boolean => Boolean((isNewAssignment || isManualUnassignment) && String(currentComment ?? '').trim());
