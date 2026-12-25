// A small stand-in DOM for the Stations settings test: what src/settings/controls.js and src/radio/cloud/settings-ui.js use, no more.
class Node0 { constructor() { this.parentNode = null; this.children = []; } }
class Text extends Node0 { constructor(t) { super(); this.nodeType = 3; this._text = String(t); } get textContent() { return this._text; } all() { return []; } }
class El extends Node0 {
  constructor(tag, doc) {
    super(); this.nodeType = 1; this.tagName = tag.toUpperCase(); this.doc = doc; this.attrs = {}; this.listeners = {}; this.value = ''; this.tabIndex = 0; this.disabled = false;
    const self = this;
    this.dataset = new Proxy({}, { get: (_, k) => self.attrs['data-' + k], set: (_, k, v) => { self.attrs['data-' + k] = String(v); return true; } });
  }
  get className() { return this.attrs.class || ''; } set className(v) { this.attrs.class = String(v); }
  get classList() { const self = this; return { contains: (c) => self.className.split(/\s+/).includes(c), remove: (c) => { self.className = self.className.split(/\s+/).filter((x) => x && x !== c).join(' '); }, toggle: (c, on) => { const has = self.className.split(/\s+/).includes(c); const want = on === undefined ? !has : !!on; if (want && !has) self.className = `${self.className} ${c}`.trim(); else if (!want && has) self.className = self.className.split(/\s+/).filter((x) => x && x !== c).join(' '); return want; }, add: (c) => { if (!self.className.split(/\s+/).includes(c)) self.className = `${self.className} ${c}`.trim(); } }; }
  get hidden() { return 'hidden' in this.attrs; } set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  get id() { return this.attrs.id || ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'value') this.value = String(v); } getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; } removeAttribute(k) { delete this.attrs[k]; }
  _adopt(n) { if (typeof n === 'string') n = new Text(n); if (n.parentNode) n.parentNode.children.splice(n.parentNode.children.indexOf(n), 1); n.parentNode = this; return n; }
  append(...ks) { for (const k of ks) this.children.push(this._adopt(k)); }
  prepend(...ks) { this.children.unshift(...ks.map((k) => this._adopt(k))); }
  after(...ks) { const p = this.parentNode; const i = p.children.indexOf(this); const ns = ks.map((k) => p._adopt(k)); p.children.splice(p.children.indexOf(this) + 1, 0, ...ns); void i; }
  replaceChildren(...ks) { for (const c of this.children) c.parentNode = null; this.children = []; this.append(...ks); }
  remove() { if (this.parentNode) { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } }
  set textContent(v) { this.replaceChildren(String(v)); } get textContent() { return this.children.map((c) => c.textContent).join(''); }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  dispatch(t, ev = {}) { const e = { type: t, target: this, key: ev.key, preventDefault() {}, stopPropagation() {}, ...ev }; for (const f of this.listeners[t] || []) f(e); }
  click() { this.dispatch('click'); }
  focus() { this.doc.activeElement = this; }
  all() { return this.children.flatMap((c) => (c.nodeType === 1 ? [c, ...c.all()] : [])); }
  /** find(fn) / text matching helpers for the tests */
  find(fn) { return this.all().find(fn) || null; }
  /** '.class' selectors only (what page.js asks for) */
  querySelector(sel) { const c = String(sel).replace(/^\./, ''); return this.find((e) => e.classList.contains(c)); }
  findAll(fn) { return this.all().filter(fn); }
}
export function installDom() {
  const doc = { activeElement: null, createElement: (t) => new El(t, doc), createElementNS: (_, t) => new El(t, doc), createTextNode: (t) => new Text(t) };
  globalThis.document = doc;
  return { doc, host: new El('div', doc), uninstall: () => { delete globalThis.document; } };
}
export const byText = (root, tag, text) => root.find((e) => e.tagName === tag.toUpperCase() && e.textContent.trim() === text);
export const byLabel = (root, label) => root.find((e) => e.getAttribute('aria-label') === label);
export const flush = () => new Promise((r) => setTimeout(r, 0));
