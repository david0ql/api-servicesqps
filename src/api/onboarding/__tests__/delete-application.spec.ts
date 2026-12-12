jest.mock('src/config/env', () => ({ __esModule: true, default: { ONBOARDING_RETENTION_DAYS: 90, ONBOARDING_DRAFT_RETENTION_DAYS: 30 } }));

import { ConflictException, NotFoundException } from '@nestjs/common';
import { OnboardingRetentionService } from '../onboarding-retention.service';
import { createFakeRepo } from './fake-repo.helper-spec';

const meta = { ip: '1.2.3.4', userAgent: 'jest' } as any;

const build = (app: any, used = 0) => {
  const applications = createFakeRepo<any>([{ id: '5', firstName: 'Ana', lastName: 'P', email: 'ana@example.com', phone: '+17865551234', steps: {}, sensitiveEnc: 'x', ...app }]);
  const files = createFakeRepo<any>([]);
  const users = {
    findOne: async ({ where }: any) => (where.id === '70' ? { id: '70', roleId: '4', profilePhotoPath: 'users/70/a.bin' } : null),
    delete: jest.fn(async () => ({ affected: 1 })),
    query: jest.fn(async () => [{ used }]),
  };
  const storage = { remove: jest.fn(async () => undefined) };
  const audit = { log: jest.fn() };
  const service = new OnboardingRetentionService(applications as any, files as any, {} as any, storage as any, audit as any, users as any);
  return { service, applications, users, storage, audit };
};

describe('eliminar registro desde la web', () => {
  it('rechazada: borra los datos y la saca de la lista', async () => {
    const { service, applications, audit } = build({ status: 'rejected', userId: null });
    await service.deleteByAdmin('5', { id: '1' }, meta);
    expect(applications.rows[0]).toMatchObject({ status: 'purged', email: null, sensitiveEnc: null });
    expect(applications.rows[0].phone).not.toContain('786555');
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'deleted', actorUserId: '1' }));
    await expect(service.deleteByAdmin('5', { id: '1' }, meta)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('aprobada de prueba: también borra el usuario que nunca trabajó', async () => {
    const { service, applications, users, storage } = build({ status: 'approved', userId: '70' });
    await expect(service.deleteByAdmin('5', { id: '1' }, meta)).resolves.toMatchObject({ userDeleted: true });
    expect(users.delete).toHaveBeenCalledWith({ id: '70' });
    expect(storage.remove).toHaveBeenCalledWith('users/70/a.bin');
    expect(applications.rows[0]).toMatchObject({ status: 'purged', userId: null });
  });

  it('aprobada con servicios: no borra nada', async () => {
    const { service, applications, users } = build({ status: 'approved', userId: '70' }, 1);
    await expect(service.deleteByAdmin('5', { id: '1' }, meta)).rejects.toBeInstanceOf(ConflictException);
    expect(users.delete).not.toHaveBeenCalled();
    expect(applications.rows[0]).toMatchObject({ status: 'approved', email: 'ana@example.com' });
  });
});
