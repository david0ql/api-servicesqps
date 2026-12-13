import moment from 'moment-timezone';

import { tasaVigente, TasaVendedorConfig, TASA_COMISION_POR_DEFECTO } from '../reports/vendor-commissions.util';

/** Un tramo: este vendedor cobra `rate` de este complex entre `from` y `to` (YYYY-MM-DD, incluidos). */
export interface VendorSegment {
  vendorUserId: string;
  rate: number;
  from: string;
  to: string | null;
}

/** Lo que el admin deja puesto en el complex. Sin `from`, desde el lunes de esta semana. */
export interface DesiredVendor {
  vendorUserId: string;
  rate: number;
  from?: string | null;
}

const addDays = (date: string, days: number) => moment.utc(date, 'YYYY-MM-DD').add(days, 'days').format('YYYY-MM-DD');

/** Los reportes van de lunes a domingo: un cambio rige la semana completa. */
export const mondayOf = (date: string) => moment.utc(date, 'YYYY-MM-DD').startOf('isoWeek').format('YYYY-MM-DD');

const sameRate = (a: number, b: number) => Math.abs(a - b) < 0.00005;

/**
 * Tramos que quedan al guardar el complex con `desired`.
 * - Sin cambios: se queda igual.
 * - Otro %: el tramo anterior termina el día antes de la nueva fecha.
 * - Mismo % con otra fecha: se corrige la fecha de inicio.
 * - Quitado: cobra hasta ayer; si todavía no había empezado, desaparece.
 */
export const applyVendors = (current: VendorSegment[], desired: DesiredVendor[], today: string): VendorSegment[] => {
  const ids = [...new Set([...current, ...desired].map((v) => String(v.vendorUserId)))];
  return ids.flatMap((id) => {
    const segments = current.filter((s) => String(s.vendorUserId) === id).sort((a, b) => a.from.localeCompare(b.from));
    const open = segments.find((s) => s.to === null);
    const want = desired.find((d) => String(d.vendorUserId) === id);

    if (!want) {
      const yesterday = addDays(today, -1);
      return segments
        .filter((s) => s !== open || s.from <= yesterday)
        .map((s) => (s === open ? { ...s, to: yesterday } : s));
    }

    const unchangedRate = Boolean(open && sameRate(open.rate, want.rate));
    const from = want.from || (unchangedRate ? open!.from : mondayOf(today));
    if (unchangedRate && open!.from === from) return segments;

    const limit = addDays(from, -1);
    const previous = segments
      .filter((s) => !(unchangedRate && s === open) && s.from < from)
      .map((s) => (s.to === null || s.to > limit ? { ...s, to: limit } : s));
    return [...previous, { vendorUserId: id, rate: want.rate, from, to: null }];
  });
};

export const sameSegments = (a: VendorSegment[], b: VendorSegment[]): boolean => {
  const key = (list: VendorSegment[]) =>
    list.map((s) => `${s.vendorUserId}|${s.rate.toFixed(4)}|${s.from}|${s.to ?? ''}`).sort().join(';');
  return key(a) === key(b);
};

/**
 * Paso del modelo anterior (un vendedor por complex y el % por configuración)
 * a tramos, sin cambiar lo que ya salía en los reportes.
 */
export const segmentsFromLegacy = (
  community: { vendorUserId: string; vendorAssignedAt?: string | null; vendorCommissionRate?: string | number | null },
  config?: TasaVendedorConfig,
): VendorSegment[] => {
  const vendorUserId = String(community.vendorUserId);
  const start = community.vendorAssignedAt || '2000-01-01';
  if (community.vendorCommissionRate != null) {
    return [{ vendorUserId, rate: Number(community.vendorCommissionRate), from: start, to: null }];
  }
  const changes = Array.isArray(config) ? config.map((c) => c.from).filter((from) => from > start).sort() : [];
  const starts = [start, ...changes];
  return starts.map((from, i) => ({
    vendorUserId,
    rate: tasaVigente(config, from) ?? TASA_COMISION_POR_DEFECTO,
    from,
    to: i + 1 < starts.length ? addDays(starts[i + 1], -1) : null,
  }));
};
