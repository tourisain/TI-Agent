import type { ReportApi } from '../shared/report';
import { invoke } from './lib';

export const reportApi = {
  rendererError: (report) => invoke('app:report-error', report) as Promise<boolean>,
} satisfies ReportApi;
