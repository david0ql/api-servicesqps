import Jimp from 'jimp';

/** PNG de prueba: transparente con un trazo diagonal grueso (o vacío si ink=false). */
export const makeSignaturePng = async (
  opts: {
    ink?: boolean;
    background?: number;
    width?: number;
    height?: number;
  } = {},
): Promise<Buffer> => {
  const {
    ink = true,
    background = 0x00000000,
    width = 300,
    height = 100,
  } = opts;
  const img = new Jimp(width, height, background);
  if (ink) {
    for (let x = 20; x < width - 20; x++) {
      const y = Math.round(height / 2 + Math.sin(x / 15) * (height / 4));
      for (let dy = -2; dy <= 2; dy++) img.setPixelColor(0x1a237eff, x, y + dy);
    }
  }
  return img.getBufferAsync(Jimp.MIME_PNG);
};

export const toDataUrl = (png: Buffer) =>
  `data:image/png;base64,${png.toString('base64')}`;

export const TEST_ENC_KEY = Buffer.alloc(32, 7).toString('base64');
