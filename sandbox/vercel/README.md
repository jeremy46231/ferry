# Ferry · Vercel sandbox

A static [Vite](https://vite.dev) site with Ferry running as a **Vercel
Function** — the shape most Hack Club YSWS sites use.

## The integration

Ferry is set up once in `lib/ferry.ts`:

```ts
import { createFerry } from '@jeremy46231/ferry'

const ferry = createFerry({ basePath: '/api/submit' })

export default {
  async fetch(request: Request): Promise<Response> {
    return (await ferry.handle(request)) ?? new Response('Not found', { status: 404 })
  },
}
```

Vercel's Node runtime accepts a Web-standard `fetch` handler, which is exactly
Ferry's shape — no adapter, no `(req, res)` shim.

The whole integration is one file, `api/submit/[path].ts`:

```ts
import { createFerry } from '@jeremy46231/ferry'

const ferry = createFerry({ basePath: '/api/submit' })

export default {
  async fetch(request: Request): Promise<Response> {
    return (await ferry.handle(request)) ?? new Response('Not found', { status: 404 })
  },
}
```

One file works because Ferry's routes are all **one segment** under `basePath`
(`start`, `hca`, `hackatime`), and a single dynamic segment is the one kind of
dynamic route a plain `api/` directory reliably serves. Two things learned the
hard way on a real deployment:

- **A `[...path].ts` catch-all matched only one segment.** `/api/submit/anything`
  invoked the function, but `/api/submit/hca/callback` returned a Vercel 404 and
  never routed. Catch-alls appear to be a Next.js feature, not a plain-`api/`
  one — which is why Ferry has no nested routes.
- **A route file cannot import another route file.** `export { default } from
  './index'` inside `api/` failed at runtime with `FUNCTION_INVOCATION_FAILED`.
  Shared code has to live outside `api/` — moot here, since there's only one
  file.

`vercel.json` redirects both `/submit` and the bare `/api/submit` to
`/api/submit/start`, so the pretty public link works and nothing needs a second
function for the mount root.

### basePath is the whole configuration

`basePath` must match where the function is mounted. Ferry uses it for two
things: matching inbound requests, and building the OAuth redirect URIs it
sends to Hack Club Auth and Hackatime. So with `basePath: '/api/submit'`,
register these callbacks on both OAuth apps:

```
<FERRY_BASE_URL>/api/submit/hca
<FERRY_BASE_URL>/api/submit/hackatime
```

Redirects rather than a rewrite, deliberately: a rewrite would leave it
ambiguous whether the function sees the original or the destination path, and
`basePath` depends on that answer.

## Running

From the repo root (symlinks the root `.env` into every sandbox and installs):

```sh
bun run sandbox:setup    # once (or after adding a dependency)
bun run sandbox:vercel   # http://localhost:5173
```

`vercel dev` needs the Vercel CLI authenticated and the directory linked to a
project — it will prompt on first run. The CLI ships as a devDependency here, so
`bunx vercel login` from this directory is enough; there's no need to install it
globally.

Secrets come from `.env.local` (symlinked to the repo-root `.env`), which
`vercel dev` loads automatically.

## Deploying

Set the `FERRY_*` variables in the Vercel project's environment settings, and
**set `FERRY_BASE_URL` explicitly** to the production origin. Without it Ferry
derives the origin from the incoming request, so every preview deployment would
produce a different `redirect_uri` and the OAuth apps would reject it.

Cookies use `Secure` on Vercel and drop it under `vercel dev`, which serves
plain `http://localhost` — see the `VERCEL_ENV` check in `lib/ferry.ts`.

## Consuming Ferry

This sandbox imports Ferry's TypeScript source directly (`../../../src/index`),
so library edits are picked up without a build or publish step. A real app would
`npm i @jeremy46231/ferry` and import from the package, as shown above.
