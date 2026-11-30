jest.mock('src/config/env', () => ({ __esModule: true, default: { JWT_SECRET: 'test-secret', ONBOARDING_JWT_SECRET: '' } }));

import { Controller, Get, INestApplication, UseGuards } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { AuthGuard, PassportModule } from '@nestjs/passport';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';
import request from 'supertest';

import { JwtStrategy } from '../../auth/strategies/jwt.strategy';
import { UsersEntity } from '../../../entities/users.entity';
import { CleanerApplicationsEntity } from '../../../entities/cleaner_applications.entity';
import { ApplicantAuthGuard } from '../auth/applicant-auth.guard';
import { ApplicantTokenService } from '../auth/applicant-token.service';

@Controller()
class FakeController {
  @Get('services')
  @UseGuards(AuthGuard('jwt'))
  services() {
    return { ok: 'user' };
  }

  @Get('onboarding/me')
  @UseGuards(ApplicantAuthGuard)
  me() {
    return { ok: 'applicant' };
  }
}

describe('separación de JWT de aspirante y de usuario', () => {
  let app: INestApplication;
  let userToken: string;
  let applicantToken: string;
  let userSecretApplicantToken: string;
  const users = { '3': { id: '3', isActive: true, password: 'h', mustChangePassword: false } };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({ secret: 'test-secret' })],
      controllers: [FakeController],
      providers: [
        JwtStrategy,
        ApplicantAuthGuard,
        ApplicantTokenService,
        {
          provide: getRepositoryToken(UsersEntity),
          // Igual que TypeORM: where { id: undefined } devolvería "el primero".
          useValue: { findOne: async ({ where: { id } }) => ({ ...(users[id] ?? users['3']) }) },
        },
        {
          provide: getRepositoryToken(CleanerApplicationsEntity),
          useValue: { findOne: async ({ where: { id } }) => (id === '7' ? { id: '7', status: 'draft', phone: '+17865551234' } : null) },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    const jwt = moduleRef.get(JwtService);
    userToken = jwt.sign({ id: '3', email: 'x' });
    applicantToken = moduleRef.get(ApplicantTokenService).sign('7');
    // Peor caso: un token "de aspirante" firmado con el secreto de usuarios.
    userSecretApplicantToken = jwt.sign({ typ: 'applicant' }, { subject: '7', audience: 'applicant' });
  });

  afterAll(async () => app.close());

  const get = (path: string, token: string) => request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`);

  it('token de usuario sirve en rutas de usuario', async () => {
    expect((await get('/services', userToken)).status).toBe(200);
  });

  it('token de aspirante sirve en /onboarding/me', async () => {
    const res = await get('/onboarding/me', applicantToken);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: 'applicant' });
  });

  it('token de aspirante NO sirve en rutas de usuario', async () => {
    expect((await get('/services', applicantToken)).status).toBe(401);
  });

  it('aunque se firme con el secreto de usuarios, aud=applicant se rechaza en JwtStrategy', async () => {
    expect((await get('/services', userSecretApplicantToken)).status).toBe(401);
  });

  it('token de usuario NO sirve en rutas de aspirante', async () => {
    expect((await get('/onboarding/me', userToken)).status).toBe(401);
    expect((await get('/onboarding/me', userSecretApplicantToken)).status).toBe(401);
  });

  it('sin token o solicitud inexistente: 401', async () => {
    expect((await request(app.getHttpServer()).get('/onboarding/me')).status).toBe(401);
    expect((await get('/onboarding/me', app.get(ApplicantTokenService).sign('999'))).status).toBe(401);
  });
});
