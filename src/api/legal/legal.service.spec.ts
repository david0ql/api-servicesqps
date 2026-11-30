import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { FindOperator } from 'typeorm';

import { LegalService } from './legal.service';
import { CONSENT_CODE, W9_CODE } from './legal.constants';
import { sha256Hex } from './legal-html.util';
import { loadSeedDocument } from './legal-seed-data';
import {
  makeSignaturePng,
  TEST_ENC_KEY,
  toDataUrl,
} from './legal-test.helpers';
import { verifyLegalFileSignature } from './legal-storage.util';

jest.setTimeout(30_000);

/** Repositorio en memoria con lo mínimo que usa LegalService. */
const matches = (row: any, where: Record<string, any> = {}) =>
  Object.entries(where).every(([k, v]) => {
    if (v instanceof FindOperator) {
      if (v.type === 'in')
        return (v.value as any[]).map(String).includes(String(row[k]));
      if (v.type === 'isNull') return row[k] === null || row[k] === undefined;
      if (v.type === 'not') return String(row[k]) !== String(v.value);
      throw new Error(`operador no soportado: ${v.type}`);
    }
    return String(row[k]) === String(v);
  });

const fakeRepo = () => {
  const rows: any[] = [];
  let seq = 0;
  const repo: any = {
    rows,
    manager: { transaction: (cb: any) => cb({ getRepository: () => repo }) },
    create: (o: any) => ({ ...o }),
    save: async (o: any) => {
      if (!o.id) {
        o.id = String(++seq);
        o.createdAt ??= new Date();
        rows.push(o);
      } else {
        const i = rows.findIndex((r) => r.id === o.id);
        if (i >= 0) rows[i] = o;
        else rows.push(o);
      }
      return o;
    },
    find: async ({ where, order }: any = {}) => {
      const out = rows.filter((r) => matches(r, where));
      if (order?.signedAt === 'DESC')
        out.sort((a, b) => +b.signedAt - +a.signedAt);
      return out;
    },
    findOne: async ({ where, order }: any) =>
      (await repo.find({ where, order }))[0] ?? null,
    count: async ({ where }: any) =>
      rows.filter((r) => matches(r, where)).length,
    update: async (where: any, patch: any) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, patch));
      return { affected: hit.length };
    },
    delete: async (id: any) => {
      const i = rows.findIndex((r) => r.id === String(id));
      if (i >= 0) rows.splice(i, 1);
    },
  };
  return repo;
};

const seedHtml = loadSeedDocument('QPS-LEGAL-001-EN.html');
const meta = { ip: '198.51.100.4', userAgent: 'jest' };
const consentBody = (over: any = {}) => ({
  consents: { read: true, authorize: true, esign: true },
  signature: { method: 'typed' as const, typedName: 'Jane Doe' },
  fullName: 'Jane Doe',
  ...over,
});

describe('LegalService', () => {
  let docs: any;
  let sigs: any;
  let provider: any;
  let service: LegalService;
  let storageDir: string;

  beforeEach(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'qps-legal-'));
    process.env.SECURE_STORAGE_DIR = storageDir;
    process.env.ONBOARDING_ENC_KEY = TEST_ENC_KEY;
    process.env.JWT_SECRET = 'test-secret';
    docs = fakeRepo();
    sigs = fakeRepo();
    provider = {
      getApplicantIdentity: jest
        .fn()
        .mockResolvedValue({
          fullName: 'Jane Doe',
          email: 'jane@example.com',
          phone: null,
          language: 'en',
        }),
      getW9Data: jest.fn().mockResolvedValue({
        name: 'Jane Doe',
        taxClassification: 'individual',
        address: '1 Main St',
        cityStateZip: 'Orlando, FL 32801',
        tin: '123456789',
        tinType: 'ssn',
      }),
    };
    service = new LegalService(docs, sigs, fakeRepo(), provider);
    await service.seedDocument({
      code: CONSENT_CODE,
      version: '1.0',
      language: 'en',
      title: seedHtml.title,
      html: seedHtml.html,
      effectiveDate: '2026-12-01',
      issuedDate: '2026-11-25',
      requiresReacceptance: false,
    });
  });

  afterEach(() => rmSync(storageDir, { recursive: true, force: true }));

  it('seed: crea v1.0 activa con sha256 del html y es idempotente', async () => {
    expect(docs.rows).toHaveLength(1);
    expect(docs.rows[0]).toMatchObject({
      isActive: true,
      requiresReacceptance: false,
      sha256: sha256Hex(seedHtml.html),
    });
    expect(await service.seedDocument({ ...docs.rows[0] })).toBe('exists');
    const active = await service.getActiveDocumentView(CONSENT_CODE, 'en');
    expect(active).toMatchObject({
      id: '1',
      version: '1.0',
      sha256: sha256Hex(active.html),
    });
  });

  it('firma el consentimiento: guarda hash del html, PDF cifrado en disco y URL firmada', async () => {
    const res = await service.signConsentForApplicant(
      '42',
      '1',
      consentBody(),
      meta,
    );
    const row = sigs.rows[0];
    expect(row).toMatchObject({
      applicationId: '42',
      userId: null,
      code: CONSENT_CODE,
      version: '1.0',
      language: 'en',
      method: 'typed',
      typedName: 'Jane Doe',
      ip: '198.51.100.4',
      consents: { read: true, authorize: true, esign: true },
      documentSha256: sha256Hex(seedHtml.html),
    });
    expect(row.signedAt).toBeInstanceOf(Date);

    const files = readdirSync(join(storageDir, 'legal'));
    expect(files).toHaveLength(1);
    const onDisk = readFileSync(join(storageDir, 'legal', files[0]));
    expect(onDisk.subarray(0, 4).toString()).not.toBe('%PDF');

    const { buffer } = await service.getSignaturePdf(res.signatureId);
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(sha256Hex(buffer)).toBe(row.pdfSha256);

    const url = new URL(res.pdfUrl);
    expect(url.pathname).toBe(`/legal/files/${res.signatureId}`);
    expect(
      verifyLegalFileSignature(
        res.signatureId,
        url.searchParams.get('exp'),
        url.searchParams.get('sig'),
      ),
    ).toBe(true);
    expect(
      verifyLegalFileSignature(
        '999',
        url.searchParams.get('exp'),
        url.searchParams.get('sig'),
      ),
    ).toBe(false);
    expect(await service.hasSigned('42', CONSENT_CODE)).toBe(true);
  });

  it('firma dibujada: guarda la imagen cifrada además del PDF', async () => {
    const png = await makeSignaturePng();
    await service.signConsentForApplicant(
      '42',
      '1',
      consentBody({
        signature: { method: 'drawn', imageDataUrl: toDataUrl(png) },
      }),
      meta,
    );
    expect(sigs.rows[0].signatureImagePath).toMatch(/^legal\/.+\.bin$/);
    expect(readdirSync(join(storageDir, 'legal'))).toHaveLength(2);
  });

  it('rechaza una versión que ya no está activa (stale)', async () => {
    const v11 = await docs.save({
      ...docs.rows[0],
      id: undefined,
      version: '1.1',
      isActive: false,
    });
    await service.activateDocument(v11.id, { requiresReacceptance: true }, {
      id: '1',
      roleId: '1',
    } as any);
    expect(docs.rows.find((d: any) => d.version === '1.0').isActive).toBe(
      false,
    );
    await expect(
      service.signConsentForApplicant('42', '1', consentBody(), meta),
    ).rejects.toMatchObject({
      response: { code: 'STALE_DOCUMENT_VERSION' },
    });
    await expect(
      service.signConsentForApplicant('42', '1', consentBody(), meta),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rechaza firma sin las 3 declaraciones o con firma en blanco, sin guardar nada', async () => {
    await expect(
      service.signConsentForApplicant(
        '42',
        '1',
        consentBody({ consents: { read: true, authorize: true } }),
        meta,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    const blank = await makeSignaturePng({ ink: false });
    await expect(
      service.signConsentForApplicant(
        '42',
        '1',
        consentBody({
          signature: { method: 'drawn', imageDataUrl: toDataUrl(blank) },
        }),
        meta,
      ),
    ).rejects.toMatchObject({ response: { code: 'BLANK_SIGNATURE' } });
    expect(sigs.rows).toHaveLength(0);
  });

  it('503 si no hay ONBOARDING_ENC_KEY', async () => {
    delete process.env.ONBOARDING_ENC_KEY;
    await expect(
      service.signConsentForApplicant('42', '1', consentBody(), meta),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('consentimiento idempotente por solicitud y versión', async () => {
    const a = await service.signConsentForApplicant(
      '42',
      '1',
      consentBody(),
      meta,
    );
    const b = await service.signConsentForApplicant(
      '42',
      '1',
      consentBody(),
      meta,
    );
    expect(b.signatureId).toBe(a.signatureId);
    expect(sigs.rows).toHaveLength(1);
  });

  it('W-9: exige consentimiento firmado y genera registro W9 con PDF', async () => {
    await expect(
      service.signW9ForApplicant(
        '42',
        { method: 'typed', typedName: 'Jane Doe' },
        meta,
      ),
    ).rejects.toMatchObject({
      response: { code: 'CONSENT_REQUIRED' },
    });
    await service.signConsentForApplicant('42', '1', consentBody(), meta);
    const res = await service.signW9ForApplicant(
      '42',
      { method: 'typed', typedName: 'Jane Doe' },
      meta,
    );
    const row = sigs.rows.find((r: any) => r.code === W9_CODE);
    expect(row).toMatchObject({
      applicationId: '42',
      legalDocumentId: null,
      version: 'Rev. March 2024',
      fullName: 'Jane Doe',
    });
    expect(JSON.stringify(row)).not.toContain('123456789');
    const { buffer } = await service.getSignaturePdf(res.w9DocumentId);
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('W-9: 409 si no hay datos del paso w9', async () => {
    provider.getW9Data.mockResolvedValue(null);
    await service.signConsentForApplicant('42', '1', consentBody(), meta);
    await expect(
      service.signW9ForApplicant(
        '42',
        { method: 'typed', typedName: 'Jane Doe' },
        meta,
      ),
    ).rejects.toMatchObject({
      response: { code: 'W9_DATA_MISSING' },
    });
  });

  it('pendientes: solo con requiresReacceptance y versión no firmada; linkApplicationToUser enlaza las firmas', async () => {
    await service.signConsentForApplicant('42', '1', consentBody(), meta);
    expect(await service.linkApplicationToUser('42', '500')).toBe(1);
    expect(await service.linkApplicationToUser('42', '501')).toBe(0);
    expect(sigs.rows[0].userId).toBe('500');

    // v1.0 sin re-aceptación: nada pendiente (usuarios existentes no se bloquean).
    expect(await service.getPendingForUser('500')).toEqual([]);
    expect(await service.getPendingForUser('600')).toEqual([]);

    // El admin exige re-aceptación de v1.0: el 500 ya la firmó, el 600 no.
    await service.activateDocument('1', { requiresReacceptance: true }, {
      id: '1',
      roleId: '1',
    } as any);
    expect(await service.getPendingForUser('500')).toEqual([]);
    const pending = await service.getPendingForUser('600', 'es');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      id: '1',
      code: CONSENT_CODE,
      version: '1.0',
      language: 'en',
    });

    // El usuario 600 firma desde la app y deja de tener pendientes.
    await service.signForUser(
      { id: '600', email: 'x@y.z' } as any,
      '1',
      consentBody(),
      meta,
    );
    expect(await service.getPendingForUser('600')).toEqual([]);
    expect(await service.listForUser('600')).toHaveLength(1);
  });

  it('solo admins crean/activan documentos y el HTML se sanea', async () => {
    await expect(
      service.createDocument(
        {
          code: 'QPS-LEGAL-001',
          version: '1.1',
          language: 'en',
          html: '<p>x</p>',
          effectiveDate: '2027-01-01',
        },
        { id: '9', roleId: '4' } as any,
      ),
    ).rejects.toThrow('Only administrators');
    const created = await service.createDocument(
      {
        code: 'QPS-LEGAL-001',
        version: '1.1',
        language: 'es',
        html: '<h1>Título</h1><script>x</script><p onclick="y">Hola</p>',
        effectiveDate: '2027-01-01',
      },
      { id: '9', roleId: '1' } as any,
    );
    expect(created).toMatchObject({
      html: '<h1>Título</h1><p>Hola</p>',
      title: 'Título',
      isActive: false,
      sha256: sha256Hex('<h1>Título</h1><p>Hola</p>'),
    });
  });
});
