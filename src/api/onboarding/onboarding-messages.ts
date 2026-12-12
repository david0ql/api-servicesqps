/** Textos de SMS del onboarding (ES/EN). Funciones puras: no loguear su salida. */
export type Lang = 'en' | 'es';

export const lang = (value: unknown): Lang => (value === 'es' ? 'es' : 'en');

const STEP_NAMES: Record<string, { es: string; en: string }> = {
  language: { es: 'idioma', en: 'language' },
  account: { es: 'cuenta', en: 'account' },
  consent: { es: 'consentimiento', en: 'consent' },
  photo: { es: 'foto', en: 'photo' },
  identity: { es: 'identificación', en: 'ID' },
  ssn: { es: 'seguro social', en: 'SSN' },
  work_permit: { es: 'permiso de trabajo', en: 'work permit' },
  banking: { es: 'banco', en: 'banking' },
  w9: { es: 'W-9', en: 'W-9' },
  review: { es: 'revisión', en: 'review' },
};

const withLink = (text: string, link?: string | null) => (link ? `${text} ${link}` : text);

/** Última línea con formato estándar (dominio + código): iPhone y Android
 *  ofrecen el código en el teclado y Chrome lo llena solo (Web OTP API). */
const otpDomain = () => {
  try {
    return new URL(process.env.ONBOARDING_PUBLIC_WEB_URL || 'https://web.servicesqps.com').host;
  } catch {
    return 'web.servicesqps.com';
  }
};

export const msgOtp = (l: Lang, code: string) =>
  (l === 'es'
    ? `QPS: tu código es ${code}. Vence en 10 minutos. No lo compartas con nadie.`
    : `QPS: your code is ${code}. It expires in 10 minutes. Do not share it.`) + `\n\n@${otpDomain()} #${code}`;

export const msgSubmitted = (l: Lang, link?: string | null) =>
  withLink(
    l === 'es'
      ? 'QPS: recibimos tu solicitud. La revisaremos, normalmente en 24 horas. Consulta el estado aquí:'
      : "QPS: we received your application. We'll review it, usually within 24 hours. Check the status here:",
    link,
  );

export const msgInReview = (l: Lang) =>
  l === 'es' ? 'QPS: tu solicitud está en revisión.' : 'QPS: your application is now under review.';

export const msgNeedsChanges = (l: Lang, steps: string[], link?: string | null) => {
  const names = steps.map((s) => STEP_NAMES[s]?.[l] ?? s).join(', ');
  return withLink(
    l === 'es'
      ? `QPS: tu solicitud necesita correcciones (${names}). Entra para corregirlas:`
      : `QPS: your application needs some changes (${names}). Open it to fix them:`,
    link,
  );
};

export const msgRejected = (l: Lang, reason?: string | null) => {
  const base = l === 'es' ? 'QPS: lo sentimos, tu solicitud no fue aprobada.' : "QPS: we're sorry, your application was not approved.";
  return reason ? `${base} ${l === 'es' ? 'Motivo' : 'Reason'}: ${reason}` : base;
};

/** Bienvenida automática al aprobar (el admin la puede cambiar). La web muestra el mismo texto. */
export const defaultWelcome = (l: Lang) =>
  l === 'es'
    ? '¡Bienvenida a la familia QPS! Nos alegra contar contigo y te deseamos mucho éxito en esta nueva etapa. 💙'
    : "Welcome to the QPS family! We're happy to have you with us and wish you every success in this new stage. 💙";

export const withWelcome = (l: Lang, message: string, welcome?: string | null) => {
  const text = (welcome ?? defaultWelcome(l)).trim();
  return text ? `${text}\n\n${message}` : message;
};

export const msgApproved = (
  l: Lang,
  username: string,
  tempPassword: string,
  iosUrl?: string | null,
  androidUrl?: string | null,
) => {
  const text =
    l === 'es'
      ? `QPS: ¡tu solicitud fue aprobada! Usuario: ${username} Clave temporal: ${tempPassword} (te pediremos cambiarla al entrar).`
      : `QPS: your application was approved! Username: ${username} Temporary password: ${tempPassword} (you'll be asked to change it at login).`;
  const lines: string[] = [];
  if (iosUrl && androidUrl) {
    lines.push(`${l === 'es' ? 'Descarga la app en iPhone' : 'Download the app on iPhone'}: ${iosUrl}`);
    lines.push(`Android: ${androidUrl}`);
  } else if (iosUrl) {
    // Hoy solo hay link de iPhone (código de Apple de un solo uso).
    lines.push(`${l === 'es' ? 'Descarga la app (iPhone)' : 'Download the app (iPhone)'}: ${iosUrl}`);
  } else if (androidUrl) {
    lines.push(`${l === 'es' ? 'Descarga la app (Android)' : 'Download the app (Android)'}: ${androidUrl}`);
  }
  // iOS no deja tocar links de remitentes desconocidos y al copiarlos a mano se
  // cortan: mandamos también el código para canjearlo directo en el App Store.
  const code = iosUrl ? redeemCodeOf(iosUrl) : null;
  if (code) {
    lines.push(
      l === 'es'
        ? `Si el link no abre: App Store > tu foto (arriba a la derecha) > Canjear tarjeta de regalo o código > escribe el código: ${code}`
        : `If the link doesn't open: App Store > your photo (top right) > Redeem Gift Card or Code > enter the code: ${code}`,
    );
  }
  return lines.length ? `${text}\n\n${lines.join('\n\n')}` : text;
};

/** Aprobada con Android: todavía no hay link, lo mandamos cuando esté en Google Play. */
export const msgApprovedAndroid = (l: Lang, username: string, tempPassword: string) =>
  `${msgApproved(l, username, tempPassword)}\n\n${
    l === 'es'
      ? 'Tu teléfono es Android: estamos habilitando tu acceso y te enviaremos por aquí el link para descargar la app.'
      : "You have an Android phone: we are enabling your access and will text you the link to download the app."
  }`;

export const msgAndroidReady = (l: Lang, username: string, url: string) =>
  l === 'es'
    ? `QPS: ya puedes descargar la app en tu Android: ${url}\n\nÁbrelo con tu cuenta de Google, toca Aceptar la invitación y luego Descargar. Entra con tu usuario ${username} y la clave temporal que te enviamos.`
    : `QPS: you can now download the app on your Android: ${url}\n\nOpen it with your Google account, tap Accept invite and then Download. Sign in with your username ${username} and the temporary password we sent you.`;

/** Código de canje de un link de Apple (…/redeem?code=XXXX&ctx=apps). */
export const redeemCodeOf = (url: string): string | null => {
  const m = /[?&]code=([A-Z0-9]+)/i.exec(url);
  return m ? m[1].toUpperCase() : null;
};

export const msgWithdrawn = (l: Lang) =>
  l === 'es' ? 'QPS: tu solicitud fue retirada.' : 'QPS: your application was withdrawn.';

/** A los super admins (siempre en español, como las aprobaciones). */
export const msgAdminNewApplication = (applicationId: string, fullName: string, resubmitted: boolean) =>
  `QPS: ${resubmitted ? 'solicitud corregida' : 'nueva solicitud'} de cleaner #${applicationId} (${fullName}) lista para revisión.`;
