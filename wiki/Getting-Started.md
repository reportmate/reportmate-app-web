# Getting Started

The shortest path from a clone to a dashboard rendering real data. You need a
reachable [reportmate-api](https://github.com/reportmate/reportmate-api)
instance — the dashboard has no database of its own and no offline fixtures.

## Prerequisites

- Node.js 24 (`package.json` sets `engines.node >= 18`; the Docker image and CI
  build on 24)
- pnpm 9 or 10 (CI uses 9, the Docker image pins 10; the lockfile is
  `pnpm-lock.yaml`)
- A running reportmate-api, and the shared secret it accepts

## 1. Install

```
git clone https://github.com/reportmate/reportmate-app-web.git
```

```
pnpm install
```

## 2. Configure

Create `.env.local`. The minimum for local development is the API base URL and
the secret used to authenticate to it:

```
API_BASE_URL=https://api.example.com
API_INTERNAL_SECRET=replace-with-the-api-shared-secret
```

In development the middleware skips authentication entirely when the request
hostname is `localhost`, `127.0.0.1` or `0.0.0.0` **and** `NODE_ENV` is
`development`, so no NextAuth or Entra ID configuration is needed to get a
working dashboard on your own machine. Everything else is in
[[Configuration]].

## 3. Run

```
pnpm dev
```

Open `http://localhost:3000`. The root route redirects to `/dashboard`.

## 4. Check the wiring

`/api/healthz` shows that the server is up:

```
curl -s http://localhost:3000/api/healthz
```

`/api/v1/devices` goes through to the API, so a device list there shows that the API base URL and the
internal secret were picked up:

```
curl -s http://localhost:3000/api/v1/devices
```

## 5. Production build

```
pnpm build
```

```
pnpm start
```

`next.config.mjs` sets `output: 'standalone'`, so a production build also emits
`.next/standalone/server.js` — that is what the container image runs. See
[[Deployment]].
