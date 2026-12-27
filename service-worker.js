const CACHE_VERSION = 'deentime-v1.1.0';
const CORE_CACHE = CACHE_VERSION + '-core';
const RUNTIME_CACHE = CACHE_VERSION + '-runtime';
const BASE_URL = self.registration.scope;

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
                        const copy = response.clone();
                        caches.open(RUNTIME_CACHE).then(cache => cache.put(request, copy));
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

// A payload that is not a JSON object has no fields to read, so the defaults below apply.
function readPushPayload(data) {
    try {
        const payload = data.json();
        return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    } catch (error) {
        return {};
    }
}

function pushText(value, fallback, maxLength) {
    if (typeof value !== 'string' || !value) return fallback;
    const characters = Array.from(value);
    return characters.length > maxLength ? characters.slice(0, maxLength - 1).join('') + '…' : value;
}

self.addEventListener('push', event => {
    if (!event.data) return;
    const data = readPushPayload(event.data);
    event.waitUntil(
        self.registration.showNotification(pushText(data.title, 'DeenTime', 100), {
            body: pushText(data.body, 'Prayer reminder', 500),
            icon: new URL('icons/icon-192x192.png', BASE_URL).toString(),
            badge: new URL('icons/icon-72x72.png', BASE_URL).toString(),
            tag: pushText(data.tag, 'prayer', 100),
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
