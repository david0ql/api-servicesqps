jest.mock('src/config/env', () => ({ __esModule: true, default: { JWT_SECRET: 's', ONBOARDING_ENABLED: true, ONBOARDING_MAX_FILES: 20, TEXTBEE_API_KEY: 'k', TEXTBEE_DEVICE_ID: 'd', EXPO_ACCESS_TOKEN: 'x' } }));
import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { OnboardingModule } from '../onboarding.module';
import { TrainingService } from '../training/training.service';
import { OnboardingAdminService } from '../onboarding-admin.service';

const fakeDs = { getRepository: () => ({}), entityMetadatas: [], options: {} };
@Global()
@Module({ providers: [{ provide: getDataSourceToken(), useValue: fakeDs }, { provide: DataSource, useValue: fakeDs }], exports: [getDataSourceToken(), DataSource] })
class FakeDb { }

it('DI resuelve OnboardingModule', async () => {
  const ref = await Test.createTestingModule({ imports: [FakeDb, OnboardingModule] }).compile();
  expect(ref.get(TrainingService)).toBeTruthy();
  expect(ref.get(OnboardingAdminService)).toBeTruthy();
});
