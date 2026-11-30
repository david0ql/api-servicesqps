import { deflateSync } from 'zlib';
import Jimp from 'jimp';
import { PDFDocument } from 'pdf-lib';

import { UploadRejectedError, findDangerousPdfContent, processUpload, readImageDimensions, sniffFileType } from '../storage/file-processing';

const makeJpeg = async (w: number, h: number) => (await new Jimp(w, h, 0x3366ccff)).getBufferAsync(Jimp.MIME_JPEG);
const makePng = async (w: number, h: number) => (await new Jimp(w, h, 0x00000000)).getBufferAsync(Jimp.MIME_PNG);

/** Inserta un segmento APP1/Exif falso (con "GPS") justo después de SOI. */
const withExif = (jpeg: Buffer) => {
  const payload = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), Buffer.from('GPSLatitude=25.7617;SECRET-PAYLOAD')]);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(payload.length + 2);
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1]), len, payload, jpeg.subarray(2)]);
};

const rejectReason = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(UploadRejectedError);
    return (error as UploadRejectedError).reason;
  }
};

const rawPdf = (body: string) => Buffer.from(`%PDF-1.4\n${body}\n%%EOF\n`, 'latin1');

describe('procesamiento de archivos subidos', () => {
  it('detecta por magic bytes, no por extensión', async () => {
    expect(await sniffFileType(await makeJpeg(10, 10))).toBe('image/jpeg');
    expect(await sniffFileType(await makePng(10, 10))).toBe('image/png');
    expect(await sniffFileType(Buffer.from('MZ\x90\x00 este es un exe renombrado a .jpg', 'binary'))).toBeNull();
    expect(await sniffFileType(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
  });

  it('rechaza tipos fuera de la lista blanca y WebP', async () => {
    expect(await rejectReason(processUpload(Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'binary')))).toBe('unsupported_type');
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(24)]);
    expect(await rejectReason(processUpload(webp))).toBe('webp_not_supported');
  });

  it('rechaza archivos de más de 10 MB', async () => {
    expect(await rejectReason(processUpload(Buffer.alloc(10 * 1024 * 1024 + 1)))).toBe('too_large');
  });

  it('re-codifica JPEG eliminando EXIF/payload', async () => {
    const input = withExif(await makeJpeg(50, 40));
    expect(input.includes(Buffer.from('SECRET-PAYLOAD'))).toBe(true);
    const out = await processUpload(input);
    expect(out.mime).toBe('image/jpeg');
    expect(out.buffer.includes(Buffer.from('SECRET-PAYLOAD'))).toBe(false);
    expect(out.buffer.includes(Buffer.from('Exif'))).toBe(false);
    expect(readImageDimensions(out.buffer, 'image/jpeg')).toEqual({ width: 50, height: 40 });
  });

  it('PNG pasa a JPEG y se limita a 2000 px', async () => {
    const out = await processUpload(await makePng(2400, 1200));
    expect(out.mime).toBe('image/jpeg');
    expect(readImageDimensions(out.buffer, 'image/jpeg')).toEqual({ width: 2000, height: 1000 });
  }, 30000);

  it('acepta un PDF limpio', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]).drawText('Hola');
    const pdf = Buffer.from(await doc.save());
    const out = await processUpload(pdf);
    expect(out.mime).toBe('application/pdf');
  });

  it('rechaza PDFs con contenido activo', async () => {
    expect(findDangerousPdfContent(rawPdf('1 0 obj << /Type /Catalog /OpenAction 2 0 R >> endobj'))).toBe(true);
    expect(findDangerousPdfContent(rawPdf('2 0 obj << /S /JavaScript /JS (app.alert(1)) >> endobj'))).toBe(true);
    expect(findDangerousPdfContent(rawPdf('2 0 obj << /S /Launch /F (cmd.exe) >> endobj'))).toBe(true);
    expect(findDangerousPdfContent(rawPdf('3 0 obj << /Type /EmbeddedFile >> endobj'))).toBe(true);
    // Nombre ofuscado con escapes #xx
    expect(findDangerousPdfContent(rawPdf('2 0 obj << /S /J#61vaScript >> endobj'))).toBe(true);
    // Escondido dentro de un stream comprimido (ObjStm)
    const hidden = deflateSync(Buffer.from('<< /S /JavaScript /JS (x) >>'));
    const pdf = Buffer.concat([
      Buffer.from('%PDF-1.5\n4 0 obj << /Type /ObjStm /Filter /FlateDecode >>\nstream\n', 'latin1'),
      hidden,
      Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
    ]);
    expect(findDangerousPdfContent(pdf)).toBe(true);
    expect(await rejectReason(processUpload(rawPdf('1 0 obj << /OpenAction << /S /JavaScript /JS (x) >> >> endobj')))).toBe('pdf_active_content');
    // /JSON no es /JS
    expect(findDangerousPdfContent(rawPdf('1 0 obj << /JSONData 1 >> endobj'))).toBe(false);
  });

  it('respeta allowPdf=false (p. ej. foto de perfil)', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    expect(await rejectReason(processUpload(Buffer.from(await doc.save()), { allowPdf: false }))).toBe('unsupported_type');
  });
});
