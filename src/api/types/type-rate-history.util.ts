import moment from 'moment-timezone';

/**
 * Historial de precio/comisión de los tipos (types).
 *
 * Los informes calculan con service.type.price y service.type.commission. Si
 * se cambia el valor del tipo, cambiaban también todos los meses pasados.
 * Ahora cada servicio puede tener su precio y comisión congelados
 * (type_price_snapshot / type_commission_snapshot) y, al cargarlo, esos valores
 * reemplazan los del tipo. Cuando un tipo cambia de valores:
 *  - los servicios ANTERIORES a la fecha de vigencia que aún no tenían valores
 *    congelados guardan los valores viejos;
 *  - los servicios desde la fecha de vigencia quedan sin congelar y usan los
 *    valores nuevos del tipo.
 */

export const RATE_TIMEZONE = 'America/New_York';

export const todayYmd = (now: Date = new Date()): string => moment(now).tz(RATE_TIMEZONE).format('YYYY-MM-DD');

const toNumber = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** true si el cambio toca el precio o la comisión del tipo. */
export const rateChanged = (
  current: { price?: unknown; commission?: unknown },
  next: { price?: unknown; commission?: unknown },
): boolean =>
  (next.price !== undefined && next.price !== null && toNumber(next.price) !== toNumber(current.price)) ||
  (next.commission !== undefined && next.commission !== null && toNumber(next.commission) !== toNumber(current.commission));

/** Reemplaza service.type.price/commission por los congelados (copia del tipo). */
export const applyTypeRateSnapshot = (service: {
  type?: any;
  typePriceSnapshot?: number | string | null;
  typeCommissionSnapshot?: number | string | null;
}): void => {
  if (!service?.type) return;
  const hasPrice = service.typePriceSnapshot !== null && service.typePriceSnapshot !== undefined;
  const hasCommission = service.typeCommissionSnapshot !== null && service.typeCommissionSnapshot !== undefined;
  if (!hasPrice && !hasCommission) return;
  const copy = Object.assign(Object.create(Object.getPrototypeOf(service.type)), service.type);
  if (hasPrice) copy.price = toNumber(service.typePriceSnapshot);
  if (hasCommission) copy.commission = service.typeCommissionSnapshot;
  service.type = copy;
};

type RateSnapshot = { typePriceSnapshot: number | string | null; typeCommissionSnapshot: number | string | null };

/**
 * Valores congelados que debe tener un servicio para la fecha `date`, según el
 * último cambio de valores de su tipo. Se usa cuando un servicio cambia de
 * fecha: si pasa a la vigencia del valor nuevo se descongela; si pasa a antes
 * y no tenía valores congelados, toma los valores anteriores del tipo.
 */
export const snapshotForDate = (
  type: { ratesEffectiveFrom?: string | null; previousPrice?: number | string | null; previousCommission?: number | string | null } | null | undefined,
  date: string | null | undefined,
  current: RateSnapshot,
): RateSnapshot => {
  const from = type?.ratesEffectiveFrom ? String(type.ratesEffectiveFrom).slice(0, 10) : null;
  const ymd = date ? String(date).slice(0, 10) : null;
  if (!from || !ymd) return current;
  if (ymd >= from) return { typePriceSnapshot: null, typeCommissionSnapshot: null };
  const frozen = current.typePriceSnapshot != null || current.typeCommissionSnapshot != null;
  if (frozen || type.previousPrice == null || type.previousCommission == null) return current;
  return { typePriceSnapshot: toNumber(type.previousPrice), typeCommissionSnapshot: type.previousCommission };
};
