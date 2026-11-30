import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import envVars from '../../config/env';
import { ROLE_SUPER_ADMIN } from '../../constants/roles';
import { UsersEntity } from '../../entities/users.entity';
import { TextBeeService } from '../../textbee/textbee.service';
import { normalizeUsPhone } from './validators/us-validators';

const maskPhone = (phone: string | null | undefined) => {
  const d = String(phone ?? '').replace(/\D/g, '');
  return d ? `***${d.slice(-4)}` : '?';
};

/** Envío de SMS del onboarding. Nunca escribe el texto en el log (lleva OTPs/claves). */
@Injectable()
export class OnboardingNotifyService {
  private readonly logger = new Logger(OnboardingNotifyService.name);

  constructor(
    private readonly textBee: TextBeeService,
    @InjectRepository(UsersEntity)
    private readonly users: Repository<UsersEntity>,
  ) { }

  statusLink(): string | null {
    const base = (envVars.ONBOARDING_PUBLIC_WEB_URL ?? '').trim().replace(/\/+$/, '');
    return base ? `${base}/#/join` : null;
  }

  async sendSms(phone: string, text: string, kind: string): Promise<boolean> {
    if (!phone) return false;
    if (!envVars.ONBOARDING_SMS_ENABLED) {
      this.logger.log(`[SMS onboarding deshabilitado] ${kind} a ${maskPhone(phone)}`);
      return false;
    }
    try {
      return await this.textBee.sendSMS(phone, text);
    } catch (error) {
      this.logger.error(`SMS onboarding (${kind}) a ${maskPhone(phone)} falló: ${error?.message}`);
      return false;
    }
  }

  /** Para no bloquear la respuesta HTTP con la cola de TextBee. */
  sendInBackground(phone: string, text: string, kind: string) {
    void this.sendSms(phone, text, kind);
  }

  async notifySuperAdmins(text: string) {
    try {
      const admins = await this.users.find({
        where: { roleId: ROLE_SUPER_ADMIN, isActive: true },
        select: ['id', 'phoneNumber'],
      });
      for (const admin of admins) {
        const raw = admin.phoneNumber?.trim();
        if (raw) this.sendInBackground(normalizeUsPhone(raw) ?? raw, text, 'admin_new_application');
      }
    } catch (error) {
      this.logger.error(`No se pudo avisar a los admins: ${error?.message}`);
    }
  }
}
