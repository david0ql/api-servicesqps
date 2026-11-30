import { join, resolve } from 'path';

import { secureStorageRoot } from './legal-storage.util';

describe('secureStorageRoot', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('usa el mismo directorio que los archivos de onboarding (ONBOARDING_STORAGE_DIR)', () => {
    delete process.env.SECURE_STORAGE_DIR;
    process.env.ONBOARDING_STORAGE_DIR = '/var/qps/secure';
    expect(secureStorageRoot()).toBe(resolve('/var/qps/secure'));
  });

  it('SECURE_STORAGE_DIR tiene prioridad', () => {
    process.env.SECURE_STORAGE_DIR = '/srv/legal';
    process.env.ONBOARDING_STORAGE_DIR = '/var/qps/secure';
    expect(secureStorageRoot()).toBe(resolve('/srv/legal'));
  });

  it('rutas relativas se resuelven contra el cwd; sin configuración, <cwd>/secure-storage', () => {
    delete process.env.SECURE_STORAGE_DIR;
    process.env.ONBOARDING_STORAGE_DIR = 'data/secure';
    expect(secureStorageRoot()).toBe(resolve(join(process.cwd(), 'data/secure')));
    process.env.ONBOARDING_STORAGE_DIR = '';
    expect(secureStorageRoot()).toBe(resolve(join(process.cwd(), 'secure-storage')));
  });
});
