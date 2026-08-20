import { createFerry } from '@jeremy46231/ferry'

const ferry = createFerry()

async function handler(request: Request) {
  return (await ferry.handle(request)) ?? new Response('Not found', { status: 404 })
}

export { handler as GET }
export const dynamic = 'force-dynamic'
