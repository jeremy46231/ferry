import { createFerry } from '../../../src/index'
import type { Handle } from '@sveltejs/kit'
import { env } from '$env/dynamic/private'

// SvelteKit doesn't populate process.env from .env in dev, so FERRY_* vars
// are passed explicitly via $env/dynamic/private.
const ferry = createFerry({ env })

export const handle: Handle = async ({ event, resolve }) => {
	return (await ferry.handle(event.request)) ?? resolve(event)
}
