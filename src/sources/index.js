// ─────────────────────────────────────────────────────────────────────────────
// sources/index.js — the music server source, wired into the library in one call (main.js), plus what Settings > Sources needs.
//
//   const server = installServerLibrary(library);       registers the 'server' source, shows the last sync at once, pings the server once
//   server.settings                                     the deps object Settings > Sources takes (page.js documents it)
//
// Off the network (or with no server set up) nothing happens: the source lists no songs and the rest of the library is untouched.
// ─────────────────────────────────────────────────────────────────────────────
import { createServerConfig, isConfigured } from './server-config.js';
import { createServerSource } from './server-source.js';
import { checkServerUrl } from './subsonic.js';
import { libraryPrefs } from '../library-prefs.js';

export { createServerConfig } from './server-config.js';
export { createServerSource } from './server-source.js';

/** What Settings > Sources calls. Pure glue over the config store and the source. */
export function serverSettings({ config, source, prefs = libraryPrefs }) {
  return {
    get: () => { const c = config.get(); return { url: c.url, user: c.user, hasPassword: !!c.password, transcode: c.transcode }; },   // the password itself never goes back to the page
    checkUrl: (u) => checkServerUrl(u),
    /** Save the form. A blank password keeps the saved one. A changed address or user drops the old server's songs. */
    save({ url, user, password } = {}) {
      const before = config.get();
      const patch = {};
      if (url !== undefined) {
        if (String(url).trim()) { const chk = checkServerUrl(url); if (!chk.ok) return { ok: false, text: chk.error, plainHttp: !!chk.plainHttp }; patch.url = chk.url; }
        else patch.url = '';
      }
      if (user !== undefined) patch.user = String(user);
      if (password) patch.password = String(password);
      const after = config.set(patch);
      if (after.url !== before.url || after.user !== before.user) source.reset();
      return { ok: true, text: isConfigured(after) ? '' : 'Add the address, user name and password to use the server.' };
    },
    /** Test the typed values (falling back to the saved password when the field is blank). */
    test({ url, user, password } = {}) {
      const saved = config.get();
      const chk = checkServerUrl(url !== undefined ? url : saved.url);
      if (!chk.ok) return Promise.resolve({ ok: false, text: chk.error, plainHttp: !!chk.plainHttp });
      return source.test({ url: chk.url, user: user !== undefined ? String(user).trim() : saved.user, password: password || saved.password });
    },
    sync: (o) => source.sync(o),
    status: () => source.status.get(),
    subscribe: (fn) => source.status.subscribe(fn),
    transcode: () => config.get().transcode,
    setTranscode: (v) => { config.set({ transcode: !!v }); },
    shown: () => !!prefs.get().sources.server,
    setShown: (v) => prefs.set({ sources: { server: !!v } }),
    forget: () => { config.clear(); source.reset(); },
  };
}

export function installServerLibrary(library, { storage, fetch, prefs = libraryPrefs } = {}) {
  const config = createServerConfig(storage !== undefined ? { storage } : {});
  const source = createServerSource({ config, ...(storage !== undefined ? { storage } : null), ...(fetch ? { fetch } : null) });
  library.registerSource(source);
  const ready = source.restore().then(() => (isConfigured(config.get()) && prefs.get().sources.server ? source.check() : false)).catch(() => false);
  return { config, source, ready, settings: serverSettings({ config, source, prefs }) };
}
