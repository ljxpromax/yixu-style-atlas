declare global {
  interface Window { yixuDesktop?: { version: string; offlineModels: boolean; reportSelfTest?: (result: unknown) => void } }
}
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && window.yixuDesktop?.offlineModels === true;
}
