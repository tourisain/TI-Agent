import type { CacheApi } from '../shared/cache';
import { invoke } from './lib';

export const cache = {
  list: () => invoke('cache:list'),
  getSize: () => invoke('cache:get-size'),
  clear: () => invoke('cache:clear'),
  clearItem: (id: string) => invoke('cache:clear-item', id),
} satisfies CacheApi;
