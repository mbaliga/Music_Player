// settings-ui.js — Settings > Radio > You and You City: who writes the talk, the city, the models a phone can run, and calls. Lazy: page.js
// imports this the first time the Radio group is opened. Built only from the Hyle helpers in src/settings/controls.js (the choice capsule,
// capsule text fields with their status badge, info keys); every dynamic text is set with textContent.
//
//   mountStationSettings(host, { storage, http?, loadSdk?, geo?, geocode?, confirm? }) -> { el, paint(), provider() }
//
// Always shown, whatever the Radio tab's switch says (R1-02): this is where the listener finds the Claude key. The words say plainly what
// each writer is sent and where it goes.
// Keys and tokens are written straight to their own storage entries (settings-model.js) and the field is cleared: nothing on the page
// keeps a key, nothing here logs one, and a test result shows the server's words with any key scrubbed out (providers.js).
// Removing a key, the ASOM token or the city asks first, with the Hyle confirmation pop-up (src/ui/confirm.js).
import { h, seg, sw, labelled, tip, capField } from '../../settings/controls.js';
import { loadStationSettings, saveStationSetting, readSecret, saveSecret, checkBaseUrl, LOCATION_STORE, PHONE_MODELS, ANTHROPIC_MODELS } from './settings-model.js';
import { providerFromSettings, anthropicProvider, openAICompatibleProvider, asomProvider, pickHttp, describeError } from './providers.js';
import { geocodeCity } from './weather.js';
import { HOME_HTTP_NOTE } from '../../net/home-network.js';
import { confirmDialog } from '../../ui/confirm.js';

export const fmtSize = (b) => (b == null ? '' : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
const ending = (k) => (k && k.length > 8 ? `ending …${k.slice(-4)}` : 'saved');

/** What each writer is sent, and where it goes: the line under the choice. */
export const WRITER_WORDS = Object.freeze({
  off: 'No writer: the hosts use pre-written lines filled in with your song names. Works offline; nothing is written by AI and nothing is sent.',
  anthropic: 'Claude writes what the hosts say, with your own API key. For each break this phone sends Anthropic, and only Anthropic: the names, artists and albums of the songs around the break, the time of day, today’s weather and sunrise, and your city. If you call in, the words you said go too, never the recording. Anthropic bills your key.',
  openai: 'Your own server writes what the hosts say. For each break this phone sends it, and only it: the song names around the break, the time of day, today’s weather and your city (and your words if you call in).',
  asom: 'A model on this phone writes the talk, through ASOM. Nothing leaves the phone, unless you pick a model in ASOM that runs at a provider; ASOM’s ledger shows which.',
});

/** A result line under a control: the words carry the outcome (✓ / ✕ and a sentence), never colour alone. */
function resultNote() {
  const el = h('div', { class: 'hy-note st-result', role: 'status', 'aria-live': 'polite', hidden: true });
  return {
    el,
    show(ok, text) { el.hidden = false; el.dataset.state = ok === null ? 'busy' : ok ? 'ok' : 'error'; el.textContent = ok === null ? text : `${ok ? '✓' : '✕'} ${text}`; },
    hide() { el.hidden = true; el.textContent = ''; },
  };
}

// an action key of the Hyle family (src/hyle/hyle.css): its act is the round part that says what the press does (send, back, keep, copy,
// join, reduce, find, remove); a 'danger' key lets something go, so it is drawn as remove
const button = (label, onclick, cls = '', act = '') => h('button', { type: 'button', class: 'st-btn' + (cls ? ' ' + cls : ''), 'data-hy-act': act || (/\bdanger\b/.test(cls) ? 'remove' : null), onclick }, label);

export function mountStationSettings(host, { storage, http = pickHttp(), loadSdk = () => import('../../vendor/anthropic-sdk.mjs'), geo = (typeof navigator !== 'undefined' ? navigator : null), geocode = geocodeCity, confirm = (o) => confirmDialog(o) } = {}) {
  let cfg = loadStationSettings(storage);
  const reload = () => { cfg = loadStationSettings(storage); };
  const panels = {};
  const ask = async (message, yes) => { try { return !!(await confirm({ message, confirm: yes })); } catch { return false; } };

  // ── the choice ──
  const words = h('div', { class: 'st-text', 'data-part': 'writer-words' });
  const choice = seg('Who writes the talk', [
    { value: 'off', label: 'Off' },
    { value: 'anthropic', label: 'Claude' },
    { value: 'openai', label: 'Server' },
    { value: 'asom', label: 'ASOM' },
  ], () => cfg.provider, (v) => { saveStationSetting(storage, 'provider', v); reload(); paint(); });
  const choiceRow = labelled('Who writes the talk',
    'Off: pre-written lines, offline. Claude: Claude, with your own API key. Server: any OpenAI-compatible server, such as llama.cpp, Ollama or LM Studio running a GGUF model, or a hosted API. ASOM: a model on this phone. If the writer fails, the show uses its own words for that break.',
    choice.el);
  const offHint = h('div', { class: 'st-hint', 'data-part': 'writer-off-hint' }, 'To have Claude write the talk, choose Claude and add your key.');

  // ── Claude ──
  {
    const note = resultNote();
    const key = capField({ label: 'Claude API key', type: 'password', placeholder: 'sk-ant-…', saved: () => !!readSecret(storage, 'anthropic'),
      check: (v) => (/^sk-ant-/.test(v.trim()) ? null : 'A Claude API key starts with sk-ant-.') });
    const save = () => {
      const v = key.input.value.trim(); if (!v) return;
      if (!key.report()) return;
      saveSecret(storage, 'anthropic', v); key.clear(); reload(); note.show(true, 'Key saved on this phone.'); paint();
    };
    key.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    const test = async () => {
      if (!readSecret(storage, 'anthropic')) { note.show(false, 'Save your key first.'); return; }
      note.show(null, `Asking Claude ${modelOf().label}…`);
      const r = await anthropicProvider({ getKey: () => readSecret(storage, 'anthropic'), loadSdk, model: cfg.anthropic.model }).test();
      note.show(r.ok, r.message);
    };
    const remove = async () => {
      if (!readSecret(storage, 'anthropic')) return;
      if (!(await ask('Remove your Claude key from this phone? You and You City go back to pre-written lines until you add it again.', 'Remove key'))) return;
      saveSecret(storage, 'anthropic', ''); reload(); note.show(true, 'Key removed.'); paint();
    };
    const removeBtn = button('Remove key', remove, 'danger');
    // which Claude writes (R5-18): the current models by their exact ids, Opus 5.5 unless the listener picks another
    const modelOf = () => ANTHROPIC_MODELS.find((m) => m.id === cfg.anthropic.model) || ANTHROPIC_MODELS[0];
    const modelLine = h('div', { class: 'st-hint', 'data-part': 'claude-model-line' });
    const modelChoice = seg('Claude model', ANTHROPIC_MODELS.map((m) => ({ value: m.id, label: m.label })), () => cfg.anthropic.model,
      (v) => { saveStationSetting(storage, 'anthropic.model', v); reload(); note.hide(); paint(); });
    modelChoice.el.dataset.part = 'claude-model';
    panels.anthropic = {
      el: h('div', { class: 'st-row st-panel' },
        labelled('Claude API key', 'Create a key at console.anthropic.com (an Anthropic account, billed to you). It is kept on this phone and sent only to Anthropic, with each break the show asks Claude to write.',
          h('div', { class: 'st-hexrow' }, key.el, button('Save', save, 'primary', 'keep'))),
        labelled('Claude model', `Which Claude writes the talk, on your key. ${ANTHROPIC_MODELS.map((m) => `${m.label} (${m.id}): ${m.note.charAt(0).toLowerCase()}${m.note.slice(1)}`).join(' ')}`,
          modelChoice.el),
        modelLine,
        h('div', { class: 'st-btns' }, button('Test', test, '', 'find'), removeBtn),
        note.el),
      paint() {
        const m = modelOf();
        modelLine.textContent = `${m.id}. ${m.note}`;
        if (modelChoice.paint) modelChoice.paint();
        const k = readSecret(storage, 'anthropic');
        key.input.placeholder = k ? `Key saved, ${ending(k)}` : 'sk-ant-…';
        removeBtn.disabled = !k; key.settle();
      },
    };
  }

  // ── OpenAI-compatible server (GGUF through llama.cpp, Ollama, LM Studio; or a hosted API) ──
  {
    const note = resultNote();
    const base = capField({ label: 'Server address', inputmode: 'url', placeholder: 'https://llm.example.com', value: cfg.openai.baseUrl,
      check: (v) => { const r = checkBaseUrl(v); return r.ok ? null : r.error; } });
    const model = capField({ label: 'Model name', placeholder: 'qwen3-4b', value: cfg.openai.model });
    const key = capField({ label: 'Server key', type: 'password', placeholder: 'Only if the server needs one', saved: () => !!readSecret(storage, 'openai') });
    const listHost = h('div', { class: 'st-row' });
    const saveBase = () => {
      const v = base.input.value.trim();
      if (v && !base.report()) return false;
      saveStationSetting(storage, 'openai.baseUrl', v); reload(); base.input.value = cfg.openai.baseUrl; base.settle(); return true;
    };
    const saveModel = () => { saveStationSetting(storage, 'openai.model', model.input.value); reload(); };
    base.input.addEventListener('change', () => { if (saveBase()) note.hide(); paint(); });
    model.input.addEventListener('change', () => { saveModel(); paint(); });
    const saveKey = () => { const v = key.input.value.trim(); if (!v) return; saveSecret(storage, 'openai', v); key.clear(); reload(); note.show(true, 'Key saved on this phone.'); paint(); };
    key.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveKey(); });
    const make = () => openAICompatibleProvider({ baseUrl: cfg.openai.baseUrl, getKey: () => readSecret(storage, 'openai'), model: cfg.openai.model, http });
    const list = async () => {
      if (!saveBase() || !cfg.openai.baseUrl) { note.show(false, 'Add the server address first.'); return; }
      note.show(null, 'Asking the server for its models…');
      try {
        const ms = (await make().listModels()).slice(0, 8);
        listHost.replaceChildren();
        if (!ms.length) { note.show(false, 'The server lists no models. Type the model name instead.'); return; }
        const pick = seg('Models on this server', ms.map((m) => ({ value: m.id, label: m.id })), () => cfg.openai.model, (v) => { saveStationSetting(storage, 'openai.model', v); reload(); model.input.value = v; paint(); });
        pick.el.classList.add('dense');
        listHost.append(pick.el);
        note.show(true, `The server has ${ms.length === 8 ? 'at least 8' : ms.length} model${ms.length === 1 ? '' : 's'}. Pick one.`);
      } catch (e) { note.show(false, e.message || describeError(e.kind, 'openai')); }
    };
    const test = async () => {
      if (!saveBase()) return;
      saveModel();
      if (!cfg.openai.baseUrl || !cfg.openai.model) { note.show(false, 'Add the server address and the model name first.'); return; }
      note.show(null, `Asking ${cfg.openai.model}…`);
      const r = await make().test();
      note.show(r.ok, r.message);
    };
    const removeBtn = button('Remove key', async () => {
      if (!readSecret(storage, 'openai')) return;
      if (!(await ask('Remove the server key from this phone?', 'Remove key'))) return;
      saveSecret(storage, 'openai', ''); reload(); note.show(true, 'Key removed.'); paint();
    }, 'danger');
    panels.openai = {
      el: h('div', { class: 'st-row st-panel' },
        labelled('Server address', 'An OpenAI-compatible server: llama.cpp’s llama-server, Ollama or LM Studio running a GGUF model, like http://192.168.1.20:8080, or a hosted API’s base address ending in /v1, which needs https://. ' + HOME_HTTP_NOTE + ' Runout adds /v1 to a bare address.', base.el),
        labelled('Model name', 'The model the server should run, as the server names it. "List models" asks the server.', model.el),
        h('div', { class: 'st-btns' }, button('List models', list, '', 'find')), listHost,
        labelled('Key', 'Only if the server asks for one. It is kept on this phone and sent only to this server.', h('div', { class: 'st-hexrow' }, key.el, button('Save', saveKey, '', 'keep'))),
        h('div', { class: 'st-btns' }, button('Test', test, 'primary', 'find'), removeBtn),
        note.el),
      paint() {
        const k = readSecret(storage, 'openai');
        key.input.placeholder = k ? `Key saved, ${ending(k)}` : 'Only if the server needs one';
        removeBtn.disabled = !k; key.settle();
        if (document.activeElement !== model.input) model.input.value = cfg.openai.model;
      },
    };
  }

  // ── the models a phone can run (always shown: names, sizes, what each is good for, and exactly what it takes to get one) ──
  let installed = new Set(), extra = [];
  const modelRows = h('div', { class: 'st-models', role: 'list', 'aria-label': 'Models for this phone' });
  const needLine = h('div', { class: 'st-hint', 'data-part': 'models-need' });
  const modelRow = (m) => h('div', { class: 'st-bq', role: 'listitem', 'data-id': m.id, 'data-installed': String(installed.has(m.id)) },
    h('div', { class: 'st-grow' },
      h('div', { class: 'st-label' }, m.name || m.id),
      h('div', { class: 'st-hint' }, [m.sizeBytes ? fmtSize(m.sizeBytes) + ' download' : '', m.ramBytes ? `needs ${fmtSize(m.ramBytes)} free memory` : '', m.licence, m.pick ? 'ASOM’s pick for phones' : ''].filter(Boolean).join(' · ')),
      m.goodFor ? h('div', { class: 'st-hint' }, m.goodFor) : null),
    installed.has(m.id) ? h('span', { class: 'st-bq-mark' }, '✓ On this phone') : null);
  const paintModels = () => {
    const known = new Set(PHONE_MODELS.map((m) => m.id));
    modelRows.replaceChildren(...PHONE_MODELS.map(modelRow), ...extra.filter((m) => !known.has(m.id)).slice(0, 4).map(modelRow));
    const paired = !!readSecret(storage, 'asom');
    needLine.textContent = installed.size
      ? 'Ready: choose ASOM above and pick the model in its list. To add another, open ASOM > Models.'
      : paired
        ? 'To get one: open ASOM > Models on this phone and download it there (ASOM does the download; Runout never downloads model files). Then choose ASOM above and pick it.'
        : 'To get one you need ASOM on this phone, paired with Runout. ASOM downloads the model (Runout never downloads model files); then choose ASOM above and pick it. Not paired yet.';
  };
  const modelsTip = tip('These run on the phone itself, so nothing is sent anywhere. Bigger models talk better but need more memory and battery. The list is ASOM’s catalogue for phones.', 'models for this phone');
  const modelsSection = h('div', { class: 'st-row', 'data-part': 'models' },
    h('div', { class: 'st-label' }, 'Models for this phone', modelsTip.key), modelsTip.note, modelRows, needLine);

  // ── ASOM ──
  {
    const statusLine = h('div', { class: 'st-text', role: 'status', 'aria-live': 'polite' });
    const modelsHost = h('div', { class: 'st-row' });
    const token = capField({ label: 'ASOM pairing token', type: 'password', placeholder: 'Pairing token', saved: () => !!readSecret(storage, 'asom') });
    const note = resultNote();
    const make = () => asomProvider({ getToken: () => readSecret(storage, 'asom'), model: cfg.asom.model, http, port: cfg.asom.port });
    const saveToken = () => { const v = token.input.value.trim(); if (!v) return; saveSecret(storage, 'asom', v); token.clear(); reload(); paint(); refresh(); };
    token.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveToken(); });

    async function refresh() {
      statusLine.textContent = 'Looking for ASOM on this phone…';
      modelsHost.replaceChildren();
      const st = await make().status();
      installed = new Set((st.bouquet || []).filter((m) => m.installed).map((m) => m.id));
      for (const m of st.models || []) if (m.local) installed.add(m.id);
      extra = (st.bouquet || []).map((m) => ({ id: m.id, sizeBytes: m.sizeBytes, ramBytes: m.minRamBytes, licence: m.licence }));
      paintModels();
      if (!st.running) { statusLine.textContent = 'ASOM is not running on this phone. Open ASOM and start it, then tap Look again. Until then, the stations use their own words.'; return; }
      if (st.error) { statusLine.textContent = st.kind === 'not_paired' || st.kind === 'no_key' ? 'ASOM is running, but Runout is not paired with it yet.' : st.error; return; }
      statusLine.textContent = `ASOM is running. ${st.models.length} model${st.models.length === 1 ? '' : 's'} ready.`;
      if (st.models.length) {
        const pick = seg('ASOM model', st.models.slice(0, 8).map((m) => ({ value: m.id, label: m.id, sub: m.local ? 'on phone' : (m.ownedBy || '').split(',')[0] })), () => cfg.asom.model, (v) => { saveStationSetting(storage, 'asom.model', v); reload(); paint(); });
        pick.el.classList.add('dense');
        modelsHost.append(labelled('Model', 'The models ASOM can run now. "on phone" runs on this phone; any other runs at that provider, with the key you gave ASOM, and ASOM’s ledger shows it.', pick.el));
      }
    }
    const test = async () => {
      if (!cfg.asom.model) { note.show(false, 'Pick a model first.'); return; }
      note.show(null, `Asking ${cfg.asom.model} through ASOM…`);
      const r = await make().test();
      note.show(r.ok, r.message);
    };
    const forgetBtn = button('Forget token', async () => {
      if (!readSecret(storage, 'asom')) return;
      if (!(await ask('Forget the ASOM pairing token? Runout stops using ASOM’s models until it is paired again.', 'Forget token'))) return;
      saveSecret(storage, 'asom', ''); reload(); paint(); refresh();
    }, 'danger');
    panels.asom = {
      el: h('div', { class: 'st-row st-panel' },
        statusLine,
        labelled('Pairing token', 'ASOM serves its models only to apps paired with it. Paste the token ASOM gave Runout. It is kept on this phone and sent only to ASOM, on this phone.', h('div', { class: 'st-hexrow' }, token.el, button('Save', saveToken, '', 'keep'))),
        modelsHost,
        h('div', { class: 'st-btns' }, button('Look again', () => { refresh(); }, '', 'find'), button('Test', test, 'primary', 'find'), forgetBtn),
        note.el),
      paint() { forgetBtn.disabled = !readSecret(storage, 'asom'); token.input.placeholder = readSecret(storage, 'asom') ? 'Token saved' : 'Pairing token'; token.settle(); },
      refresh,
    };
  }

  // ── the city (You City; You uses it for the weather too) ──
  const cityField = capField({ label: 'Your city', placeholder: 'Like Lisbon' });
  const cityLine = h('div', { class: 'st-hint' });
  const cityNote = resultNote();
  const saveLoc = (loc) => { try { if (!loc) storage.removeItem(LOCATION_STORE); else storage.setItem(LOCATION_STORE, JSON.stringify({ lat: loc.lat, lon: loc.lon, label: loc.label || '' })); } catch { /* */ } reload(); paint(); };
  const findCity = async () => {
    const q = cityField.input.value.trim();
    if (!q) return;
    cityNote.show(null, 'Looking it up…');
    try {
      const loc = await geocode(q);
      if (!loc) { cityNote.show(false, `No place called "${q.slice(0, 40)}" was found.`); return; }
      saveLoc(loc); cityField.clear(); cityNote.show(true, `Set to ${loc.label}.`);
    } catch { cityNote.show(false, 'Could not look the city up. Check the internet and try again.'); }
  };
  cityField.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') findCity(); });
  const fromPhone = (quiet = false) => new Promise((resolve) => {
    const g = geo && geo.geolocation;
    if (!g || typeof g.getCurrentPosition !== 'function') { if (!quiet) cityNote.show(false, 'This phone did not offer its location. Type your city instead.'); return resolve(false); }
    if (!quiet) cityNote.show(null, 'Asking this phone where it is…');
    g.getCurrentPosition((pos) => {
      const lat = Math.round(pos.coords.latitude * 10) / 10, lon = Math.round(pos.coords.longitude * 10) / 10;   // city level only (~11 km)
      saveLoc({ lat, lon, label: '' });
      if (!quiet) cityNote.show(true, 'Set from this phone’s location (to about 10 km). Type the city name too, so the hosts can say it.');
      resolve(true);
    }, () => { if (!quiet) cityNote.show(false, 'The location was not shared. Type your city instead.'); resolve(false); }, { enableHighAccuracy: false, maximumAge: 30 * 60 * 1000, timeout: 15000 });
  });
  const removeCity = button('Remove city', async () => {
    if (!cfg.location) return;
    if (!(await ask('Remove your city? You City needs it to play.', 'Remove city'))) return;
    saveLoc(null); cityNote.show(true, 'City removed.');
  }, 'danger');
  const cityRow = h('div', { class: 'st-row' },
    labelled('Your city', 'You City talks about this city: its weather today, sunrise and sunset, the day there. You uses it for the weather. The weather comes from Open-Meteo (free, no account); only the city, to about 10 km, is sent.',
      h('div', { class: 'st-hexrow' }, cityField.el, button('Find', findCity, '', 'find'))),
    cityLine,
    h('div', { class: 'st-btns' }, button('Use this phone’s location', () => { fromPhone(false); }, '', 'keep'), removeCity),
    cityNote.el);
  // Default from the phone's location, but only when the listener has already allowed it: never a prompt the listener did not ask for.
  try {
    if (!cfg.location && geo && geo.permissions && typeof geo.permissions.query === 'function') {
      geo.permissions.query({ name: 'geolocation' }).then((p) => { if (p && p.state === 'granted') fromPhone(true); }, () => {});
    }
  } catch { /* no permissions API */ }

  // ── getting a call (src/radio/call): off by default ──
  const callMe = sw('The station may call me',
    'Now and then, at most once an hour and never in the first ten minutes of a show, You or You City rings you inside the app with one short question. Answer and your words go on air; Decline and the music carries on. It never rings while Runout is in the background or while you are on a phone call, and it sends no notifications. Your recorded answer stays on this phone and is deleted once the show has played it.',
    () => cfg.callMe, (v) => { saveStationSetting(storage, 'callMe', !!v); reload(); });
  callMe.button.dataset.part = 'call-me';

  const panelHost = h('div', { class: 'st-row' });
  const el = h('div', { class: 'st-row st-stations', 'data-part': 'stations' },
    h('div', { class: 'st-label st-sec' }, 'You and You City'),
    h('div', { class: 'st-text' }, 'Two stations made of your own songs, with hosts talking in between: You is about you and your day, You City about your city.'),
    choiceRow, words, offHint, panelHost, cityRow, modelsSection, callMe.el);
  let shown = null;

  function paint() {
    reload();
    choice.paint();
    words.textContent = WRITER_WORDS[cfg.provider] || WRITER_WORDS.off;
    offHint.hidden = cfg.provider !== 'off';
    const p = panels[cfg.provider] || null;
    if (shown !== cfg.provider) {
      panelHost.replaceChildren(...(p ? [p.el] : []));
      if (cfg.provider === 'asom' && p) p.refresh();
      shown = cfg.provider;
    }
    for (const x of Object.values(panels)) x.paint();
    callMe.paint();
    removeCity.disabled = !cfg.location; removeCity.hidden = !cfg.location;   // nothing to remove until a city is set: no dormant key to read past
    cityLine.textContent = cfg.location ? (cfg.location.label ? `City: ${cfg.location.label}` : `Near ${cfg.location.lat}, ${cfg.location.lon} (from this phone)`) : 'No city yet.';
    paintModels();
  }
  paint();
  host.append(el);
  return { el, paint, provider: () => providerFromSettings(cfg, { readSecret: (n) => readSecret(storage, n), http, loadSdk }) };
}
