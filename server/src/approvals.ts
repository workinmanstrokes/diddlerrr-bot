export class ApprovalHub {
  private readonly pending = new Map<string, (approved: boolean) => void>();

  wait(id: string, signal?: AbortSignal, timeoutMs = 180_000): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (approved: boolean) => {
        if (settled) return;
        settled = true;
        this.pending.delete(id);
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(approved);
      };
      const onAbort = () => finish(false);
      const timer = setTimeout(() => finish(false), timeoutMs);
      if (signal?.aborted) {
        finish(false);
        return;
      }
      signal?.addEventListener('abort', onAbort);
      this.pending.set(id, finish);
    });
  }

  decide(id: string, approved: boolean): boolean {
    const finish = this.pending.get(id);
    if (!finish) return false;
    finish(approved);
    return true;
  }
}
