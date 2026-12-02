/** Checks of a wallpaper picture, before it may replace the current one. */

export const MAX_PICTURE = 20 * 1024 * 1024;
export const NOT_A_PICTURE = 'Choose a PNG, JPEG, WebP, AVIF or GIF picture';

const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif'];

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));

/** The type the first bytes of the file show, if it is one of ours. SVG never is: it can hold scripts. */
function sniff(bytes: Uint8Array): string | undefined {
  if (bytes[0] === 0x89 && ascii(bytes, 1, 4) === 'PNG') return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (ascii(bytes, 0, 4) === 'GIF8') return 'image/gif';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(bytes, 4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(bytes, 8, 12))) return 'image/avif';
  return undefined;
}

function head(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('The picture could not be read'));
    reader.readAsArrayBuffer(blob.slice(0, 16));
  });
}

/** Why the picture cannot be the wallpaper; undefined when it can. Its type and its first bytes must agree. */
export async function refusePicture(blob: Blob): Promise<string | undefined> {
  if (!TYPES.includes(blob.type)) return NOT_A_PICTURE;
  if (blob.size > MAX_PICTURE) return 'The picture is larger than 20 MB';
  try {
    if (sniff(await head(blob)) !== blob.type) return NOT_A_PICTURE;
    const bitmap = await createImageBitmap(blob);
    bitmap.close();
  } catch {
    return 'That picture could not be read';
  }
  return undefined;
}

export function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('The picture could not be read'));
    reader.readAsDataURL(blob);
  });
}

/** The picture of a data URL; undefined when it is not a base64 picture. */
export function fromDataUrl(url: string): Blob | undefined {
  const match = /^data:(image\/[a-z+.-]+);base64,([a-z0-9+/=\s]*)$/i.exec(url);
  if (!match) return undefined;
  try {
    const binary = atob(match[2]!.replace(/\s/g, ''));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new Blob([bytes], { type: match[1]!.toLowerCase() });
  } catch {
    return undefined;
  }
}
