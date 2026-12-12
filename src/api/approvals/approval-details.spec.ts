import { getMetadataArgsStorage } from 'typeorm';
import { readdirSync } from 'fs';
import { join } from 'path';
import { requestDataLost, serviceRequestDetails } from './approval-details.util';
import { buildApprovalSummary } from './approval-summary.util';

const lookups = {
  types: { '40': { cleaningType: 'Deep Clean', description: '2X2 Bedroom', price: 165 }, '38': { cleaningType: 'Deep Clean', description: '1x1 Bedroom', price: 145 } },
  users: { '219': 'Diego' }, statuses: { '2': 'Pending' }, communities: { '3': 'Kestra Apartments' }, extras: { '20': 'Trash' },
};
const body = { date: '2026-12-10', schedule: '00:00', comment: '', communityId: '3', extraId: ['20'], statusId: '2', typeId: '40', unitNumber: '2305', unitySize: 'N/A', userId: '219' };

describe('detalle de la aprobación', () => {
  it('al crear muestra primero el tipo de servicio, y todo con nombres', () => {
    const d = serviceRequestDetails(body, lookups);
    expect(d[0]).toEqual({ label: 'Tipo de servicio', value: 'Deep Clean 2X2 Bedroom' });
    expect(Object.fromEntries(d.map((x) => [x.label, x.value]))).toMatchObject({
      Precio: '$165.00', Comunidad: 'Kestra Apartments', Unidad: '2305', Fecha: '12/10/2026', Hora: 'Sin hora', Cleaner: 'Diego', Extras: 'Trash', Estado: 'Pending',
    });
    expect(d.find((x) => x.label === 'Comentario' || x.label === 'Tamaño')).toBeUndefined();
  });

  it('al editar muestra solo lo que cambia, con el valor anterior', () => {
    const current = { ...body, extraId: undefined, typeId: '38', schedule: '00:00:00' };
    delete (current as any).extraId;
    const d = serviceRequestDetails({ ...body, extraId: [] }, lookups, current);
    expect(d).toEqual([{ label: 'Tipo de servicio', value: 'Deep Clean 2X2 Bedroom', before: 'Deep Clean 1x1 Bedroom' }]);
  });

  it('el resumen del SMS incluye el tipo', () => {
    expect(buildApprovalSummary({ method: 'POST', path: '/services', body, target: { communityName: 'Kestra Apartments', type: lookups.types['40'] } }))
      .toBe('crear servicio (Deep Clean 2X2 Bedroom, Kestra Apartments, 12/10/2026, unidad 2305)');
  });

  it('reconoce las solicitudes que perdieron sus datos', () => {
    expect(requestDataLost({ method: 'POST', body: null })).toBe(true);
    expect(requestDataLost({ method: 'DELETE', body: null })).toBe(false);
    expect(requestDataLost({ method: 'POST', body: {} })).toBe(false);
  });

  it('ninguna entidad usa columnas json: synchronize las borraría en cada arranque', () => {
    const dir = join(__dirname, '../../entities');
    readdirSync(dir).filter((f) => f.endsWith('.entity.ts')).forEach((f) => require(join(dir, f)));
    expect(getMetadataArgsStorage().columns.filter((c) => c.options.type === 'json').map((c) => c.propertyName)).toEqual([]);
  });
});
