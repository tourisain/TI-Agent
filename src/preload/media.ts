import type { MediaApi } from '../shared/media';
import { invoke, on } from './lib';

export const media = {
  list: () => invoke('media:list'),
  open: (id: string) => invoke('media:open', id),
  previewUrl: (id: string) => invoke('media:preview-url', id),
  onChanged: (listener: () => void) => on('media:changed', listener),
} satisfies MediaApi;
