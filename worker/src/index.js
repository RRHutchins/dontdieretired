// Entry point of the accounts Worker. The logic is in accounts.js (tested by tools/test_accounts.js).
// The hourly cron (wrangler.toml) deletes spent links, ended sessions and old throttle counts, and (§6x rows 8-9) sends
// the day's plan reminders between 07:00 and 11:59 UK time (remind.js, tested by tools/test_remind.js).
import { handle, tidy } from './accounts.js';
import { run as remind } from './remind.js';

export default {
  fetch: (req, env) => handle(req, env),
  scheduled: (event, env, ctx) => {
    if (!env.DB) return;
    ctx.waitUntil(tidy(env));
    // on its own, so a problem with reminders can never stop the clean-up (and the other way round)
    ctx.waitUntil(remind(env, new Date(event.scheduledTime || Date.now())).catch(e => console.error('reminders run failed', e && e.message)));
  },
};
