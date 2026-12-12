import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Link personal para leer y responder una noticia sin iniciar sesión (va en el
 * SMS). Formato: <noticia>-<usuario>-<firma>; la firma impide cambiar los ids.
 */
const sign = (newsId: string, userId: string): string =>
  createHmac('sha256', String(process.env.JWT_SECRET ?? ''))
    .update(`qps-news-reply:${newsId}:${userId}`)
    .digest('hex')
    .slice(0, 24);

export const newsReplyToken = (newsId: string, userId: string) => `${newsId}-${userId}-${sign(String(newsId), String(userId))}`;

export const parseNewsReplyToken = (token: unknown): { newsId: string; userId: string } | null => {
  const m = /^(\d{1,18})-(\d{1,18})-([a-f0-9]{24})$/.exec(String(token ?? ''));
  if (!m || !process.env.JWT_SECRET) return null;
  return timingSafeEqual(Buffer.from(m[3]), Buffer.from(sign(m[1], m[2]))) ? { newsId: m[1], userId: m[2] } : null;
};

const webBase = () => (process.env.ONBOARDING_PUBLIC_WEB_URL ?? '').trim().replace(/\/+$/, '');

/** null si no está configurada la URL pública de la web. */
export const newsReplyUrl = (newsId: string, userId: string): string | null =>
  webBase() && process.env.JWT_SECRET ? `${webBase()}/#/n/${newsReplyToken(newsId, userId)}` : null;

export const newsRepliesAdminUrl = (newsId: string): string | null => (webBase() ? `${webBase()}/#/news?replies=${newsId}` : null);
