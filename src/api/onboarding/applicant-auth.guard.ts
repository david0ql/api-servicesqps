// Un solo guard de aspirante: el del core (firma con ONBOARDING_JWT_SECRET y
// carga la solicitud). El módulo legal lo importa desde aquí.
export { ApplicantAuthGuard } from './auth/applicant-auth.guard';
