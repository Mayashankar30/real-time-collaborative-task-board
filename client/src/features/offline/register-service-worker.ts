export function registerOfflineAppShell(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return

  window.addEventListener(
    'load',
    () => {
      void navigator.serviceWorker.register('/service-worker.js').catch((error: unknown) => {
        console.error('Unable to register the SyncBoard offline application shell.', error)
      })
    },
    { once: true },
  )
}
