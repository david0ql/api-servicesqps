jest.mock('../../push-notification/push-notification.service', () => ({ PushNotificationsService: class { } }));
jest.mock('../service-chat/service-chat.gateway', () => ({ ServiceChatGateway: class { } }));

import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { OfficeChatService } from './office-chat.service';

const FELIX = { id: '1', name: 'Felix', roleId: '1' };
const ANA = { id: '40', name: 'Ana', roleId: '4' };
const LUZ = { id: '41', name: 'Luz', roleId: '4' };

const build = (over: { unreadBefore?: number; read?: boolean } = {}) => {
  const people = [
    { ...FELIX, isActive: true, phoneNumber: '+11', token: '' },
    { ...ANA, isActive: true, phoneNumber: '+12', token: '' },
    { ...LUZ, isActive: true, phoneNumber: '+13', token: '' },
    { id: '42', name: 'Inactiva', roleId: '4', isActive: false },
    { id: '60', name: 'Sup', roleId: '6', isActive: true },
    { id: '61', name: 'Man', roleId: '3', isActive: true },
    { id: '70', name: 'Qa', roleId: '7', isActive: true },
  ];
  const messages = {
    create: (d: any) => d,
    save: jest.fn(async (d: any) => ({ id: '7', ...d })),
    findOneOrFail: async () => ({ id: '7', createdAt: new Date(), readAt: null, ...messages.save.mock.calls[0][0] }),
    findOne: async () => ({ id: '7', readAt: over.read ? new Date() : null }),
    count: async () => over.unreadBefore ?? 0,
  };
  const users = {
    findOne: async ({ where }: any) => people.find((p) => p.id === where.id && where.roleId.value.includes(p.roleId) && p.isActive === where.isActive) ?? null,
    find: async ({ where }: any) => people.filter((p) => (typeof where.roleId === 'string' ? p.roleId === where.roleId : p.roleId === '1')),
  };
  const push = { sendNotification: jest.fn(async (_: any) => ({})) };
  const gateway = { emitToUsers: jest.fn() };
  return { service: new OfficeChatService(messages as any, users as any, push as any, gateway as any), messages, push, gateway };
};

describe('chat libre cleaner - oficina', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('la cleaner solo entra a su propia conversación', async () => {
    const { service } = build();
    expect((await service.resolve('me', ANA)).cleaner.id).toBe('40');
    expect((await service.resolve('40', ANA)).fromOffice).toBe(false);
    await expect(service.resolve('41', ANA)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('la oficina entra a la de cualquier cleaner activa; vendedores a ninguna', async () => {
    const { service } = build();
    expect((await service.resolve('41', FELIX)).fromOffice).toBe(true);
    expect((await service.resolve('41', { ...FELIX, roleId: '9' })).fromOffice).toBe(true);
    expect((await service.resolve('70', FELIX)).cleaner.roleId).toBe('7');
    for (const id of ['42', 'me', 'x']) await expect(service.resolve(id, FELIX)).rejects.toBeInstanceOf(NotFoundException);
    for (const roleId of ['8']) {
      await expect(service.resolve('me', { id: '60', name: 'S', roleId })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.contacts({ id: '60', name: 'S', roleId })).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(service.contacts(ANA)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('la QA habla solo con la oficina y no ve contactos', async () => {
    const { service } = build();
    const qa = { id: '60', name: 'Betsy', roleId: '7' };
    for (const id of ['61', '40', '1']) await expect(service.resolve(id, qa)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.contacts(qa)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('managers y supervisores hablan solo con la oficina', async () => {
    const { service } = build();
    const sup = { id: '60', name: 'Sup', roleId: '6' };
    expect((await service.resolve('me', sup)).cleaner.id).toBe('60');
    expect((await service.resolve('61', FELIX)).fromOffice).toBe(true);
    for (const id of ['61', '40', '1']) await expect(service.resolve(id, sup)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.contacts(sup)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a managers y supervisores el SMS les llega en inglés, y a la oficina con su cargo', async () => {
    const sup = { id: '60', name: 'Sup', roleId: '6', phoneNumber: '+14', token: '' } as any;
    const { service, push } = build();
    await service.notify({ id: '7', message: 'Ok' } as any, sup, FELIX, true);
    await service.notify({ id: '7', message: 'Ok' } as any, sup, sup, false);
    const sms = push.sendNotification.mock.calls.map(([n]) => n.tokensNotification.users[0].smsBody);
    expect(sms[0]).toContain('pending message from the office');
    expect(sms[1]).toContain('Sup (Supervisor) te escribió: Ok');
  });

  it('guarda el mensaje y lo manda en vivo a la cleaner y a la oficina', async () => {
    const { service, gateway } = build();
    const dto = await service.send('40', FELIX, '  Hola  ');
    expect(dto).toMatchObject({ message: 'Hola', fromOffice: true, cleanerId: '40', senderName: 'Felix' });
    expect(gateway.emitToUsers).toHaveBeenCalledWith(['40', '1'], 'officeChat:new', expect.objectContaining({ message: 'Hola' }));
    await expect(service.send('40', FELIX, '   ')).rejects.toBeInstanceOf(BadRequestException);
  });

  const message = (extra = {}) => ({ id: '7', message: 'Trabajan el 25?', attachmentType: null, ...extra }) as any;
  const ana = { ...ANA, phoneNumber: '+12', token: '' } as any;

  it('a la cleaner le llega el SMS de mensaje pendiente, sin el texto', async () => {
    const { service, push } = build();
    await service.notify(message(), ana, FELIX, true);
    const sent = push.sendNotification.mock.calls[0][0];
    expect(sent.skipSms).toBe(false);
    expect(sent.tokensNotification.users).toHaveLength(1);
    expect(sent.tokensNotification.users[0].smsBody).toContain('tienes un mensaje pendiente');
    expect(sent.tokensNotification.users[0].smsBody).not.toContain('25');
    expect(sent.data).toMatchObject({ context: 'office-chat', cleanerId: '40' });
  });

  it('a la oficina le llega quién escribió y qué', async () => {
    const { service, push } = build();
    await service.notify(message(), ana, ANA, false);
    const [admin] = push.sendNotification.mock.calls[0][0].tokensNotification.users;
    expect(admin.smsBody).toContain('Ana te escribió: Trabajan el 25?');
  });

  it('no avisa si ya lo leyó, ni repite el SMS si hay otro sin leer', async () => {
    const read = build({ read: true });
    await read.service.notify(message(), ana, FELIX, true);
    expect(read.push.sendNotification).not.toHaveBeenCalled();
    const burst = build({ unreadBefore: 2 });
    await burst.service.notify(message(), ana, FELIX, true);
    expect(burst.push.sendNotification.mock.calls[0][0].skipSms).toBe(true);
  });
});
