/**
 * OpenNext Cloudflare adapter config. Turns the Next.js standalone build into a
 * Cloudflare Workers bundle (`.open-next/worker.js`) that `wrangler` deploys.
 *
 * Minimal on purpose: the default in-Worker caches are fine for the booking
 * board. If you later want persistent ISR/data caches, wire an R2/KV/D1-backed
 * `incrementalCache` here — see https://opennext.js.org/cloudflare/caching.
 */
import { defineCloudflareConfig } from '@opennextjs/cloudflare';

export default defineCloudflareConfig();
