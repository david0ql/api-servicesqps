import moment from 'moment-timezone';

import { ServicesEntity } from '../../entities/services.entity';

/**
 * Comisiones de los vendedores asociados (brokers).
 *
 * Base de calculo, corregida por Felix el 02/10/2026:
 *   "debe ser tomado el 10% del service price + 10% del extra price"
 *
 *   base = precio de servicios + precio de extras
 *
 * Es decir, sobre lo FACTURADO al complex, sin descontar lo que se le paga a
 * la cleaner ni los gastos generales. El 05/09/2026 se habia confirmado lo
 * contrario (sobre el neto despues de cleaners); quedo descartado.
 *
 * La comision solo cuenta desde que al complex se le asigno el vendedor
 * (vendorAssignedAt): los reportes de semanas anteriores salen como siempre.
 */

export const TASA_COMISION_POR_DEFECTO = 0.10;

export interface ComisionPorComplex {
  communityId: string;
  communityName: string;
  base: number;
  tasa: number;
  comision: number;
}

export interface ComisionVendedor {
  vendorUserId: string;
  vendorName: string;
  base: number;
  comision: number;
  complexes: ComisionPorComplex[];
}

const numero = (valor: unknown): number => {
  const n = Number(valor ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Lo facturado por un servicio: precio del servicio + precio de sus extras. */
export function facturadoDelServicio(service: ServicesEntity): number {
  const precioServicio = numero(service.type?.price);

  const extras = service.extrasByServices ?? [];
  const precioExtras = extras.reduce((suma, e) => suma + numero(e?.extra?.itemPrice), 0);

  return precioServicio + precioExtras;
}

/**
 * Agrupa por vendedor las comisiones de los servicios del periodo.
 * Solo entran los complex que tienen vendedor asignado y cuya fecha de
 * asignacion es anterior o igual a la fecha del servicio.
 */
export interface VendedorGlobal {
  vendorUserId: string;
  rate: number;
  /** YYYY-MM-DD: solo cuentan servicios con fecha >= from. */
  from: string;
  name?: string;
}

/** Tasa de un vendedor: fija, o con historial (cada tramo rige desde `from`, YYYY-MM-DD). */
export type TasaVendedorConfig = number | Array<{ from: string; rate: number }>;

/**
 * Tasa vigente para la fecha del servicio. Con historial, gana el último tramo
 * cuyo `from` sea <= fecha; antes del primer tramo rige la tasa por defecto.
 */
export function tasaVigente(config: TasaVendedorConfig | undefined, fechaServicio: unknown): number | undefined {
  if (config == null) return undefined;
  if (typeof config === 'number') return config;
  const fecha = moment.utc(fechaServicio as any).format('YYYY-MM-DD');
  let vigente: number | undefined;
  for (const tramo of [...config].sort((a, b) => a.from.localeCompare(b.from))) {
    if (tramo.from <= fecha) vigente = tramo.rate;
  }
  return vigente;
}

export function calcularComisionesVendedores(
  services: ServicesEntity[],
  vendedoresGlobales: VendedorGlobal[] = [],
  tasasPorVendedor: Record<string, TasaVendedorConfig> = {},
): ComisionVendedor[] {
  // Comisión sin redondear por complex: con tasas por fecha, un periodo puede
  // mezclar dos tasas y se suma servicio por servicio.
  const comisionExacta = new Map<ComisionPorComplex, number>();
  const porVendedor = new Map<string, ComisionVendedor>();
  const idsGlobales = new Set(vendedoresGlobales.map((g) => String(g.vendorUserId)));

  const acumular = (
    vendorId: string,
    vendorName: string,
    community: ServicesEntity['community'],
    tasa: number,
    facturado: number,
  ) => {
    if (!porVendedor.has(vendorId)) {
      porVendedor.set(vendorId, { vendorUserId: vendorId, vendorName, base: 0, comision: 0, complexes: [] });
    }
    const vendedor = porVendedor.get(vendorId)!;
    const communityId = community?.id ?? 'sin-complex';
    let complex = vendedor.complexes.find((c) => c.communityId === communityId);
    if (!complex) {
      complex = { communityId, communityName: community?.communityName ?? 'Sin nombre', base: 0, tasa, comision: 0 };
      vendedor.complexes.push(complex);
    }
    complex.base += facturado;
    vendedor.base += facturado;
    comisionExacta.set(complex, (comisionExacta.get(complex) ?? 0) + facturado * tasa);
  };

  // Vendedores globales (sin complex asignados): tasa sobre lo facturado de todos los complex.
  for (const service of services) {
    for (const global of vendedoresGlobales) {
      const desde = moment.utc(global.from, 'YYYY-MM-DD', true);
      const fechaServicio = moment.utc(service.date);
      if (desde.isValid() && fechaServicio.isValid() && fechaServicio.isBefore(desde, 'day')) continue;
      acumular(String(global.vendorUserId), global.name ?? 'Vendedor', service.community, numero(global.rate), facturadoDelServicio(service));
    }
  }

  for (const service of services) {
    const community = service.community;
    const vendorId = community?.vendorUserId;
    if (!community || !vendorId) continue;
    // Un vendedor global ya cobra sobre todos los complex: no se cuenta dos veces.
    if (idsGlobales.has(String(vendorId))) continue;

    // La comision aplica desde que se le asigno el vendedor al complex.
    if (community.vendorAssignedAt) {
      const desde = moment.utc(community.vendorAssignedAt, 'YYYY-MM-DD', true);
      const fechaServicio = moment.utc(service.date);
      if (desde.isValid() && fechaServicio.isValid() && fechaServicio.isBefore(desde, 'day')) {
        continue;
      }
    }

    // Tasa: la del complex si la tiene; si no, la del vendedor (config); si no, 10%.
    const tasa = community.vendorCommissionRate != null
      ? numero(community.vendorCommissionRate)
      : (tasaVigente(tasasPorVendedor[String(vendorId)], service.date) ?? TASA_COMISION_POR_DEFECTO);

    acumular(vendorId, community.vendorUser?.name ?? 'Vendedor', community, tasa, facturadoDelServicio(service));
  }

  // El redondeo se hace UNA sola vez, sobre el total de cada complex, para que
  // la suma de los complex cuadre con el total del vendedor.
  for (const vendedor of porVendedor.values()) {
    vendedor.comision = 0;
    for (const complex of vendedor.complexes) {
      const exacta = comisionExacta.get(complex) ?? complex.base * complex.tasa;
      // Tasa efectiva del periodo (si cambió a mitad, queda el promedio ponderado).
      if (complex.base > 0) complex.tasa = Math.round((exacta / complex.base) * 10000) / 10000;
      complex.base = redondear(complex.base);
      complex.comision = redondear(exacta);
      vendedor.comision += complex.comision;
    }
    vendedor.base = redondear(vendedor.base);
    vendedor.comision = redondear(vendedor.comision);
    vendedor.complexes.sort((a, b) => b.comision - a.comision);
  }

  return [...porVendedor.values()].sort((a, b) => b.comision - a.comision);
}

export function totalComisiones(comisiones: ComisionVendedor[]): number {
  return redondear(comisiones.reduce((suma, v) => suma + v.comision, 0));
}

function redondear(valor: number): number {
  return Math.round((valor + Number.EPSILON) * 100) / 100;
}
