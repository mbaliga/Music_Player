/* The Pocket tape: the label the owner's portable-player widget shows (spec: "cassette label is tan with an orange/red/white vertical stripe band
   and a handwritten playlist name, no stereo/arrow/dolby text"). An inky black shell, a tan label, a band of three upright stripes down the
   right of the label, the name in the pen the person picks. No printed words at all. New tapes start in it (mixtape.js NEW_TAPE_STYLE_ID). Named generically: no brand word is printed or used as a name (cassette-styles.test);
   every other look stays one tap away in the editor's Style tab. Registered after the owner's 37, so their order is unchanged. */
import { Cassette } from './core.js';
(function () {
  'use strict';
  var C = Cassette, h = C.helpers;
  C.registerStyle({
    id: 'pocket', name: 'Pocket', kind: 'Flat', note: 'Tan label, stripe band', gloss: 0.35, badge: 'letter', screw: 'silver',
    slots: { body: '#151417', panel: '#C9A877', accent: '#E8692A', paper: '#E9DABD', ink: '#2A221C', rule: '#8C7656', window: '#1A1A1C', glass: '#E9DABD' },
    editable: ['body', 'panel', 'paper', 'ink'],
    // the stripe band: orange, red, white, upright, down the right of the label (under the paper strip and the window)
    deco: function () { return h.rect(646, 34, 30, 333, '#EE7F2A') + h.rect(676, 34, 30, 333, '#D7352B') + h.rect(706, 34, 26, 333, '#F5F0E4'); }
  });
})();
