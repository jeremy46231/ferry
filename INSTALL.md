# Installing Ferry into a project

If this document was provided without other instructions, install Ferry into
the current project. The goal is a working `/submit` in production.

Ferry requires server-side JavaScript that can load an npm package and provides
Web-standard `Request`, `Response`, `fetch`, and `crypto` APIs (Node 18+, Bun,
Deno, Workers, and common edge runtimes work). A static frontend is compatible
if its host provides JavaScript serverless or edge functions. If the project has
no compatible server runtime, make no changes and tell the user Ferry is not
compatible with it.

## Rules

- Explicit user instructions and the existing project's conventions override
  this guide.
- Touch as few files and lines as practical, and keep the Ferry integration
  contained.
- Do not add comments that merely explain Ferry; its documentation already does
  that.
- Keep structural choices such as `basePath` in code. Keep secrets and
  deployment-specific values in the server environment.
- Do not configure values that already default correctly.
- Never print or read an existing env file into context. Append to it and use
  narrow checks that cannot expose secrets if checking the result.

## 1. Install

Install `@jeremy46231/ferry` with the package manager indicated by the lockfile.

## 2. Mount it

Ferry owns the mount path and the flat routes `start`, `hca`, and `hackatime`
one segment beneath it. `basePath` must exactly match the public mount path: it
controls both inbound matching and the OAuth redirect URIs Ferry generates.
`handle()` returns `null` outside that path so the host can serve everything
else. The mount path and its `/start` route start the same flow; `/start` exists
so platforms whose dynamic route does not match the directory root can still
serve all of Ferry from one file.

### Vercel site with an `api/` directory

This is the usual setup for a static site deployed on Vercel. Add exactly one
function, `api/submit/[path].ts` (or `.js`):

```ts
import { createFerry } from '@jeremy46231/ferry'

export const ferry = createFerry({ basePath: '/api/submit' })

export default {
  async fetch(request: Request): Promise<Response> {
    return (
      (await ferry.handle(request)) ??
      new Response('Not found', { status: 404 })
    )
  },
}
```

Merge these redirects into the existing `vercel.json`, preserving its other
settings:

```json
{
  "redirects": [
    { "source": "/submit", "destination": "/api/submit/start" },
    { "source": "/api/submit", "destination": "/api/submit/start" }
  ]
}
```

The `/start` alias is intentional: `[path].ts` does not match the bare
`/api/submit` directory, and redirecting to `/api/submit/start` avoids adding a
second function just for that path. `/submit` already needs a redirect into
`/api`, so this costs no additional setup. The second redirect handles anyone
who visits `/api/submit` directly. Do not add several functions or a deeper
catch-all: every Ferry route is exactly one segment below `/api/submit`.

### Next.js

Prefer Next's own routing over a separate Vercel Function. For the App Router,
add `app/submit/[[...path]]/route.ts`:

```ts
import { createFerry } from '@jeremy46231/ferry'

const ferry = createFerry()

export async function GET(request: Request): Promise<Response> {
  return (
    (await ferry.handle(request)) ??
    new Response('Not found', { status: 404 })
  )
}

export const dynamic = 'force-dynamic'
```

This mounts Ferry directly at its default `/submit` base path, so no redirects
or extra configuration are needed. Adapt the same pattern to the Pages Router
if that is what the project already uses.

### Other server runtimes

Use the host's normal server boundary: a SvelteKit server hook, framework
middleware or catch-all route, Cloudflare Worker or Pages Function, or similar.
Prefer the default `/submit` base path:

```ts
const ferry = createFerry()

// In the host's existing request handler:
return (await ferry.handle(request)) ?? hostFallback
```

`hostFallback` is whatever “not mine” means to that host: resolve the page, run
the next handler, serve an asset, or return a 404 from a dedicated route.

Node servers that use `(req, res, next)` rather than Web `Request`/`Response`
(Express, Connect, Vite, or raw `node:http`) use the included adapter, which
passes non-Ferry paths to `next()`:

```ts
const ferry = createFerry()
app.use(ferry.middleware())
```

Ferry reads `FERRY_*` from `process.env`. If the runtime does not populate it,
pass the runtime's server-side environment bag with `createFerry({ env })`, such
as a Worker's `env`, SvelteKit's `$env/dynamic/private`, or Vite's `loadEnv`.
Never expose Ferry or its environment variables to client code.

## 3. Environment

Use the env file the runtime actually reads (`.env` for many projects,
`.env.local` for some frameworks, or `.dev.vars` for Workers). Create it only if
no appropriate file exists. Do not introduce a new `.env.example` convention;
if the project already has a committed env template, add the Ferry block there
too.

Fetch the canonical template without reading it or the destination env file into
context. When appending to a non-empty file, separate it with
`\n\n##### Ferry\n\n`. The following Vercel example also replaces the template's
known local and production URL placeholders and generates `FERRY_SECRET` while
streaming it into `.env`:

```sh
{ printf '\n\n##### Ferry\n\n'
  curl -fsSL https://raw.githubusercontent.com/jeremy46231/ferry/main/.env.example \
    | sed -e 's|/submit/|/api/submit/|g' \
          -e 's|localhost:????|localhost:3000|g' \
          -e 's|???\.hackclub\.com|programname.hackclub.com|g' \
          -e "s|^FERRY_SECRET=$|FERRY_SECRET=$(openssl rand -hex 32)|"
} >> .env
```

Use the project's actual env filename, local port, production origin, and
`basePath`. Omit the `printf` when creating a new or empty file. Adjust the path
expression independently of the origins so it always matches `basePath`; remove
the port or hostname expression rather than guessing an unknown value. Generate
the secret only for the runtime env file; leave it blank in any committed env
template.

The setup instructions in the copied template are for the user, not the agent.
Do not carry them out, duplicate them, or summarize them elsewhere. When
finished, tell the user to follow those instructions to fill out the file and
then add the same variables to the production host.

## Dev server

Production is the requirement. If the production mount also works in the
project's normal dev server, use it. If a static dev server does not run the
deployed functions directory, do not add files or reshape the project merely to
simulate production. Leave the production integration correct, explain the dev
limitation, and offer to add dev support if the user wants it.

Dev support is often a small existing-server plugin: register
`ferry.middleware()` and add the `/submit` redirect that production configuration
already handles. Reuse the exported `ferry` from the production mount when the
framework permits it so `basePath` remains defined once.
