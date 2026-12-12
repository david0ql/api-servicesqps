/** JSON en longtext (MariaDB guarda JSON como longtext igualmente). */
export const jsonTransformer = {
  to: (value: unknown) => (value === null || value === undefined ? null : JSON.stringify(value)),
  from: (value: string | null) => {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'object') return value;
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  },
};
