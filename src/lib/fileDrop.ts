import { useEffect, useRef } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { isTauri } from './tauri';

/** A file drag from the OS, at a point in CSS pixels of this page. */
export type FileDrag =
  | { type: 'over' | 'drop'; paths: string[]; x: number; y: number }
  | { type: 'leave' };

/**
 * Listen to files dragged in from Explorer. Tauri handles OS drops natively (the page gets
 * no HTML drag events for them), so this listens to the webview's drag-drop events instead.
 * `over` repeats while the cursor moves; the paths come from the `enter` event.
 */
export function useFileDrag(handler: (drag: FileDrag) => void) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => {
    if (!isTauri) return;
    let paths: string[] = [];
    let unlisten: (() => void) | undefined;
    let disposed = false;
    getCurrentWebview()
      .onDragDropEvent(({ payload }) => {
        if (payload.type === 'leave') {
          paths = [];
          handlerRef.current({ type: 'leave' });
          return;
        }
        if (payload.type === 'enter') paths = payload.paths;
        const scale = window.devicePixelRatio || 1;
        const point = { x: payload.position.x / scale, y: payload.position.y / scale };
        if (payload.type === 'drop') {
          const dropped = payload.paths.length > 0 ? payload.paths : paths;
          paths = [];
          handlerRef.current({ type: 'drop', paths: dropped, ...point });
        } else {
          handlerRef.current({ type: 'over', paths, ...point });
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
