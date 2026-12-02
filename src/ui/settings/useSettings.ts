import { useCallback } from 'react';
import type { Settings } from '../../core/types';
import { useDrop } from '../useHost';

/** Changes settings; the page shows the change at once, before the engine has it. */
export function useSetSettings(): (patch: Partial<Settings>) => void {
  const drop = useDrop();
  return useCallback((patch: Partial<Settings>) => drop([{ type: 'updateSettings', patch }]), [drop]);
}
