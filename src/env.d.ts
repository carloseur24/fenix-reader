/// <reference types="astro/client" />

/**
 * The PWA integration provides this virtual module at build and dev time. Its
 * types live in the transitive @unplugin-pwa/core package, which is not a
 * public export, so declare the sliver this app uses.
 */
declare module 'virtual:pwa-register' {
  export interface RegisterSWOptions {
    immediate?: boolean;
    onNeedRefresh?: () => void;
    onOfflineReady?: () => void;
    onRegisteredSW?: (swScriptUrl: string, registration?: ServiceWorkerRegistration) => void;
    onRegisterError?: (error: Error) => void;
  }

  export function registerSW(options?: RegisterSWOptions): () => Promise<void>;
}
