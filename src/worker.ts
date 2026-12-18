// Cloudflare Worker entry point: web requests plus the every-minute booking job.

import { handle } from "./app";
import { runAll } from "./booker";
import { purgeOld, type Env } from "./db";

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handle(req, env, { fetch: (i, init) => fetch(i, init), now: () => Date.now(), waitUntil: (p) => ctx.waitUntil(p) });
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const now = Date.now();
    ctx.waitUntil(
      (async () => {
        await runAll(env, (i, init) => fetch(i, init), now);
        // Once an hour is plenty for deleting old series.
        if (new Date(now).getUTCMinutes() === 7) await purgeOld(env, now);
      })(),
    );
  },
} satisfies ExportedHandler<Env>;
