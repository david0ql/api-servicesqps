import { BadRequestException } from '@nestjs/common';

import { TrainingService } from '../training/training.service';
import { createFakeRepo } from './fake-repo.helper-spec';

const setup = (onboardingStatus: string | null = 'training_pending') => {
  const training = createFakeRepo<any>([
    { id: 'app_usage', key: 'app_usage', titleEs: 'Uso', titleEn: 'Usage', videoUrlEs: 'https://v/es1', videoUrlEn: '', required: true, order: 1, durationSec: 60 },
    { id: 'cleaning_tips', key: 'cleaning_tips', titleEs: 'Tips', titleEn: 'Tips', videoUrlEs: '', videoUrlEn: 'https://v/en2', required: true, order: 2, durationSec: null },
  ]);
  const progress = createFakeRepo<any>([]);
  const users = createFakeRepo<any>([{ id: '10', onboardingStatus }]);
  const applications = createFakeRepo<any>([{ id: '5', userId: '10', language: 'es' }]);
  const moduleRef = { get: () => ({ getPendingForUser: async () => [{ id: 'doc1' }] }) };
  const service = new TrainingService(training as any, progress as any, users as any, applications as any, moduleRef as any);
  return { service, users, progress };
};

const watch = async (service: TrainingService, key: string, duration: number) => {
  const realNow = Date.now;
  let t = realNow();
  try {
    for (let pos = 0; pos <= duration; pos += 10) {
      Date.now = () => t;
      jest.setSystemTime(t);
      await service.reportProgress({ id: '10' } as any, key, { positionSec: pos, durationSec: duration });
      t += 10_000;
    }
  } finally {
    Date.now = realNow;
  }
};

describe('TrainingService (gate de la app)', () => {
  beforeAll(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout'] }));
  afterAll(() => jest.useRealTimers());

  it('no permite "Finalizar" sin haber visto el video', async () => {
    const { service } = setup();
    await service.reportProgress({ id: '10' } as any, 'app_usage', { positionSec: 0, durationSec: 60 });
    await service.reportProgress({ id: '10' } as any, 'app_usage', { positionSec: 60, durationSec: 60 });
    await expect(service.complete({ id: '10' } as any, 'app_usage')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('al completar todos los obligatorios pasa a active', async () => {
    const { service, users } = setup();
    await watch(service, 'app_usage', 60);
    expect((await service.complete({ id: '10' } as any, 'app_usage')).onboardingStatus).toBe('training_pending');
    await watch(service, 'cleaning_tips', 120);
    expect((await service.complete({ id: '10' } as any, 'cleaning_tips')).onboardingStatus).toBe('active');
    expect(users.rows[0].onboardingStatus).toBe('active');

    const view = await service.getMeOnboarding({ id: '10' } as any);
    expect(view.trainingComplete).toBe(true);
    expect(view.pendingLegal).toEqual([{ id: 'doc1' }]);
    expect(view.training.map((t) => t.videoUrl)).toEqual(['https://v/es1', 'https://v/en2']);
  });

  it('usuarios antiguos (onboarding_status null) no tienen videos', async () => {
    const { service } = setup(null);
    const view = await service.getMeOnboarding({ id: '10' } as any);
    expect(view).toEqual({ pendingLegal: [{ id: 'doc1' }], training: [], trainingComplete: true, onboardingStatus: null });
  });
});
