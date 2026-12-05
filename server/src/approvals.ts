interface Waiting {
  finish: (approved: boolean) => void;
  title: string;
  detail: string;
}

export interface PendingApproval {
  id: string;
  title: string;
  detail: string;
}

export class ApprovalHub {
  private readonly pending = new Map<string, Waiting>();

  wait(
    id: string,
    signal?: AbortSignal,
    timeoutMs = 180_000,
    meta?: { title: string; detail: string },
  ): Promise<boolean> {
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
      this.pending.set(id, {
        finish,
        title: meta?.title ?? '',
        detail: meta?.detail ?? '',
      });
    });
  }

  list(): PendingApproval[] {
    return [...this.pending.entries()].map(([id, item]) => ({
      id,
      title: item.title,
      detail: item.detail,
    }));
  }

  decide(id: string, approved: boolean): boolean {
    const item = this.pending.get(id);
    if (!item) return false;
    item.finish(approved);
    return true;
  }
}
