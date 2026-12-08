type Operation = { kind: string; controller: AbortController };

const shared = globalThis as typeof globalThis & { videoProjectOperations?: Map<string, Operation> };
const operations = shared.videoProjectOperations ??= new Map();

export function beginProjectOperation(id: string, kind: string, requestSignal?: AbortSignal) {
  if (operations.has(id)) return null;
  const controller = new AbortController();
  const operation = { kind, controller };
  const disconnect = () => controller.abort();
  requestSignal?.addEventListener('abort', disconnect, { once: true });
  if (requestSignal?.aborted) disconnect();
  operations.set(id, operation);
  return {
    signal: controller.signal,
    cancel: disconnect,
    finish() {
      requestSignal?.removeEventListener('abort', disconnect);
      if (operations.get(id) === operation) operations.delete(id);
    },
  };
}

export function abortProjectOperation(id: string, kind: string) {
  const operation = operations.get(id);
  if (operation?.kind !== kind) return false;
  operation.controller.abort();
  return true;
}
