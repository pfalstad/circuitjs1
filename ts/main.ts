/// <reference types="vite/client" />
// Entry point of circuitjs.html.  startup.ts has what it shares with mobile.html.
import { startApp } from "./startup";
import { UIManager } from "./UIManager";

// Registered only in production builds so dev mode doesn't log a 404 for a
// service-worker.js that dist.sh generates as a deploy-time step (see
// ts/service-worker.template.js). 'service-worker.js' is deliberately a
// plain page-relative path (not ModuleBase-relative): register() resolves
// it against circuitjs.html's own location, which is where it needs to
// live for its scope to cover the whole deployed site.
//
// Not under file:// (the Electron offline app): the files are already local,
// and the worker's fetch() can't load file: URLs, so once it takes control
// every uncached request (about.html, circuits) fails.  Unregister any worker
// that an earlier build left behind.
//
// The worker precaches only the app shell, and caches everything else as
// it's used.  An installed app gets everything, so it works fully offline:
// on every launch we ask the worker to download whatever isn't cached yet.
// That's nearly free once it's done, and finishes any interrupted download.
function isInstalledApp(): boolean {
    return window.matchMedia('(display-mode: standalone)').matches ||
        (navigator as any).standalone === true;  // iOS Safari
}

function makeAvailableOffline() {
    // Make the browser less likely to evict the cache under storage pressure.
    navigator.storage?.persist?.();
    navigator.serviceWorker.ready.then(registration =>
        registration.active?.postMessage({ type: 'cacheAll' }));
}

if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol === 'file:') {
    navigator.serviceWorker.getRegistrations().then(regs => {
        for (const reg of regs)
            reg.unregister();
    });
} else if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const registerServiceWorker = () => {
        navigator.serviceWorker.register('service-worker.js').then(registration => {
            console.log('Service Worker registered with scope:', registration.scope);
        }).catch(error => {
            console.error('Service Worker registration failed:', error);
        });
        if (isInstalledApp())
            makeAvailableOffline();
    };
    window.addEventListener('appinstalled', makeAvailableOffline);
    // Loading this module can outlast the page's load event, in which
    // case a 'load' listener added now would never fire.
    if (document.readyState === 'complete')
        registerServiceWorker();
    else
        window.addEventListener('load', registerServiceWorker);
}

await startApp(UIManager);
