import {
  calcularComisionesVendedores,
  facturadoDelServicio,
  totalComisiones,
  TASA_COMISION_POR_DEFECTO,
} from './vendor-commissions.util';
import { ServicesEntity } from '../../entities/services.entity';

const servicio = (opciones: {
  fecha?: string;
  precio?: number;
  comision?: number;
  extras?: { precio: number; comision: number }[];
  comunidad?: {
    id?: string;
    nombre?: string;
    vendorUserId?: string | null;
    vendorNombre?: string;
    desde?: string | null;
    tasa?: number | null;
  } | null;
}): ServicesEntity => ({
  date: opciones.fecha ?? '2026-09-10',
  type: { price: opciones.precio ?? 0, commission: opciones.comision ?? 0 },
  extrasByServices: (opciones.extras ?? []).map((e) => ({
    extra: { itemPrice: e.precio, commission: e.comision },
  })),
  community: opciones.comunidad === null ? null : {
    id: opciones.comunidad?.id ?? '41',
    communityName: opciones.comunidad?.nombre ?? 'Alton Serenoa',
    vendorUserId: opciones.comunidad?.vendorUserId === undefined ? '220' : opciones.comunidad.vendorUserId,
    vendorAssignedAt: opciones.comunidad?.desde === undefined ? null : opciones.comunidad.desde,
    vendorCommissionRate: opciones.comunidad?.tasa === undefined ? null : opciones.comunidad.tasa,
    vendorUser: { name: opciones.comunidad?.vendorNombre ?? 'Diego Pinto' },
  },
} as unknown as ServicesEntity);

describe('facturadoDelServicio', () => {
  it('no resta la comision de la cleaner al precio cobrado', () => {
    expect(facturadoDelServicio(servicio({ precio: 155, comision: 90 }))).toBe(155);
  });

  it('suma el precio de los extras', () => {
    const s = servicio({ precio: 155, comision: 90, extras: [{ precio: 40, comision: 20 }] });
    expect(facturadoDelServicio(s)).toBe(195); // 155 + 40
  });

  it('no explota con datos faltantes', () => {
    expect(facturadoDelServicio({} as ServicesEntity)).toBe(0);
  });
});

describe('calcularComisionesVendedores', () => {
  it('aplica el 10% por defecto sobre la facturacion, sin descontar a la cleaner', () => {
    // Caso real de Alton Serenoa: facturado 2035, comisiones 965
    const servicios = [servicio({ precio: 2035, comision: 965 })];
    const [vendedor] = calcularComisionesVendedores(servicios);

    expect(vendedor.base).toBe(2035);
    expect(vendedor.comision).toBe(203.5); // y NO 107, que seria sobre el neto despues de cleaners
  });

  it('incluye el precio de los extras en la base', () => {
    const servicios = [servicio({ precio: 155, comision: 90, extras: [{ precio: 40, comision: 20 }] })];
    const [vendedor] = calcularComisionesVendedores(servicios);

    expect(vendedor.base).toBe(195);
    expect(vendedor.comision).toBe(19.5);
  });

  it('ignora los complex sin vendedor asignado', () => {
    const servicios = [
      servicio({ precio: 100, comision: 40, comunidad: { vendorUserId: null } }),
      servicio({ precio: 100, comision: 40 }),
    ];
    const resultado = calcularComisionesVendedores(servicios);
    expect(resultado).toHaveLength(1);
    expect(resultado[0].base).toBe(100);
  });

  it('no cobra por servicios anteriores a la fecha en que se asigno el vendedor', () => {
    const servicios = [
      servicio({ fecha: '2026-08-01', precio: 100, comision: 40, comunidad: { desde: '2026-09-01' } }),
      servicio({ fecha: '2026-09-05', precio: 100, comision: 40, comunidad: { desde: '2026-09-01' } }),
    ];
    const [vendedor] = calcularComisionesVendedores(servicios);
    expect(vendedor.base).toBe(100); // solo el de septiembre
  });

  it('cuenta el servicio del mismo dia en que se asigno', () => {
    const servicios = [servicio({ fecha: '2026-09-01', precio: 100, comision: 40, comunidad: { desde: '2026-09-01' } })];
    expect(calcularComisionesVendedores(servicios)[0].base).toBe(100);
  });

  it('respeta una tasa distinta pactada con un vendedor', () => {
    const servicios = [servicio({ precio: 1000, comision: 0, comunidad: { tasa: 0.15 } })];
    expect(calcularComisionesVendedores(servicios)[0].comision).toBe(150);
  });

  it('agrupa por vendedor y desglosa por complex', () => {
    const servicios = [
      servicio({ precio: 200, comision: 100, comunidad: { id: '1', nombre: 'Kestra' } }),
      servicio({ precio: 300, comision: 100, comunidad: { id: '2', nombre: 'Urbana' } }),
      servicio({ precio: 100, comision: 50, comunidad: { id: '3', nombre: 'Zen', vendorUserId: '221', vendorNombre: 'Felix Estevez' } }),
    ];
    const resultado = calcularComisionesVendedores(servicios);

    expect(resultado).toHaveLength(2);
    const diego = resultado.find((v) => v.vendorName === 'Diego Pinto')!;
    expect(diego.base).toBe(500);          // 200 + 300
    expect(diego.comision).toBe(50);
    expect(diego.complexes.map((c) => c.communityName).sort()).toEqual(['Kestra', 'Urbana']);
  });

  it('la suma de los complex cuadra con el total del vendedor', () => {
    const servicios = [
      servicio({ precio: 155.55, comision: 90.05, comunidad: { id: '1' } }),
      servicio({ precio: 110.11, comision: 50.07, comunidad: { id: '2' } }),
      servicio({ precio: 99.99, comision: 33.33, comunidad: { id: '3' } }),
    ];
    const [vendedor] = calcularComisionesVendedores(servicios);
    const suma = vendedor.complexes.reduce((s, c) => s + c.comision, 0);
    expect(Math.round(suma * 100) / 100).toBe(vendedor.comision);
  });

  it('sin servicios devuelve lista vacia y total cero', () => {
    expect(calcularComisionesVendedores([])).toEqual([]);
    expect(totalComisiones([])).toBe(0);
  });

  it('la tasa por defecto es 10%', () => {
    expect(TASA_COMISION_POR_DEFECTO).toBe(0.10);
  });
});

describe('vendedor global (sin complex asignados)', () => {
  const svc = (id: string, date: string, price: number, community: any) =>
    ({ id, date, type: { price }, extrasByServices: [{ extra: { itemPrice: 10 } }], community } as any);
  const cA = { id: 'A', communityName: 'Alpha', vendorUserId: null };
  const cB = { id: 'B', communityName: 'Beta', vendorUserId: '250', vendorUser: { name: 'Otro' }, vendorAssignedAt: '2026-01-01' };
  const diego = { vendorUserId: '249', rate: 0.2, from: '2026-11-16', name: 'Diego Pinto (Vendedor)' };

  it('cobra 20% de lo facturado de todos los complex desde la fecha', () => {
    const res = calcularComisionesVendedores([
      svc('1', '2026-11-15', 100, cA), // antes de la fecha: no cuenta para Diego
      svc('2', '2026-11-16', 100, cA),
      svc('3', '2026-11-20', 200, cB),
    ], [diego]);
    const d = res.find((v) => v.vendorUserId === '249')!;
    expect(d.base).toBe(320); // (100+10) + (200+10)
    expect(d.comision).toBe(64);
    expect(d.complexes.map((c) => c.communityName).sort()).toEqual(['Alpha', 'Beta']);
    // El vendedor del complex B sigue cobrando su 10% aparte
    expect(res.find((v) => v.vendorUserId === '250')!.comision).toBe(21);
  });

  it('sin vendedores globales todo queda como antes', () => {
    const res = calcularComisionesVendedores([svc('2', '2026-11-16', 100, cA)]);
    expect(res).toEqual([]);
  });
});

describe('tasa por vendedor (config)', () => {
  it('Diego cobra 20% solo de sus complex asignados; los demás vendedores 10%', () => {
    const svc = (date: string, community: any) => ({ date, type: { price: 100 }, extrasByServices: [], community } as any);
    const deDiego = { id: 'D', communityName: 'Diego Complex', vendorUserId: '249', vendorUser: { name: 'Diego' }, vendorAssignedAt: '2026-11-16' };
    const deOtro = { id: 'O', communityName: 'Otro Complex', vendorUserId: '250', vendorUser: { name: 'Otro' }, vendorAssignedAt: '2026-01-01' };
    const sinVendedor = { id: 'S', communityName: 'Libre', vendorUserId: null };
    const res = calcularComisionesVendedores(
      [svc('2026-11-17', deDiego), svc('2026-11-17', deOtro), svc('2026-11-17', sinVendedor), svc('2026-11-10', deDiego)],
      [],
      { '249': 0.2 },
    );
    expect(res.find((v) => v.vendorUserId === '249')).toMatchObject({ base: 100, comision: 20 });
    expect(res.find((v) => v.vendorUserId === '250')).toMatchObject({ base: 100, comision: 10 });
    expect(res).toHaveLength(2);
  });
});


describe('tasa del vendedor con historial (Felix Estevez: 10% -> 20% desde 2026-12-08)', () => {
  const historial = { '250': [{ from: '2026-09-07', rate: 0.10 }, { from: '2026-12-08', rate: 0.20 }] };
  const com = { vendorUserId: '250', vendorNombre: 'Felix Estevez (Vendedor)', id: '51', nombre: 'Origin at Shingle Creek', desde: '2026-09-07' };

  it('antes del cambio sigue al 10% (reportes pasados intactos)', () => {
    const [v] = calcularComisionesVendedores([servicio({ fecha: '2026-12-07', precio: 100, comunidad: com })], [], historial);
    expect(v.comision).toBe(10);
  });

  it('desde el 08/12 cobra 20%', () => {
    const [v] = calcularComisionesVendedores([servicio({ fecha: '2026-12-08', precio: 100, comunidad: com })], [], historial);
    expect(v.comision).toBe(20);
    expect(v.complexes[0].tasa).toBe(0.2);
  });

  it('una semana que cruza el cambio sale en dos filas, una por tasa', () => {
    const [v] = calcularComisionesVendedores([
      servicio({ fecha: '2026-12-07', precio: 100, comunidad: com }),
      servicio({ fecha: '2026-12-09', precio: 100, comunidad: com }),
    ], [], historial);
    expect(v.comision).toBe(30);
    expect(v.base).toBe(200);
    expect(v.complexes.map((c) => [c.tasa, c.base, c.comision])).toEqual([[0.2, 100, 20], [0.1, 100, 10]]);
  });

  it('la tasa propia del complex sigue mandando', () => {
    const [v] = calcularComisionesVendedores([servicio({ fecha: '2026-12-09', precio: 100, comunidad: { ...com, tasa: 0.05 } })], [], historial);
    expect(v.comision).toBe(5);
  });
});
