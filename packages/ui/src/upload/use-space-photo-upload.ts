import { useCallback, useEffect, useRef, useState } from 'react';

import {
  createUploadController,
  type UploadController,
  type UploadDeps,
  type UploadState,
} from './controller';
import type { PhotoFileLike } from './validate';

/**
 * Hook de la subida de una foto del espacio. Mismo comportamiento en web (File + canvas + XHR)
 * y en móvil (asset de ImagePicker + expo-image-manipulator + XHR de React Native): cambia
 * solo `deps`.
 */
export function useSpacePhotoUpload<I extends PhotoFileLike>(deps: UploadDeps<I>) {
  const depsRef = useRef(deps);
  useEffect(() => {
    depsRef.current = deps;
  });
  const [state, setState] = useState<UploadState>({ status: 'idle' });
  const controller = useRef<UploadController<I> | null>(null);
  controller.current ??= createUploadController<I>(() => depsRef.current, setState);

  const select = useCallback((input: I) => controller.current?.select(input), []);
  const retry = useCallback(() => controller.current?.retry(), []);
  const reset = useCallback(() => {
    controller.current?.reset();
  }, []);
  return { state, select, retry, reset };
}
