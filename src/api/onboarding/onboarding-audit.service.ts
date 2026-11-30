import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { OnboardingAuditEntity } from '../../entities/onboarding_audit.entity';

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

/**
 * IP del cliente. Detrás de nginx (`$proxy_add_x_forwarded_for`) la ÚLTIMA
 * entrada de X-Forwarded-For es la que puso nuestro proxy (las anteriores las
 * puede inventar el cliente).
 */
export const requestMeta = (req: any): RequestMeta => {
  const xff = String(req?.headers?.['x-forwarded-for'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const ip = (xff.length ? xff[xff.length - 1] : req?.ip ?? req?.socket?.remoteAddress ?? null) as string | null;
  const ua = req?.headers?.['user-agent'];
  return {
    ip: ip ? String(ip).slice(0, 64) : null,
    userAgent: ua ? String(ua).slice(0, 255) : null,
  };
};

export interface AuditEntry {
  applicationId?: string | null;
  actorType: 'admin' | 'applicant' | 'user' | 'system';
  actorUserId?: string | null;
  action: string;
  /** NUNCA valores sensibles: solo ids, nombres de campos, motivos. */
  detail?: Record<string, any> | null;
  meta?: RequestMeta | null;
}

@Injectable()
export class OnboardingAuditService {
  private readonly logger = new Logger(OnboardingAuditService.name);

  constructor(
    @InjectRepository(OnboardingAuditEntity)
    private readonly audit: Repository<OnboardingAuditEntity>,
  ) { }

  async log(entry: AuditEntry): Promise<void> {
    try {
      await this.audit.insert({
        applicationId: entry.applicationId ?? null,
        actorType: entry.actorType,
        actorUserId: entry.actorUserId ?? null,
        action: entry.action,
        detail: entry.detail ?? null,
        ip: entry.meta?.ip ?? null,
        userAgent: entry.meta?.userAgent ?? null,
      });
    } catch (error) {
      this.logger.error(`No se pudo registrar auditoría ${entry.action}: ${error?.message}`);
    }
  }

  list(applicationId?: string, take = 500) {
    return this.audit.find({
      where: applicationId ? { applicationId } : {},
      order: { id: 'DESC' },
      take,
    });
  }
}
