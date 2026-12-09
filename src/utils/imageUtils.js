/**
 * Image processing utilities for product photos.
 *
 * Goals (from docs/2026-12-09_product_photo_ui_plan.md):
 * - Detail photo: 350×500px, max 100KB, JPEG/WebP
 * - List thumbnail: 50×50px square from detail, target ≤2KB, encoded as data URL
 */

const DETAIL_WIDTH = 350;
const DETAIL_HEIGHT = 500;
const MAX_FILE_SIZE = 100 * 1024; // 100KB
const THUMB_SIZE = 50;

/**
 * Create a target-sized canvas from an Image element.
 * Preserves aspect-ratio with letterboxing (white background).
 */
function renderLetterbox(img, targetW, targetH, bgColor = '#FFFFFF') {
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');

  // Fill background
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, targetW, targetH);

  // Calculate letterbox dimensions
  const imgRatio = img.naturalWidth / img.naturalHeight;
  const boxRatio = targetW / targetH;

  let drawW, drawH;
  if (imgRatio > boxRatio) {
    drawW = targetW;
    drawH = targetW / imgRatio;
  } else {
    drawH = targetH;
    drawW = targetH * imgRatio;
  }

  const x = (targetW - drawW) / 2;
  const y = (targetH - drawH) / 2;
  ctx.drawImage(img, x, y, drawW, drawH);

  return canvas;
}

/**
 * Load an image from a File/Blob.
 */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('PHOTO_LOAD_FAILED'));
    };
    img.src = url;
  });
}

/**
 * Encode canvas to blob with quality control and size target.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {string}         mimeType  - 'image/jpeg' or 'image/webp'
 * @param {number}         quality   - starting quality (0-1)
 * @param {number}         maxBytes  - target maximum file size in bytes
 * @returns {Promise<Blob>}
 */
async function encodeWithSizeLimit(canvas, mimeType, quality, maxBytes) {
  for (const q of [quality, 0.7, 0.55, 0.4, 0.25, 0.1, 0.05]) {
    if (q > quality) continue;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, mimeType, q));
    if (!blob || blob.type !== mimeType) throw new Error('PHOTO_ENCODE_FAILED');
    if (blob.size <= maxBytes) return blob;
  }
  throw new Error('PHOTO_TOO_LARGE');
}

/**
 * Resize and compress a photo file for detail display (350×500px, ≤100KB).
 *
 * @param {File} file - Original image file from input
 * @returns {Promise<{blob: Blob, dataUrl: string}>}
 */
export async function processDetailPhoto(file) {
  const img = await loadImage(file);

  // Use webp for better compression at small sizes
  const mimeType = 'image/webp';

  // First render at target size
  const canvas = renderLetterbox(img, DETAIL_WIDTH, DETAIL_HEIGHT, '#FFFFFF');

  // Encode with size limit
  const blob = await encodeWithSizeLimit(canvas, mimeType, 0.85, MAX_FILE_SIZE);

  // Generate data URL for preview
  const dataUrl = await blobToDataUrl(blob);

  return { blob, dataUrl, width: DETAIL_WIDTH, height: DETAIL_HEIGHT };
}

/**
 * Generate a 50×50px square thumbnail from the detail canvas.
 * Target ≤2KB.
 *
 * @param {string} detailDataUrl - data URL from processDetailPhoto
 * @returns {Promise<{blob: Blob, dataUrl: string}>}
 */
export async function generateThumbnail(detailDataUrl) {
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('PHOTO_THUMB_LOAD_FAILED'));
    i.src = detailDataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = THUMB_SIZE;
  canvas.height = THUMB_SIZE;
  const ctx = canvas.getContext('2d');

  // Center-crop to square
  const srcSize = Math.min(img.naturalWidth, img.naturalHeight);
  const sx = (img.naturalWidth - srcSize) / 2;
  const sy = (img.naturalHeight - srcSize) / 2;
  ctx.drawImage(img, sx, sy, srcSize, srcSize, 0, 0, THUMB_SIZE, THUMB_SIZE);

  const blob = await encodeWithSizeLimit(canvas, 'image/webp', 0.45, 2048);
  const dataUrl = await blobToDataUrl(blob);
  return { blob, dataUrl };
}

/**
 * Convert Blob to data URL string.
 */
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('PHOTO_READ_FAILED'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Validate a file before processing.
 * Throws with error code if invalid.
 */
export function validatePhotoFile(file) {
  if (!file) throw new Error('PHOTO_NO_FILE');
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('PHOTO_NOT_IMAGE');
  if (file.size > 10 * 1024 * 1024) throw new Error('PHOTO_TOO_LARGE'); // 10MB raw max
}
