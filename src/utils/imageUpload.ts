export const MAX_IMAGE_DATA_LENGTH = 360_000;
const MAX_RAW_FILE_BYTES = 15 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'svg',
]);

export interface ProcessedQuestionImage {
  dataUrl: string;
  width: number;
  height: number;
  approxKb: number;
}

export function isValidQuestionImageUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.length > 400_000) return false;
  if (/^https:\/\/[^\s]{3,2048}$/.test(trimmed)) return true;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return true;
  }
  return false;
}

export function isImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return IMAGE_EXTENSIONS.has(ext);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the dropped image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read the dropped image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
    img.src = src;
  });
}

export async function processQuestionImageFile(
  file: File
): Promise<ProcessedQuestionImage> {
  if (!isImageFile(file)) {
    throw new Error(
      'Unsupported file format. Drop a PNG, JPG, WebP, GIF, or SVG image.'
    );
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error('Image file exceeds 15 MB. Please use a smaller image.');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawDataUrl);

  const origW = img.naturalWidth || 800;
  const origH = img.naturalHeight || 600;

  // Keep original small raster files untouched if already safe and compact
  const isSafeSmallRaster =
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(rawDataUrl) &&
    rawDataUrl.length <= 180_000 &&
    origW <= 1200 &&
    origH <= 1200;

  if (isSafeSmallRaster) {
    return {
      dataUrl: rawDataUrl,
      width: origW,
      height: origH,
      approxKb: Math.max(1, Math.round((rawDataUrl.length * 3) / 4 / 1024)),
    };
  }

  const attempts: Array<{ maxDim: number; quality: number }> = [
    { maxDim: 1100, quality: 0.86 },
    { maxDim: 960, quality: 0.78 },
    { maxDim: 840, quality: 0.7 },
    { maxDim: 700, quality: 0.62 },
    { maxDim: 560, quality: 0.54 },
  ];

  for (const { maxDim, quality } of attempts) {
    const scale = Math.min(1, maxDim / Math.max(origW, origH));
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas is unavailable for image processing.');
    }

    // Try WebP first (supports transparency & compact diagrams)
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    let candidate = canvas.toDataURL('image/webp', quality);

    // Fallback to JPEG with white background if WebP isn't supported or exceeds budget
    if (!candidate.startsWith('data:image/webp;base64,') || candidate.length > MAX_IMAGE_DATA_LENGTH) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      candidate = canvas.toDataURL('image/jpeg', quality);
    }

    if (
      candidate.length <= MAX_IMAGE_DATA_LENGTH &&
      isValidQuestionImageUrl(candidate)
    ) {
      return {
        dataUrl: candidate,
        width: targetW,
        height: targetH,
        approxKb: Math.max(1, Math.round((candidate.length * 3) / 4 / 1024)),
      };
    }
  }

  throw new Error(
    'This image is too complex to compress under Firestore size limits. Please crop or resize it first.'
  );
}
