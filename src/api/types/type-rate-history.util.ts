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
