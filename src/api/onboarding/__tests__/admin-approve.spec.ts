jest.mock('src/config/env', () => ({
  __esModule: true,
  default: { ONBOARDING_APP_DOWNLOAD_URL: 'https://qps.app/download', ONBOARDING_SMS_ENABLED: true, ONBOARDING_MAX_FILES: 20 },
}));

import { ConflictException, ForbiddenException, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as bcrypt from 'bcryptjs';

import { OnboardingAdminService, detectPlatform } from '../onboarding-admin.service';
import { OnboardingAdminGuard, SUPER_ADMIN_ONLY_KEY } from '../auth/onboarding-admin.guard';
import { OnboardingService } from '../onboarding.service';
import { createFakeRepo } from './fake-repo.helper-spec';

const meta = { ip: '1.2.3.4', userAgent: 'jest' };
const superAdmin = { id: '1', roleId: '1' } as any;
const adminPapel = { id: '2', roleId: '9' } as any;

const build = (status = 'in_review', takenCount = 0) => {
  const applications = createFakeRepo<any>([
    { id: '5', status, language: 'es', firstName: 'Ana', lastName: 'Pérez', email: 'ana@example.com', phone: '+17865551234', steps: {}, userId: null },
  ]);
  const files = createFakeRepo<any>([
    { id: 'f1', applicationId: '5', kind: 'profile_photo', mime: 'image/jpeg', storagePath: 'onboarding/5/f1.bin', deletedAt: null, createdAt: new Date() },
  ]);
  const usersRepo = createFakeRepo<any>([]);
  const users = {
    ...usersRepo,
    createQueryBuilder: () => ({ where: () => ({ getCount: async () => takenCount }) }),
  };
  const onboarding = { buildView: async (app: any) => ({ id: app.id, status: app.status, files: [] }), getSensitive: async () => ({ taxId: '212456789' }) };
  const storage = { copy: jest.fn(async () => ({ storagePath: 'users/1/copy.bin' })) };
  const audit = { log: jest.fn() };
  const notify = { sendInBackground: jest.fn(), statusLink: () => null };
  const legal = { hasValidConsent: async () => true, hasW9: async () => true, linkSignaturesToUser: jest.fn() };
  const downloadCodes = { assign: jest.fn(async () => codeToAssign) };
  const service = new OnboardingAdminService(
    applications as any, files as any, users as any, onboarding as any, storage as any, audit as any, notify as any, legal as any,
    downloadCodes as any,
  );
  return { service, applications, usersRepo, storage, notify, legal, audit, downloadCodes };
};

let codeToAssign: any = null;

describe('aprobar solicitud -> crea el usuario cleaner', () => {
  it('crea rol 4 con clave temporal, cambio obligatorio y training pendiente', async () => {
    const { service, applications, usersRepo, storage, notify, legal } = build();
    const result = await service.approve('5', { notes: 'ok' }, superAdmin, meta);

    expect(usersRepo.rows).toHaveLength(1);
    const user = usersRepo.rows[0];
    expect(user).toMatchObject({
      name: 'Ana Pérez',
      email: 'ana@example.com',
      phoneNumber: '+17865551234',
      roleId: '4',
      isActive: true,
      mustChangePassword: true,
      onboardingStatus: 'training_pending',
      profilePhotoPath: 'users/1/copy.bin',
    });
    expect(result.temporaryPassword).toMatch(/^[a-z]{4}-\d{4}-[a-z]{4}$/);
    expect(user.password).not.toBe(result.temporaryPassword);
    expect(await bcrypt.compare(result.temporaryPassword, user.password)).toBe(true);
    expect(storage.copy).toHaveBeenCalledWith('onboarding/5/f1.bin', `users/${user.id}`, 'image/jpeg');

    expect(applications.rows[0]).toMatchObject({ status: 'approved', userId: user.id, reviewerUserId: '1' });
    expect(legal.linkSignaturesToUser).toHaveBeenCalledWith('5', user.id);

    const [phone, text, kind] = notify.sendInBackground.mock.calls[0];
    expect(phone).toBe('+17865551234');
    expect(kind).toBe('approved');
    expect(text).toContain('ana@example.com');
    expect(text).toContain(result.temporaryPassword);
    expect(text).toContain('Clave temporal'); // idioma de la solicitud (es)
    expect(text).toContain('https://qps.app/download');
  });

  it('manda en el SMS un código de descarga de iPhone distinto por cleaner', async () => {
    codeToAssign = { url: 'https://apps.apple.com/redeem?code=ABC123&ctx=apps', code: 'ABC123', remaining: 3 };
    try {
      const { service, notify, downloadCodes, usersRepo } = build();
      const result: any = await service.approve('5', {}, superAdmin, meta);
      expect(downloadCodes.assign).toHaveBeenCalledWith('5', usersRepo.rows[0].id);
      const [, text] = notify.sendInBackground.mock.calls[0];
      expect(text).toContain('https://apps.apple.com/redeem?code=ABC123&ctx=apps');
      expect(text).toContain('iPhone');
      expect(text).toContain('Canjear tarjeta de regalo o código > escribe el código: ABC123');
      expect(result.download).toMatchObject({ iosCodesRemaining: 3, noCodesLeft: false });
    } finally {
      codeToAssign = null;
    }
  });

  it('usuario ya existente: 409 y no crea nada', async () => {
    const { service, usersRepo } = build('in_review', 1);
    await expect(service.approve('5', {}, superAdmin, meta)).rejects.toBeInstanceOf(ConflictException);
    expect(usersRepo.rows).toHaveLength(0);
  });

  it('no se puede aprobar un borrador', async () => {
    const { service } = build('draft');
    await expect(service.approve('5', {}, superAdmin, meta)).rejects.toBeInstanceOf(ConflictException);
  });

  it('reveal: rol 9 prohibido, rol 1 permitido y auditado', async () => {
    const { service, audit } = build();
    await expect(service.reveal('5', 'ssn', 'verificar', adminPapel, meta)).rejects.toBeInstanceOf(ForbiddenException);
    const res = await service.reveal('5', 'ssn', 'verificar identidad', superAdmin, meta);
    expect(res).toEqual({ field: 'ssn', value: '212-45-6789' });
    const entry = audit.log.mock.calls.find((c) => c[0].action === 'reveal')[0];
    expect(entry.detail).toEqual({ field: 'ssn', reason: 'verificar identidad', found: true });
    expect(JSON.stringify(entry)).not.toContain('6789');
  });
});

describe('OnboardingAdminGuard', () => {
  const ctx = (roleId: string, superOnly = false): ExecutionContext => {
    const handler = () => undefined;
    if (superOnly) Reflect.defineMetadata(SUPER_ADMIN_ONLY_KEY, true, handler);
    return {
      switchToHttp: () => ({ getRequest: () => ({ user: { user: { id: '1', roleId } } }) }),
      getHandler: () => handler,
      getClass: () => class { },
    } as any;
  };
  const guard = new OnboardingAdminGuard(new Reflector());

  it('rol 1 todo; rol 9 lectura (no reveal); otros roles no', () => {
    expect(guard.canActivate(ctx('1'))).toBe(true);
    expect(guard.canActivate(ctx('1', true))).toBe(true);
    expect(guard.canActivate(ctx('9'))).toBe(true);
    expect(() => guard.canActivate(ctx('9', true))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx('4'))).toThrow(ForbiddenException);
  });
});

describe('pasos 3+ bloqueados sin consentimiento', () => {
  const app = { id: '5', status: 'draft', phone: '+17865551234', steps: {} } as any;
  const service = new OnboardingService(
    null, null, null, null, null, null, null, null,
    { hasValidConsent: async () => false, hasW9: async () => false } as any,
  );

  it.each(['photo', 'identity', 'ssn', 'work_permit', 'banking', 'w9'])('PATCH %s -> 409 CONSENT_REQUIRED', async (step) => {
    const err = await service.patchStep(app, step, { data: {} }, meta).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: 'CONSENT_REQUIRED' });
  });

  it('subir archivos también requiere consentimiento', async () => {
    const err = await service.uploadFile(app, 'profile_photo', { buffer: Buffer.from('x') } as any, meta).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
  });

  it('solicitud enviada no se puede editar (409 APPLICATION_LOCKED)', async () => {
    const err = await service.patchStep({ ...app, status: 'submitted' }, 'language', { data: { language: 'en' } }, meta).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ code: 'APPLICATION_LOCKED' });
  });
});

describe('detalle admin: chequeo de edad sin exponer la fecha de nacimiento', () => {
  const withDob = (dateOfBirth?: string) => {
    const ctx = build('submitted');
    (ctx.service as any).onboarding.getSensitive = async () => (dateOfBirth ? { dateOfBirth } : {});
    return ctx.service;
  };
  const isoYearsAgo = (years: number, extraDays = 0) => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - years);
    d.setDate(d.getDate() - extraDays);
    return d.toISOString().slice(0, 10);
  };

  it('mayor de edad: age e isAdult, sin dateOfBirth en la respuesta', async () => {
    const detail: any = await withDob(isoYearsAgo(30, 2)).detail('5', superAdmin);
    expect(detail.identityChecks).toEqual({ age: 30, isAdult: true });
    expect(JSON.stringify(detail)).not.toContain('dateOfBirth"');
  });

  it('menor de edad: isAdult false', async () => {
    const detail: any = await withDob(isoYearsAgo(17)).detail('5', superAdmin);
    expect(detail.identityChecks).toEqual({ age: 17, isAdult: false });
  });

  it('sin fecha de nacimiento: null', async () => {
    const detail: any = await withDob().detail('5', adminPapel);
    expect(detail.identityChecks).toEqual({ age: null, isAdult: null });
  });
});

describe('cleaner con Android', () => {
  const LINK = 'https://play.google.com/apps/internaltest/123';

  it('al aprobar no gasta código de Apple y queda pendiente de Google Play', async () => {
    const { service, applications, notify, downloadCodes } = build();
    const result: any = await service.approve('5', { platform: 'android' }, superAdmin, meta);
    expect(downloadCodes.assign).not.toHaveBeenCalled();
    expect(result.download).toMatchObject({ androidPending: true, iosUrl: null });
    expect(applications.rows[0]).toMatchObject({ devicePlatform: 'android', androidAccess: 'pending' });
    const text = notify.sendInBackground.mock.calls[0][1];
    expect(text).toContain(result.temporaryPassword);
    expect(text).not.toContain('apple.com');
    expect(text).toContain('Android');
  });

  it('"usuaria agregada" manda el link una sola vez', async () => {
    const { service, applications, notify } = build();
    await service.approve('5', { platform: 'android' }, superAdmin, meta);
    notify.sendInBackground.mockClear();
    await service.androidAdded('5', LINK, superAdmin, meta);
    expect(notify.sendInBackground).toHaveBeenCalledTimes(1);
    expect(notify.sendInBackground.mock.calls[0][1]).toContain(LINK);
    expect(applications.rows[0]).toMatchObject({ androidAccess: 'added', androidDownloadUrl: LINK });
    await expect(service.androidAdded('5', LINK, superAdmin, meta)).rejects.toBeInstanceOf(ConflictException);
    expect(notify.sendInBackground).toHaveBeenCalledTimes(1);
  });

  it('una aprobada como iPhone se puede pasar a Android sin mandar SMS', async () => {
    const { service, applications, notify } = build();
    await expect(service.androidPending('5', superAdmin, meta)).rejects.toBeInstanceOf(ConflictException);
    await service.approve('5', {}, superAdmin, meta);
    notify.sendInBackground.mockClear();
    await service.androidPending('5', superAdmin, meta);
    expect(applications.rows[0].androidAccess).toBe('pending');
    expect(notify.sendInBackground).not.toHaveBeenCalled();
  });

  it('detecta el teléfono por el navegador', () => {
    expect(detectPlatform('Mozilla/5.0 (Linux; Android 10; K)')).toBe('android');
    expect(detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_7)')).toBe('ios');
    expect(detectPlatform('Mozilla/5.0 (Windows NT 10.0)')).toBeNull();
  });
});

describe('mensaje de bienvenida en el SMS de aprobación', () => {
  const smsWith = async (dto: any) => {
    const { service, notify } = build();
    await service.approve('5', dto, superAdmin, meta);
    return notify.sendInBackground.mock.calls[0][1] as string;
  };
  it('sale el automático, el que escriba el admin, o ninguno si lo borra', async () => {
    expect(await smsWith({})).toMatch(/^¡Bienvenida a la familia QPS!/);
    expect(await smsWith({ platform: 'android' })).toMatch(/^¡Bienvenida a la familia QPS!/);
    expect(await smsWith({ welcome: 'Hola Ana' })).toMatch(/^Hola Ana\n\nQPS:/);
    expect(await smsWith({ welcome: '' })).toMatch(/^QPS:/);
  });
});
