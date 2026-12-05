// Client-side image downsizing so uploads stay under the server's 1 MB limit. Images are drawn
// to a canvas at most 1600 px on the long edge and re-encoded as JPEG (quality 0.8, then lower
// quality and smaller sizes until the result fits). PDFs pass through unchanged.

export const MAX_UPLOAD_BYTES = 1_000_000;
const MAX_EDGE = 1600;

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That image could not be read. Try a JPEG or PNG.'));
    };
    img.src = url;
  });
}

function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not compress the image'))), 'image/jpeg', quality);
  });
}

function draw(img: HTMLImageElement, maxEdge: number): HTMLCanvasElement {
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image compression is not supported in this browser');
  // JPEG has no alpha: paint white first so transparent PNGs do not turn black.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

/** Returns an upload-ready Blob (≤ 1 MB) and a file name. */
export async function prepareUpload(file: File): Promise<{ blob: Blob; name: string }> {
  if (file.type === 'application/pdf') {
    if (file.size > MAX_UPLOAD_BYTES) throw new Error('PDFs must be under 1 MB. Try a photo of the receipt instead.');
    return { blob: file, name: file.name };
  }
  if (!file.type.startsWith('image/')) throw new Error('Choose an image (JPEG, PNG, WebP) or a PDF.');
  const img = await loadImage(file);
  let edge = MAX_EDGE;
  let quality = 0.8;
  for (let attempt = 0; attempt < 8; attempt++) {
    const blob = await encode(draw(img, edge), quality);
    if (blob.size < MAX_UPLOAD_BYTES) {
      const base = file.name.replace(/\.[^.]+$/, '') || 'photo';
      return { blob, name: `${base}.jpg` };
    }
    if (quality > 0.55) quality -= 0.1;
    else edge = Math.round(edge * 0.8);
  }
  throw new Error('This image is too large even after compressing. Try a smaller photo.');
}
