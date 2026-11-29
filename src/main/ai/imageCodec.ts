import { createRequire } from 'node:module';

export interface NativeImage {
  isEmpty(): boolean;
  getSize?(): { width: number; height: number };
  resize?(options: { width?: number; height?: number }): NativeImage;
  toJPEG(quality: number): Buffer;
}

export interface NativeImageModule {
  createFromBuffer(buffer: Buffer): NativeImage;
}

let nativeImageModule: NativeImageModule | null | undefined;

/** Only Electron ships an image codec; under Vitest/Node the original bytes are kept. */
export function loadNativeImage(): NativeImageModule | null {
  if (nativeImageModule !== undefined) return nativeImageModule;
  nativeImageModule = null;
  if (!process.versions.electron) return nativeImageModule;
  try {
    const require = createRequire(process.execPath);
    const loaded = require('electron') as { nativeImage?: NativeImageModule };
    if (typeof loaded.nativeImage?.createFromBuffer === 'function') nativeImageModule = loaded.nativeImage;
  } catch {
    nativeImageModule = null;
  }
  return nativeImageModule;
}

/** S5: Creates a ~480px JPEG thumbnail for fast shelf rendering. */
export function createCoverThumbnail(
  buffer: Buffer,
  maxWidth = 480,
  quality = 82,
  codec: NativeImageModule | null = loadNativeImage(),
): Buffer | null {
  if (!codec) return null;
  try {
    const decoded = codec.createFromBuffer(buffer);
    if (decoded.isEmpty()) return null;
    const size = decoded.getSize?.();
    const target =
      size && size.width > maxWidth && typeof decoded.resize === 'function'
        ? decoded.resize({ width: maxWidth })
        : decoded;
    const jpeg = target.toJPEG(quality);
    return jpeg.length > 0 ? jpeg : null;
  } catch {
    return null;
  }
}

/** S5: Downscales high-res artwork to print resolution (~1400px max side) before embedding in PDF. */
export function downscaleImageForPdf(
  buffer: Buffer,
  maxDim = 1400,
  quality = 84,
  codec: NativeImageModule | null = loadNativeImage(),
): Buffer {
  if (!codec) return buffer;
  try {
    const decoded = codec.createFromBuffer(buffer);
    if (decoded.isEmpty()) return buffer;
    const size = decoded.getSize?.();
    if (!size || (size.width <= maxDim && size.height <= maxDim) || typeof decoded.resize !== 'function') {
      return buffer;
    }
    const resizeOpts = size.width >= size.height ? { width: maxDim } : { height: maxDim };
    const resized = decoded.resize(resizeOpts);
    const jpeg = resized.toJPEG(quality);
    return jpeg.length > 0 && jpeg.length < buffer.length ? jpeg : buffer;
  } catch {
    return buffer;
  }
}
