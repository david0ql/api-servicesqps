jest.mock('../../push-notification/push-notification.service', () => ({ PushNotificationsService: class { } }));
jest.mock('../office-chat/office-chat.service', () => ({ OfficeChatService: class { } }));
jest.mock('../../dto/page-meta.dto', () => ({ PageMetaDto: class { } }));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { NewsRepliesService } from './news-replies.service';
import { newsReplyToken, newsReplyUrl, parseNewsReplyToken } from './news-reply-link.util';
import { newsSmsText } from './news.service';

process.env.JWT_SECRET = 'test-secret';
process.env.ONBOARDING_PUBLIC_WEB_URL = 'https://web.test/';

const build = () => {
  const news = [{ id: '9', title: 'Wi-Fi', body: 'Clave', isPublished: true, audienceRoles: ['6'], audienceUsers: null, imageUrl: null, publishedAt: new Date() }];
  const users = [
    { id: '1', name: 'Felix', roleId: '1', isActive: true, phoneNumber: '+1', token: '' },
    { id: '30', name: 'Mike', roleId: '6', isActive: true, phoneNumber: '+2', token: '' },
    { id: '31', name: 'Otro', roleId: '6', isActive: false },
    { id: '40', name: 'Ana', roleId: '4', isActive: true },
  ];
  const rows: any[] = [];
  const ids = (cond: any) => cond?.value ?? [cond];
  const service = new NewsRepliesService(
    { findOne: async ({ where }: any) => news.find((n) => n.id === where.id) ?? null } as any,
    {
      create: (d: any) => d,
      save: async (d: any) => { rows.push({ id: String(rows.length + 1), createdAt: new Date(), ...d }); },
      find: async ({ where }: any) => rows.filter((r) => r.newsId === where.newsId && (!where.userId || r.userId === where.userId)),
      count: async ({ where }: any) => rows.filter((r) => r.newsId === where.newsId && r.userId === where.userId).length,
      update: async ({ id }: any, patch: any) => rows.filter((r) => ids(id).includes(r.id)).forEach((r) => Object.assign(r, patch)),
    } as any,
    {
      findOne: async ({ where }: any) => users.find((u) => u.id === where.id) ?? null,
      find: async ({ where }: any) => users.filter((u) => (where.roleId ? u.roleId === where.roleId && u.isActive : ids(where.id).includes(u.id))),
    } as any,
    { sendNotification: jest.fn(async () => ({ done: true })) } as any,
    { syncNewsReplies: jest.fn(async () => undefined), readFromNews: jest.fn(async () => undefined) } as any,
  );
  return { service, rows, push: (service as any).push.sendNotification as jest.Mock };
};

describe('link personal para responder noticias', () => {
  it('firma el par noticia-usuario y rechaza cualquier cambio', () => {
    const token = newsReplyToken('9', '30');
    expect(parseNewsReplyToken(token)).toEqual({ newsId: '9', userId: '30' });
    expect(parseNewsReplyToken(token.replace('-30-', '-1-'))).toBeNull();
    expect(parseNewsReplyToken('9-30-zzz')).toBeNull();
    expect(newsReplyUrl('9', '30')).toBe(`https://web.test/#/n/${token}`);
  });

  it('el SMS lleva el link, en el idioma del rol', () => {
    const n = { title: 'A', body: 'b' };
    expect(newsSmsText(n, { replyUrl: 'U', roleId: '6' })).toContain('Read and reply here: U');
    expect(newsSmsText(n, { replyUrl: 'U', roleId: '4' })).toContain('Lee y responde aquí: U');
  });
});

describe('NewsRepliesService', () => {
  it('el usuario responde, la oficina recibe aviso y contesta', async () => {
    const { service, push } = build();
    const messages = await service.replyFromLink(newsReplyToken('9', '30'), '  Gracias  ');
    expect(messages).toEqual([expect.objectContaining({ message: 'Gracias', fromOffice: false })]);
    await new Promise(setImmediate);
    expect(push.mock.calls[0][0].body).toContain('Mike respondió a "Wi-Fi": Gracias');

    const [thread] = await service.threads('9');
    expect(thread).toMatchObject({ userId: '30', userName: 'Mike', unread: 1 });
    expect((await service.threads('9'))[0].unread).toBe(0);

    await service.replyFromOffice('9', '30', 'Listo', { id: '1' });
    await new Promise(setImmediate);
    expect(push.mock.calls[1][0].body).toContain('the office replied');
    expect((await service.view(newsReplyToken('9', '30'))).messages[1]).toMatchObject({ message: 'Listo', fromOffice: true });
  });

  it('no abre para usuarios inactivos, fuera de la audiencia o con link inválido', async () => {
    const { service } = build();
    for (const token of [newsReplyToken('9', '31'), newsReplyToken('9', '40'), newsReplyToken('8', '30'), 'x']) {
      await expect(service.view(token)).rejects.toBeInstanceOf(NotFoundException);
    }
    await expect(service.replyFromLink(newsReplyToken('9', '30'), '   ')).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.replyFromOffice('9', '30', 'hola', { id: '1' })).rejects.toBeInstanceOf(NotFoundException);
  });
});
