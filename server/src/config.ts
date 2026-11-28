import os from 'node:os';
import path from 'node:path';
import type { Settings } from './types.js';

export const DEFAULT_PERSONA = [
  'Speak like a sharp friend who lives on this machine: direct, warm, and a little playful.',
  'Prefer short answers unless Michael asks for depth. Use markdown when it helps.',
  'Never pretend a tool ran. Quote tool results when they matter.',
].join(' ');

export const DEFAULT_PORT = Number(process.env.PORT || 8787);
export const DEFAULT_HOST = process.env.HOST || '0.0.0.0';

export function dataDir(): string {
  return path.resolve(process.env.DIDDLERRR_DATA || path.join(process.cwd(), 'data'));
}

export function defaultSettings(): Settings {
  return {
    ollamaUrl: (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/$/, ''),
    model: process.env.DIDDLERRR_MODEL?.trim() || '',
    temperature: 0.7,
    workspace: process.env.DIDDLERRR_WORKSPACE?.trim() || path.join(os.homedir(), 'Diddlerrr'),
    persona: DEFAULT_PERSONA,
    maxSteps: 8,
    pinEnabled: false,
    pinHash: '',
  };
}

export function publicSettings(settings: Settings) {
  return {
    ollamaUrl: settings.ollamaUrl,
    model: settings.model,
    temperature: settings.temperature,
    workspace: settings.workspace,
    persona: settings.persona,
    maxSteps: settings.maxSteps,
    pinEnabled: settings.pinEnabled,
  };
}
