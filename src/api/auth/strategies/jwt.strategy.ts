import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';

import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';

import { JwtPayload } from '../interfaces/jwt-payload.interface';
import { isLegacyMobileClient, passwordChangeRequiredBody, shouldBlockForPasswordChange } from '../password-change.util';

import envVars from 'src/config/env';
import { UsersEntity } from 'src/entities/users.entity';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {

    constructor(
        @InjectRepository(UsersEntity)
        private readonly usersRepository: Repository<UsersEntity>,
    ) {
        super({
            jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
            ignoreExpiration: false,
            secretOrKey: envVars.JWT_SECRET,
            passReqToCallback: true,
        });
    }

    async validate(req: any, payload: JwtPayload): Promise<{ user: UsersEntity }> {
        // Los tokens de aspirantes (onboarding) no sirven para endpoints de usuarios.
        // Sin `id` además findOne({ where: { id: undefined } }) devolvería el primer usuario.
        const aud = (payload as any)?.aud;
        if (aud === 'applicant' || (Array.isArray(aud) && aud.includes('applicant')) || (payload as any)?.typ === 'applicant') {
            throw new UnauthorizedException('User not found');
        }
        const { id } = payload ?? ({} as JwtPayload);
        if (id === undefined || id === null || String(id).trim() === '') {
            throw new UnauthorizedException('User not found');
        }

        // Un JWT de aspirante (aud 'applicant', sin id) no sirve para endpoints de usuario.
        // Sin este corte, findOne({ where: { id: undefined } }) devolvería el primer usuario.
        if (!id || (payload as any)?.aud === 'applicant') {
            throw new UnauthorizedException('User not found');
        }

        const user = await this.usersRepository.findOne({
            where: {
                id,
            }
        })

        if (!user || !user.isActive) {
            throw new UnauthorizedException('User not found');
        }

        // Cambio de clave obligatorio: solo deja pasar las rutas de la allowlist.
        // 403 (no 401) para que el cliente no lo confunda con sesión vencida.
        if (shouldBlockForPasswordChange(user, req?.method, req?.originalUrl ?? req?.url) && !isLegacyMobileClient(req?.headers)) {
            throw new ForbiddenException(passwordChangeRequiredBody());
        }

        delete user.password;

        return {
            user,
        };
    }
}
