import type { RuntimeApi, RuntimeStatus } from '../shared/runtimes';
import { invoke } from './lib';

export const runtimes: RuntimeApi = {
  probe: () => invoke('env:runtimes') as Promise<RuntimeStatus[]>,
};
