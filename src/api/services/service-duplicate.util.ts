import { ConflictException } from '@nestjs/common';

/**
 * Servicios duplicados: misma comunidad, misma unidad, misma fecha y mismo
 * tipo de servicio. Un mismo apartamento puede tener varios servicios el mismo
 * día si son de tipos distintos (ej. Deep Clean + pulir la cocina), pero no
 * dos veces el mismo. Felix (super admin) puede crearlo igual; a los demás la
 * creación les queda pendiente de su aprobación.
 */

/** "  2118 " y "2118" son la misma unidad; "Leasing  Center" = "leasing center". */
export const normalizeUnit = (unit: unknown): string =>
  String(unit ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export class ServiceDuplicateException extends ConflictException {
  constructor(public readonly existing: { id: string; unitNumber: string; date: string; typeName?: string | null }) {
    super(
      `Ya existe el servicio #${existing.id} para la unidad ${existing.unitNumber} el ${existing.date}` +
        `${existing.typeName ? ` (${existing.typeName})` : ''}. No se creó otro igual.`,
    );
  }
}
