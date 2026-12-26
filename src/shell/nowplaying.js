// nowplaying.js — which source the mini bar describes, and whether to show it. Pure.
import { HOME_OF } from './sections.js';

/**
 * sources = { radio, mixtape, album } each null or { title, sub, playing?, canNext?, canPrev? }. Only one source can own the engine at a time; if several report
 * playing (a radio session and a stale album record), radio wins, then mixtape, then album.
 * -> { source, home, title, sub, playing, canNext, canPrev } | null
 */
export function pickNowPlaying(sources) {
  for (const source of ['radio', 'mixtape', 'album']) {
    const s = sources && sources[source];
    if (s && s.title) return { source, home: HOME_OF[source], title: String(s.title), sub: s.sub ? String(s.sub) : '', playing: s.playing !== false, canNext: !!s.canNext, canPrev: !!s.canPrev, provenance: s.provenance === 'cloud' ? 'cloud' : 'native' };
  }
  return null;
}

/** The bar shows while something plays and you are NOT already on that source's player: another section, or the source's own section
 *  while a browse view covers its player (`browsingOver`: the records carousel, card file, grid or list over the turntable, R2-04). */
export function miniBarVisible(np, currentSection, browsingOver = false) { return !!np && (np.home !== currentSection || !!browsingOver); }
