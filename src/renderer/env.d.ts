import type { TiAgentApi } from '../shared/api';

declare global {
  interface Window {
    tiAgent?: TiAgentApi;
  }
}
