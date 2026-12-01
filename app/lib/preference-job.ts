import type { PreferenceJob, PreferenceUpdate } from "./preference-worker";

export function runPreferenceJob(
  job: PreferenceJob,
  signal: AbortSignal,
  onUpdate: (update: Exclude<PreferenceUpdate, { type: "error" }>) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const worker = new Worker(new URL("./preference-worker.ts", import.meta.url), { type: "module" });
    const close = () => {
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    const fail = (error: unknown) => { close(); reject(error); };
    const abort = () => fail(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = event => fail(new Error(event.message || "无法启动训练线程。"));
    worker.onmessageerror = () => fail(new Error("无法读取训练线程的结果。"));
    worker.onmessage = (event: MessageEvent<PreferenceUpdate>) => {
      const update = event.data;
      if (signal.aborted) return;
      if (update.type === "error") { fail(new Error(update.message)); return; }
      onUpdate(update);
      if (update.type === "evaluated") { close(); resolve(); }
    };
    try { worker.postMessage(job); }
    catch (error) { fail(error); }
  });
}
