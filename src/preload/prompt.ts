import type { PromptApi } from '../shared/prompt';
import { invoke } from './lib';

export const prompt = {
  optimize: (sessionId, text) => invoke('prompt:optimize', sessionId, text),
} satisfies PromptApi;
