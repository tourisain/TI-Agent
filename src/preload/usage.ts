import type { UsageApi } from '../shared/usage';
import { invoke } from './lib';

export const usage = {
  local: () => invoke('usage:local'),
  summary: () => invoke('usage:summary'),
  balances: () => invoke('usage:balances'),
} satisfies UsageApi;
