import { BadRequestException } from '@nestjs/common';

import { makeSignaturePng, toDataUrl } from './legal-test.helpers';
import {
  MAX_SIGNATURE_BYTES,
  sanitizePlainText,
  validateConsents,
  validateFullName,
  validateSignatureInput,
} from './signature-input.util';

const code = async (p: Promise<unknown> | (() => unknown)) => {
  try {
    if (typeof p === 'function') p();
    else await p;
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    return (e as BadRequestException).getResponse()['code'];
  }
  throw new Error('no lanzó');
};

describe('signature-input.util', () => {
  describe('validateSignatureInput (drawn)', () => {
    it('acepta un PNG con trazo y lo re-codifica como PNG', async () => {
      const png = await makeSignaturePng();
      const out = await validateSignatureInput({
        method: 'drawn',
        imageDataUrl: toDataUrl(png),
      });
      expect(out.method).toBe('drawn');
      expect(out.png.subarray(0, 4).toString('hex')).toBe('89504e47');
    });

    it('rechaza un PNG transparente en blanco', async () => {
      const png = await makeSignaturePng({ ink: false });
      expect(
        await code(
          validateSignatureInput({
            method: 'drawn',
            imageDataUrl: toDataUrl(png),
          }),
        ),
      ).toBe('BLANK_SIGNATURE');
    });

    it('rechaza un lienzo blanco opaco sin trazos', async () => {
      const png = await makeSignaturePng({
        ink: false,
        background: 0xffffffff,
      });
      expect(
        await code(
          validateSignatureInput({
            method: 'drawn',
            imageDataUrl: toDataUrl(png),
          }),
        ),
      ).toBe('BLANK_SIGNATURE');
    });

    it('rechaza datos que no son PNG aunque el data URL diga image/png', async () => {
      const jpegish = Buffer.from([
        0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 1,
        1,
      ]);
      expect(
        await code(
          validateSignatureInput({
            method: 'drawn',
            imageDataUrl: toDataUrl(jpegish),
          }),
        ),
      ).toBe('INVALID_SIGNATURE');
      const html = Buffer.from('<svg onload=alert(1)>');
      expect(
        await code(
          validateSignatureInput({
            method: 'drawn',
            imageDataUrl: toDataUrl(html),
          }),
        ),
      ).toBe('INVALID_SIGNATURE');
    });

    it('rechaza otros tipos de data URL y valores vacíos', async () => {
      const png = await makeSignaturePng();
      expect(
        await code(
          validateSignatureInput({
            method: 'drawn',
            imageDataUrl: `data:image/jpeg;base64,${png.toString('base64')}`,
          }),
        ),
      ).toBe('INVALID_SIGNATURE');
      expect(await code(validateSignatureInput({ method: 'drawn' }))).toBe(
        'INVALID_SIGNATURE',
      );
    });

    it('rechaza imágenes de más de ~500KB', async () => {
      const big = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(MAX_SIGNATURE_BYTES + 10),
      ]);
      expect(
        await code(
          validateSignatureInput({
            method: 'drawn',
            imageDataUrl: toDataUrl(big),
          }),
        ),
      ).toBe('SIGNATURE_TOO_LARGE');
    });

    it('rechaza un PNG corrupto (cabecera válida, contenido no)', async () => {
      const bad = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from('basura'),
      ]);
      expect(
        await code(
          validateSignatureInput({
            method: 'drawn',
            imageDataUrl: toDataUrl(bad),
          }),
        ),
      ).toBe('INVALID_SIGNATURE');
    });
  });

  describe('validateSignatureInput (typed)', () => {
    it('acepta nombre escrito y lo sanea', async () => {
      const out = await validateSignatureInput({
        method: 'typed',
        typedName: '  María <b>López</b>  ',
      });
      expect(out).toEqual({ method: 'typed', typedName: 'María López' });
    });

    it('rechaza nombre vacío o método desconocido', async () => {
      expect(
        await code(validateSignatureInput({ method: 'typed', typedName: ' ' })),
      ).toBe('INVALID_SIGNATURE');
      expect(
        await code(validateSignatureInput({ method: 'stamp' as any })),
      ).toBe('INVALID_SIGNATURE');
      expect(await code(validateSignatureInput(null))).toBe(
        'INVALID_SIGNATURE',
      );
    });
  });

  describe('validateConsents', () => {
    it('exige las 3 declaraciones en true', async () => {
      expect(
        validateConsents({ read: true, authorize: true, esign: true }),
      ).toEqual({ read: true, authorize: true, esign: true });
      expect(
        await code(() => validateConsents({ read: true, authorize: true })),
      ).toBe('CONSENTS_REQUIRED');
      expect(
        await code(() =>
          validateConsents({ read: true, authorize: 'true', esign: true }),
        ),
      ).toBe('CONSENTS_REQUIRED');
      expect(await code(() => validateConsents(undefined))).toBe(
        'CONSENTS_REQUIRED',
      );
    });
  });

  describe('validateFullName / sanitizePlainText', () => {
    it('exige nombre con letras y quita HTML/control', async () => {
      expect(validateFullName(' Ana  María\nPérez ')).toBe('Ana María Pérez');
      expect(await code(() => validateFullName('12'))).toBe(
        'INVALID_FULL_NAME',
      );
      expect(sanitizePlainText('<script>x</script>Juan')).toBe('xJuan');
    });
  });
});
