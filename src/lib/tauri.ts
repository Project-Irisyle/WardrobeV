import { invoke } from '@tauri-apps/api/core';

/** True when running inside the Tauri desktop shell (false in a plain browser preview). */
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri) {
    throw new Error(`'${cmd}' needs the desktop app (not available in a browser preview)`);
  }
  return invoke<T>(cmd, args);
}
