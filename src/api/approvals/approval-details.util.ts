import { typeText } from './approval-summary.util';

/** Una línea de la aprobación. `before` solo viene al editar: lo que había antes. */
export interface ApprovalDetail {
  label: string;
  value: string;
  before?: string;
}

/** Nombres ya consultados en la base (id -> texto). */
export interface DetailLookups {
  types?: Record<string, { cleaningType?: string | null; description?: string | null; price?: unknown }>;
  users?: Record<string, string>;
  statuses?: Record<string, string>;
  communities?: Record<string, string>;
  extras?: Record<string, string>;
}

const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

const day = (v: unknown): string => {
  const raw = v instanceof Date ? v.toISOString() : text(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : raw;
};

/** 00:00 = sin hora. */
const hour = (v: unknown): string => {
  const m = /^(\d{1,2}):(\d{2})/.exec(text(v));
  if (!m) return text(v);
  const h = Number(m[1]);
  if (h === 0 && m[2] === '00') return 'Sin hora';
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
};

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === null || v === undefined || v === '' ? [] : [v]);

/** Campos del servicio en el orden en que conviene leerlos. */
const FIELDS: { key: string; label: string; show: (v: unknown, l: DetailLookups) => string }[] = [
  { key: 'typeId', label: 'Tipo de servicio', show: (v, l) => (text(v) ? typeText(l.types?.[text(v)]) ?? `#${text(v)}` : '') },
  { key: 'typePrice', label: 'Precio', show: (v) => (text(v) ? `$${Number(v).toFixed(2)}` : '') },
  { key: 'communityId', label: 'Comunidad', show: (v, l) => (text(v) ? l.communities?.[text(v)] ?? `#${text(v)}` : '') },
  { key: 'unitNumber', label: 'Unidad', show: (v) => text(v) },
  { key: 'unitySize', label: 'Tamaño', show: (v) => (text(v).toUpperCase() === 'N/A' ? '' : text(v)) },
  { key: 'date', label: 'Fecha', show: (v) => day(v) },
  { key: 'schedule', label: 'Hora', show: (v) => hour(v) },
  { key: 'daysOfWeek', label: 'Días', show: (v) => list(v).map(text).join(', ') },
  { key: 'userId', label: 'Cleaner', show: (v, l) => (text(v) ? l.users?.[text(v)] ?? `#${text(v)}` : 'Sin asignar') },
  { key: 'extraId', label: 'Extras', show: (v, l) => list(v).map((id) => l.extras?.[text(id)] ?? `#${text(id)}`).join(', ') },
  { key: 'extraIds', label: 'Extras', show: (v, l) => list(v).map((id) => l.extras?.[text(id)] ?? `#${text(id)}`).join(', ') },
  { key: 'comment', label: 'Comentario', show: (v) => text(v) },
  { key: 'statusId', label: 'Estado', show: (v, l) => (text(v) ? l.statuses?.[text(v)] ?? `#${text(v)}` : '') },
];

/**
 * Detalle de una solicitud de servicio. Al crear, todo lo que se va a guardar;
 * al editar (hay `current`), solo lo que cambia, con el valor anterior.
 */
export const serviceRequestDetails = (
  body: Record<string, any> | null | undefined,
  lookups: DetailLookups,
  current?: Record<string, any> | null,
): ApprovalDetail[] => {
  if (!body) return [];
  const price = lookups.types?.[text(body.typeId)]?.price;
  const data: Record<string, any> = { ...body, ...(price !== undefined ? { typePrice: price } : {}) };
  const out: ApprovalDetail[] = [];
  for (const f of FIELDS) {
    if (!(f.key in data)) continue;
    const value = f.show(data[f.key], lookups);
    if (current) {
      // Los extras y el precio no vienen en el registro: se muestran tal como quedarán.
      if (!(f.key in current)) {
        if (value && f.key !== 'typePrice') out.push({ label: f.label, value });
        continue;
      }
      const before = f.show(current[f.key], lookups);
      if (before === value) continue;
      out.push({ label: f.label, value: value || 'Vacío', before: before || 'Vacío' });
    } else if (value) {
      out.push({ label: f.label, value });
    }
  }
  return out;
};

/** true si la solicitud necesitaba datos y se perdieron: no se puede aplicar. */
export const requestDataLost = (change: { method: string; body: unknown }): boolean =>
  ['POST', 'PUT', 'PATCH'].includes(change.method.toUpperCase()) && (change.body === null || change.body === undefined);

export const dataLostMessage = (requester?: string | null) =>
  `Los datos de esta solicitud se perdieron por un error del sistema, así que no se puede aplicar. Pídele a ${requester || 'quien la envió'} que la envíe de nuevo.`;
