import type { UsageApi } from '../shared/usage';
import { invoke } from './lib';

export const usage = {
  local: () => invoke('usage:local'),
} satisfies UsageApi;
