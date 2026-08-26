// Bun loads the repo's .env into the process, and lifecycle scripts like
// `prepack` hand it down to vitest, so a real FERRY_* value could otherwise
// satisfy a config a test meant to leave empty.
for (const key of Object.keys(process.env)) {
  if (key.startsWith('FERRY_')) delete process.env[key]
}
