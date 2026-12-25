/// <reference lib="webworker" />
import { defaultCache } from "@serwist/next/worker"
import type { PrecacheEntry, RuntimeCaching, SerwistGlobalConfig } from "serwist"
import { NetworkOnly, Serwist } from "serwist"

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined
  }
}

declare const self: ServiceWorkerGlobalScope

// Device data must never be served stale-as-live. API calls go straight to the
// network; if the network is down the request fails and the UI shows its own
// empty/offline state rather than a cached snapshot pretending to be current.
const apiNetworkOnly: RuntimeCaching = {
  matcher: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith("/api/"),
  handler: new NetworkOnly(),
}

// The app's root layout is force-dynamic, so no page HTML is statically
// prerendered for Serwist to precache. The offline fallback is therefore a
// self-contained static file in public/, precached explicitly here (and its
// logo) so the document fallback works with zero network.
const offlineFallbacks: (PrecacheEntry | string)[] = [
  { url: "/offline.html", revision: "20260722" },
  { url: "/reportmate-logo.png", revision: "20260722" },
]

const serwist = new Serwist({
  precacheEntries: [...(self.__SW_MANIFEST ?? []), ...offlineFallbacks],
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  // API rule first so it wins over defaultCache's catch-all handlers.
  runtimeCaching: [apiNetworkOnly, ...defaultCache],
  fallbacks: {
    entries: [
      {
        url: "/offline.html",
        matcher: ({ request }) => request.destination === "document",
      },
    ],
  },
})

// The change stream is left to the browser: registered ahead of Serwist, this
// keeps the worker from holding a connection that never ends.
self.addEventListener("fetch", (event) => {
  if (new URL(event.request.url).pathname === "/api/v1/events/stream") {
    event.stopImmediatePropagation()
  }
})

serwist.addEventListeners()

// One-time flush of any Serwist runtime image cache that may hold a poisoned
// entry — back when static assets were auth-gated, an asset request could be
// answered with a sign-in HTML redirect, and the StaleWhileRevalidate
// next-image cache stored that HTML *as the image*. The root cause is fixed,
// but existing clients keep serving the stale bad entry until it is deleted,
// which is why the header logo intermittently renders as a broken image.
// Deleting the image caches on activation lets those clients self-heal; they
// simply repopulate from the (now clean) network on the next request.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(
        names
          .filter((name) => /image/i.test(name))
          .map((name) => caches.delete(name)),
      ),
    ),
  )
})
