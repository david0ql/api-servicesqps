import { FindOperator } from 'typeorm';

/** Repositorio en memoria mínimo (where con igualdad, IsNull, MoreThan, LessThan, In). */
export const matches = (row: any, where: Record<string, any> = {}) =>
  Object.entries(where).every(([key, cond]) => {
    const value = row[key];
    if (cond instanceof FindOperator) {
      const op = cond.type;
      const v = cond.value as any;
      if (op === 'isNull') return value === null || value === undefined;
      if (op === 'moreThan') return value > v;
      if (op === 'lessThan') return value < v;
      if (op === 'in') return (v as any[]).includes(value);
      throw new Error(`op ${op} no soportado`);
    }
    return value === cond;
  });

export const createFakeRepo = <T extends Record<string, any>>(rows: T[] = []) => {
  let seq = rows.length;
  const repo = {
    rows,
    create: (data: Partial<T>) => ({ ...data }) as T,
    save: async (data: T) => {
      if (data.id && rows.find((r) => r.id === data.id)) {
        Object.assign(rows.find((r) => r.id === data.id), data);
        return data;
      }
      const row = { createdAt: new Date(), ...data, id: data.id ?? String(++seq) } as T;
      rows.push(row);
      return row;
    },
    insert: async (data: T) => {
      rows.push({ ...data, id: data.id ?? String(++seq) });
    },
    count: async ({ where }: any) => rows.filter((r) => matches(r, where)).length,
    find: async ({ where }: any = {}) => rows.filter((r) => matches(r, where)),
    findOne: async ({ where, order }: any) => {
      const list = rows.filter((r) => matches(r, where));
      if (order?.id === 'DESC') list.sort((a, b) => Number(b.id) - Number(a.id));
      return list[0] ?? null;
    },
    update: async (where: any, patch: Partial<T>) => {
      const list = rows.filter((r) => matches(r, where));
      list.forEach((r) => Object.assign(r, patch));
      return { affected: list.length };
    },
  };
  return repo;
};
