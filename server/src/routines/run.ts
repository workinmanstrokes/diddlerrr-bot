import type { AppDatabase } from '../db.js';
import type { OllamaClient } from '../types.js';
import type { Scheduler } from './scheduler.js';
import { executeTurn } from '../agent/turn.js';
import { routineLock, routineUnlock } from './scheduler.js';
import { clip } from '../util.js';

export async function runRoutine(
  db: AppDatabase,
  ollama: OllamaClient,
  scheduler: Scheduler,
  id: string,
): Promise<{ started: boolean; reason?: string }> {
  const routine = db.getRoutine(id);
  if (!routine) return { started: false, reason: 'Routine not found.' };
  if (!routineLock(id)) {
    db.updateRoutine(id, { lastRunAt: Date.now(), lastStatus: 'skipped', lastOutput: 'Another routine is still running.' });
    return { started: false, reason: 'Another routine is still running.' };
  }
  try {
    let conversationId = routine.conversationId;
    if (!conversationId || !db.getConversation(conversationId)) {
      conversationId = db.createConversation(`Routine · ${routine.name}`);
      db.updateRoutine(id, { conversationId });
    }
    const content = `[Scheduled routine: ${routine.name}]\n\n${routine.prompt}`;
    db.addMessage(conversationId, 'user', [{ type: 'text', text: content }]);
    const result = await executeTurn({
      db,
      ollama,
      scheduler,
      conversationId,
      content,
      unattended: true,
    });
    const text = result.message?.parts
      .filter((part) => part.type === 'text')
      .map((part) => (part.type === 'text' ? part.text : ''))
      .join('\n')
      .trim();
    db.updateRoutine(id, {
      lastRunAt: Date.now(),
      lastStatus: result.error ? 'error' : 'ok',
      lastOutput: clip(result.error || text || 'Finished with no text.', 1200),
    });
    if (result.error) console.error(`Routine "${routine.name}" failed: ${result.error}`);
    else console.log(`Routine "${routine.name}" finished.`);
    return { started: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Routine failed.';
    db.updateRoutine(id, { lastRunAt: Date.now(), lastStatus: 'error', lastOutput: message });
    console.error(`Routine "${routine.name}" failed: ${message}`);
    return { started: false, reason: message };
  } finally {
    routineUnlock(id);
  }
}
