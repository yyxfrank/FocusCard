export const imageTypes = { 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/webp': 'WebP' };
export const imageFormats = Object.keys(imageTypes).join(',');
export const imageLimit = 10 * 1024 * 1024;
const maxSide = 8192;
const maxPixels = 16_000_000;

export function isImage(type) {
  return Object.hasOwn(imageTypes, type);
}

function withinDimensions(width, height) {
  return width > 0 && height > 0 && width <= maxSide && height <= maxSide && width * height <= maxPixels;
}

function imageError(message) {
  return Object.assign(new Error(message), { name: 'ImageValidationError' });
}

function jpegDimensions(view) {
  if (view.getUint16(0) !== 0xffd8) return [];
  const frameMarkers = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf];
  let offset = 2;
  while (offset + 4 <= view.byteLength && view.getUint8(offset++) === 0xff) {
    while (offset < view.byteLength && view.getUint8(offset) === 0xff) offset++;
    if (offset + 3 > view.byteLength) break;
    const marker = view.getUint8(offset++);
    if (!marker || marker === 0xd9 || marker === 0xda) break;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > view.byteLength) break;
    if (frameMarkers.includes(marker) && length >= 8) return [view.getUint16(offset + 5), view.getUint16(offset + 3)];
    offset += length;
  }
  return [];
}

function dimensions(view, type) {
  if (view.byteLength < 24) return [];
  if (type === 'image/jpeg') return jpegDimensions(view);
  if (type === 'image/png') {
    if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) return [];
    return [view.getUint32(16), view.getUint32(20)];
  }
  if (view.getUint32(0) !== 0x52494646 || view.getUint32(4, true) + 8 !== view.byteLength ||
    view.getUint32(8) !== 0x57454250 || view.getUint32(16, true) > view.byteLength - 20) return [];
  const chunk = view.getUint32(12);
  if (chunk === 0x56503858 && view.byteLength >= 30 && view.getUint32(16, true) === 10) {
    return [(view.getUint32(23, true) >>> 8) + 1, (view.getUint32(26, true) >>> 8) + 1];
  }
  if (chunk === 0x56503820 && view.byteLength >= 30 && view.getUint32(16, true) >= 10 &&
    view.getUint8(23) === 0x9d && view.getUint16(24) === 0x012a) {
    return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
  }
  if (chunk === 0x5650384c && view.byteLength >= 25 && view.getUint32(16, true) >= 5 && view.getUint8(20) === 0x2f) {
    const bits = view.getUint32(21, true);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  return [];
}

export async function validateImage(blob, type = blob.type) {
  if (!isImage(type) || blob.type !== type) throw imageError('Choose a PNG, JPEG, or WebP image.');
  if (!blob.size || blob.size > imageLimit) throw imageError('Images must be between 1 byte and 10 MiB.');
  const bytes = new DataView(await blob.arrayBuffer());
  const [width, height] = dimensions(bytes, type);
  if (width == null) throw imageError('This file does not match its image format.');
  if (!withinDimensions(width, height)) throw imageError('Images must fit within 8,192 pixels per side and 16 megapixels.');
}

export async function createImageThumbnail(blob, type = blob.type) {
  await validateImage(blob, type);
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error('This image could not be decoded.');
  }
  try {
    if (!withinDimensions(bitmap.width, bitmap.height)) throw new Error('This image is too large.');
    const scale = Math.min(1, 160 / bitmap.width, 120 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(result => {
      if (result) resolve(result);
      else reject(new Error('This image could not be previewed.'));
    }));
  } finally {
    bitmap.close();
  }
}
