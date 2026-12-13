import { contextBridge } from 'electron';
import { version } from '../../package.json';
import type { TiAgentApi } from '../shared/api';
import { cache } from './cache';
import { chat } from './chat';
import { consent } from './consent';
import { backup } from './backup';
import { llm } from './llm';
import { capabilityApi as capability } from './capabilities';
import { layout } from './layout';
import { notifications } from './notifications';
import { packages } from './packages';
import { remotes } from './remotes';
import { search } from './search';
import { screenRegion } from './screen-region-bridge';
import { vault } from './vault-bridge';
import { projectMemory } from './project-memory-bridge';
import { prompt } from './prompt';
import { runtimes } from './runtimes';
import { session } from './session';
import { settings } from './settings';
import { tasks } from './tasks';
import { timetable } from './timetable';
import { todo } from './todo';
import { usage } from './usage';
import { media } from './media';
import { voice } from './voice';
import { terminal } from './terminal';
import { update } from './update';
import { windowApi } from './window';
import { reportApi } from './report';
import { workspace } from './workspace';

contextBridge.exposeInMainWorld('tiAgent', {
  platform: process.platform,
  version,
  updatedOnLaunch: process.argv.includes('--tiAgent-updated'),
  todo,
  media,
  voice,
  terminal,
  remotes,
  search,
  notifications,
  window: windowApi,
  report: reportApi,
  settings,
  consent,
  backup,
  cache,
  usage,
  llm,
  chat,
  tasks,
  timetable,
  workspace,
  session,
  layout,
  capability,
  packages,
  update,
  screenRegion,
  vault,
  projectMemory,
  prompt,
  runtimes,
} satisfies TiAgentApi);
