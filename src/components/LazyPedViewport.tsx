import { ComponentProps, Suspense, lazy } from 'react';
import type { PedViewport as PedViewportComponent } from './PedViewport';

// three.js is most of the bundle: load the viewport on first use, not at startup.
const PedViewportImpl = lazy(() => import('./PedViewport').then((m) => ({ default: m.PedViewport })));

export const PedViewport = (props: ComponentProps<typeof PedViewportComponent>) => (
  <Suspense
    fallback={
      <div className="w-full h-full flex items-center justify-center bg-[#151517] text-[11px] text-[#71717a]">
        Loading 3D viewport...
      </div>
    }
  >
    <PedViewportImpl {...props} />
  </Suspense>
);
