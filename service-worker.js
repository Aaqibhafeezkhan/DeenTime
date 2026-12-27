const CACHE_VERSION = 'deentime-v1.1.0';
const CORE_CACHE = CACHE_VERSION + '-core';
const RUNTIME_CACHE = CACHE_VERSION + '-runtime';
const BASE_URL = self.registration.scope;
// External runtime responses are optional offline extras. Keep only a bounded
// number, and drop entries older than the max age, so the cache cannot grow
// without limit. Core shell assets live in CORE_CACHE and are never evicted here.
const RUNTIME_MAX_ENTRIES = 20;
const RUNTIME_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const RUNTIME_CACHED_AT_HEADER = 'x-deentime-cached-at';

// Required shell assets: installation fails if any of these cannot be cached.
const REQUIRED_ASSETS = [
    '',
    'index.html',
    'privacy.html',
    'style.css',
    'offline-fallback.css',
    'praytimes.js',
    'names-of-allah.js',
    'script-core.js',
    'phase4.js',
    'phase5.js',
    'phase6.js',
    'phase7.js',
    'phase8-features.js',
    'manifest.json'
].map(path => new URL(path, BASE_URL).toString());

// Optional assets: each is cached on its own, so one missing file does not block installation.
const OPTIONAL_ASSETS = [
    'icons/icon-72x72.png',
    'icons/icon-96x96.png',
    'icons/icon-128x128.png',
    'icons/icon-144x144.png',
    'icons/icon-152x152.png',
    'icons/icon-192x192.png',
    'icons/icon-384x384.png',
    'icons/icon-512x512.png'
].map(path => new URL(path, BASE_URL).toString());

function isExternal(request) {
    return new URL(request.url).origin !== self.location.origin;
}

function cacheOptionalAssets(cache) {
    return Promise.all(OPTIONAL_ASSETS.map(url =>
        cache.add(url).catch(error => {
            console.warn('[DeenTime] Optional asset was not cached and will load from the network:', url, error);
        })
    ));
}

function runtimeCachedAt(response) {
    const value = Number(response?.headers?.get?.(RUNTIME_CACHED_AT_HEADER));
    return Number.isFinite(value) && value > 0 ? value : 0;
}

// Drop expired runtime entries first, then the oldest entries over the count cap.
// Missing timestamps (for example entries cached by an older worker) count as
// expired, so they are replaced on the next visit instead of staying forever.
async function pruneRuntimeCache(cacheName = RUNTIME_CACHE) {
    const cache = await caches.open(cacheName);
    const requests = await cache.keys();
    const now = Date.now();
    const kept = [];
    for (let index = 0; index < requests.length; index += 1) {
        const request = requests[index];
        const response = await cache.match(request);
        const cachedAt = runtimeCachedAt(response);
        if (!cachedAt || now - cachedAt > RUNTIME_MAX_AGE_MS) {
            await cache.delete(request);
        } else {
            kept.push({ request, cachedAt, index });
        }
    }
    kept.sort((a, b) => (b.cachedAt - a.cachedAt) || (b.index - a.index));
    for (const entry of kept.slice(RUNTIME_MAX_ENTRIES)) {
        await cache.delete(entry.request);
    }
}

// Cache an external GET response with its cache time, then enforce the bounds.
async function cacheRuntimeResponse(request, response) {
    const headers = new Headers(response.headers);
    headers.set(RUNTIME_CACHED_AT_HEADER, String(Date.now()));
    const copy = new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers
    });
    const cache = await caches.open(RUNTIME_CACHE);
    await cache.put(request, copy);
    await pruneRuntimeCache();
}

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CORE_CACHE)
            .then(cache => Promise.all([
                cache.addAll(REQUIRED_ASSETS).catch(error => {
                    console.error('[DeenTime] Required shell asset could not be cached; installation aborted.', error);
                    throw error;
                }),
                cacheOptionalAssets(cache)
            ]))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(names => Promise.all(
                names
                    .filter(name => name.startsWith('deentime-') && !name.startsWith(CACHE_VERSION))
                    .map(name => caches.delete(name))
            ))
            .then(() => pruneRuntimeCache().catch(() => {}))
            .then(() => self.clients.claim())
            .then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
            .then(clients => clients.forEach(client => client.postMessage({ type: 'DEENTIME_SW_UPDATED', version: CACHE_VERSION })))
    );
});

self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET') return;

    const isNavigation = request.mode === 'navigate' || request.destination === 'document';
    const external = isExternal(request);

    if (isNavigation) {
        event.respondWith(
            fetch(request)
                .then(response => {
                    if (response && response.status >= 500) {
                        throw new Error('Server error: ' + response.status);
                    }
                    if (response && response.ok) {
                        const copy = response.clone();
                        caches.open(CORE_CACHE).then(cache => cache.put(request, copy));
                    }
                    return response;
                })
                .catch(() => caches.match(new URL('index.html', BASE_URL)))
        );
        return;
    }

    if (external) {
        event.respondWith(
            fetch(request)
                .then(response => {
                    if (response && response.ok) {
                        // Caching and pruning run in the background; a cache failure
                        // must not change the network response the page receives.
                        const task = cacheRuntimeResponse(request, response.clone()).catch(() => {});
                        if (typeof event.waitUntil === 'function') event.waitUntil(task);
                    }
                    return response;
                })
                .catch(() => caches.match(request))
        );
        return;
    }

    event.respondWith(
        caches.match(request)
            .then(cached => {
                const network = fetch(request)
                    .then(response => {
                        if (response && response.ok) {
                            const copy = response.clone();
                            caches.open(CORE_CACHE).then(cache => cache.put(request, copy));
                        }
                        return response;
                    })
                    .catch(() => cached);
                return cached || network;
            })
    );
});

// The fetch handler brings back a deleted cache with only the files it needed, so look for each required one.
// Optional assets are not required for the app to be saved, so their absence must not report it as unsaved.
function isAppSaved() {
    return caches.open(CORE_CACHE)
        .then(cache => Promise.all(REQUIRED_ASSETS.map(url => cache.match(url))))
        .then(files => files.every(Boolean));
}

// The page asks which version is saved, and whether all of its files are still there.
self.addEventListener('message', event => {
    if (event.data?.type !== 'DEENTIME_GET_VERSION' || !event.source) return;
    event.waitUntil(
        isAppSaved()
            .catch(() => false)
            .then(saved => event.source.postMessage({ type: 'DEENTIME_VERSION', version: CACHE_VERSION, saved }))
    );
});

self.addEventListener('push', event => {
    if (!event.data) return;
    const data = event.data.json();
    event.waitUntil(
        self.registration.showNotification(data.title || 'DeenTime', {
            body: data.body || 'Prayer reminder',
            icon: new URL('icons/icon-192x192.png', BASE_URL).toString(),
            badge: new URL('icons/icon-72x72.png', BASE_URL).toString(),
            tag: data.tag || 'prayer',
            requireInteraction: true
        })
    );
});

async function focusOrOpenAppWindow() {
    const windowClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const appClient = windowClients.find(client => client.url.startsWith(BASE_URL));
    if (appClient) {
        try {
            return await appClient.focus();
        } catch (error) {
            // Fall through and open a new window if the existing one cannot be focused.
        }
    }
    return clients.openWindow(BASE_URL);
}

self.addEventListener('notificationclick', event => {
    event.notification.close();
    event.waitUntil(focusOrOpenAppWindow());
});
