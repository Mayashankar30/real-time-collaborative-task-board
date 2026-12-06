export type OfflineMutation = { method: string; path: string; body: Record<string, unknown> };
export type SyncResponse = { ok: boolean; status: number; conflict?: string | null };

export async function flushOfflineQueue(
  queue: OfflineMutation[],
  send: (mutation: OfflineMutation) => Promise<SyncResponse>,
) {
  const pending: OfflineMutation[] = [];
  let conflicts = 0;
  let synced = 0;
  const warnings: string[] = [];
  for (let index = 0; index < queue.length; index += 1) {
    try {
      const response = await send(queue[index]);
      if (response.ok) {
        synced += 1;
        if (response.conflict) warnings.push(response.conflict);
      } else if (response.status < 500) {
        conflicts += 1;
      } else {
        pending.push(...queue.slice(index));
        break;
      }
    } catch {
      pending.push(...queue.slice(index));
      break;
    }
  }
  return { pending, conflicts, synced, warnings };
}