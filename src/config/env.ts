import * as joi from 'joi';

import 'dotenv/config';

interface EnvVars {
    DB_CONNECTION: string
    DB_HOST: string
    DB_PORT: number
    DB_DATABASE: string
    DB_USERNAME: string
    DB_PASSWORD: string
    TEXTBEE_API_KEY: string
    TEXTBEE_DEVICE_ID: string
    JWT_SECRET: string
    PORT: number
    EXPO_ACCESS_TOKEN: string
    ENABLE_NOTIFICATIONS: boolean
    ENABLE_SMS: boolean
    REPORTS_PUBLIC_BASE_URL: string
    TENANT_ID: string
    TEXTBEE_WEBHOOK_SECRET: string
    APPROVAL_SMS_ENABLED: boolean
    APPROVAL_EXPIRATION_HOURS: number
    APPROVAL_REPLAY_BASE_URL: string
    APPROVAL_CODE_PREFIX: string
    APPROVAL_LINK_BASE_URL: string
    APPROVAL_SHARED_GATEWAY: boolean
    ADMIN_PAPEL_EMAIL: string
    ADMIN_PAPEL_PASSWORD: string
    ADMIN_PAPEL_NAME: string
    ADMIN_PAPEL_PHONE: string
    CLEANER_ZONE_ENFORCE_FROM: string
    ONBOARDING_ENABLED: boolean
    ONBOARDING_ENC_KEY: string
    ONBOARDING_JWT_SECRET: string
    ONBOARDING_RETENTION_DAYS: number
    ONBOARDING_DRAFT_RETENTION_DAYS: number
    ONBOARDING_STORAGE_DIR: string
    ONBOARDING_API_PUBLIC_URL: string
    ONBOARDING_PUBLIC_WEB_URL: string
    ONBOARDING_APP_DOWNLOAD_URL: string
    ONBOARDING_SMS_ENABLED: boolean
    ONBOARDING_OTP_DEBUG: boolean
    ONBOARDING_MAX_FILES: number
}

const envSchema = joi
  .object({
    DB_CONNECTION: joi.string().required(),
    DB_HOST: joi.string().required(),
    DB_PORT: joi.number().required(),
    DB_DATABASE: joi.string().required(),
    DB_USERNAME: joi.string().required(),
    DB_PASSWORD: joi.string().required(),
    TEXTBEE_API_KEY: joi.string().required(),
    TEXTBEE_DEVICE_ID: joi.string().required(),
    JWT_SECRET: joi.string().required(),
    PORT: joi.number().default(3000),
    EXPO_ACCESS_TOKEN: joi.string().required(),
    ENABLE_NOTIFICATIONS: joi.boolean().default(false),
    ENABLE_SMS: joi.boolean().default(false),
    REPORTS_PUBLIC_BASE_URL: joi.string().default('http://localhost:3000'),
    TENANT_ID: joi.string().default('main'),
    // Aprobaciones del rol Admin Papel (9). Todas opcionales.
    // Secreto de firma del webhook de TextBee (MESSAGE_RECEIVED). Vacío = webhook deshabilitado.
    TEXTBEE_WEBHOOK_SECRET: joi.string().allow('').default(''),
    // SMS de aprobación. Por defecto sigue a ENABLE_NOTIFICATIONS.
    APPROVAL_SMS_ENABLED: joi.boolean().empty('').default(joi.ref('ENABLE_NOTIFICATIONS')),
    // 0 = las solicitudes pendientes no vencen.
    APPROVAL_EXPIRATION_HOURS: joi.number().min(0).empty('').default(48),
    // Base para re-ejecutar la solicitud aprobada contra el propio API. Vacío = http://127.0.0.1:${PORT}
    APPROVAL_REPLAY_BASE_URL: joi.string().allow('').default(''),
    // Letra fija para los códigos de este tenant (ej. Q = servicesqps, V = ventpros).
    // Vacío = letra aleatoria. Necesaria cuando varios tenants comparten el mismo TextBee.
    // Web donde se abre el enlace de aprobación del SMS (ej. https://web.servicesqps.com). Vacío = sin enlace.
    APPROVAL_LINK_BASE_URL: joi.string().allow('').default(''),
    APPROVAL_CODE_PREFIX: joi.string().allow('').pattern(/^[A-Za-z]?$/).default(''),
    // true = el mismo número de TextBee (y su webhook) lo comparten varios tenants:
    // las respuestas sin código o con código de otro tenant se ignoran sin contestar.
    APPROVAL_SHARED_GATEWAY: joi.boolean().empty('').default(false),
    // Seed idempotente del usuario Admin Papel (solo se crea si vienen email y password).
    ADMIN_PAPEL_EMAIL: joi.string().allow('').default(''),
    ADMIN_PAPEL_PASSWORD: joi.string().allow('').default(''),
    ADMIN_PAPEL_NAME: joi.string().empty('').default('Administrador Papel'),
    ADMIN_PAPEL_PHONE: joi.string().allow('').default(''),
    // Zona de trabajo de las cleaners: hasta el dia anterior (fecha de Nueva York)
    // aparecen todas en los selectores y no se valida; desde este dia solo las elegibles.
    CLEANER_ZONE_ENFORCE_FROM: joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).empty('').default('2026-12-16'),
    // Auto-registro de cleaners (onboarding). Por defecto activo solo en servicesqps.
    ONBOARDING_ENABLED: joi.boolean().empty('').default((parent: Record<string, unknown>) => parent?.TENANT_ID === 'servicesqps'),
    // 32 bytes en base64 (openssl rand -base64 32). Vacío = endpoints de onboarding responden 503.
    ONBOARDING_ENC_KEY: joi.string().allow('').default(''),
    // Secreto del JWT de aspirantes. Vacío = derivado de JWT_SECRET (distinto del de usuarios).
    ONBOARDING_JWT_SECRET: joi.string().allow('').default(''),
    // Retención: rechazadas/retiradas se purgan a los N días; borradores sin actividad a los M días.
    ONBOARDING_RETENTION_DAYS: joi.number().min(1).empty('').default(90),
    ONBOARDING_DRAFT_RETENTION_DAYS: joi.number().min(1).empty('').default(30),
    // Directorio de archivos cifrados (NO servido estáticamente). Vacío = <cwd>/secure-storage
    ONBOARDING_STORAGE_DIR: joi.string().allow('').default(''),
    // Base pública del API para las URLs firmadas de vista previa. Vacío = REPORTS_PUBLIC_BASE_URL
    ONBOARDING_API_PUBLIC_URL: joi.string().allow('').default(''),
    // Web pública (para el link en los SMS al aspirante, ej. https://web.servicesqps.com)
    ONBOARDING_PUBLIC_WEB_URL: joi.string().allow('').default(''),
    // Link de descarga de la app que se manda al aprobar.
    ONBOARDING_APP_DOWNLOAD_URL: joi.string().allow('').default(''),
    // SMS del onboarding (OTP y avisos). Independiente de ENABLE_NOTIFICATIONS: sin SMS no hay OTP.
    ONBOARDING_SMS_ENABLED: joi.boolean().empty('').default(true),
    // Solo desarrollo: con SMS deshabilitado, escribe el OTP en el log.
    ONBOARDING_OTP_DEBUG: joi.boolean().empty('').default(false),
    ONBOARDING_MAX_FILES: joi.number().min(1).empty('').default(20),
  })
  .unknown(true)
  .required();

const { error, value } = envSchema.validate({
  ...process.env,
});

if (error) {
  throw new Error(`Config validation error: ${error.message}`);
}

const envVars: EnvVars = value;

export default envVars;
