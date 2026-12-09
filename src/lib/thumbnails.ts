import { tauriInvoke } from './tauri';

/**
 * Small preview images for texture files (.ytd decoded by the bridge, or plain images).
 * Decoding is slow and the full-size PNG is large, so each file is decoded once, two at a
 * time, scaled down to a small JPEG, and kept in memory by path + size.
 */
const cache = new Map<string, Promise<string>>();
const queue: (() => void)[] = [];
let running = 0;
const MAX_PARALLEL = 2;

function schedule<T>(job: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      running++;
      job()
        .then(resolve, reject)
        .finally(() => {
          running--;
          queue.shift()?.();
        });
    };
    if (running < MAX_PARALLEL) start();
    else queue.push(start);
  });
}

function shrink(dataUrl: string, size: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, size / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('Could not decode the preview image'));
    img.src = dataUrl;
  });
}

export function getThumbnail(path: string, sizeBytes = 0, size = 96): Promise<string> {
  const key = `${path}|${sizeBytes}|${size}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = schedule(() => tauriInvoke<string>('image_data_url', { path })).then((url) => shrink(url, size));
    hit.catch(() => cache.delete(key)); // let a later render retry
    cache.set(key, hit);
  }
  return hit;
}

/** Forget a file's thumbnail (after it changed on disk). */
export function forgetThumbnail(path: string) {
  for (const key of cache.keys()) if (key.startsWith(`${path}|`)) cache.delete(key);
}
