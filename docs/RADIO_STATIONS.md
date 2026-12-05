# The six canned stations: identity

The owner delegated the names, voices and personalities (2026-12). Everything is fictional. Names are original and **genre-neutral** (the songs
are the listener's, so a name must not promise "rock" or "soul"), carry **no dial number or call sign** (the dial is a separate field), and
are not claimed to be cleared: **no web search was made**, so this is a best-effort avoidance of real brands, not a trademark clearance.
Station ids and file names are unchanged so saved favourites and history keep working.

| Id (unchanged) | Was | Now | Tagline | Dial | Leads and the sound |
|---|---|---|---|---|---|
| `kilo-hertz-rock-102-7` | Kilo-Hertz Rock 102.7 | **Rattletrap Radio** | Loud enough to count as a hobby. | 102.7 | Big Danny Sparks (booming, fast) and Kat Mulroney (dry, quick); the traffic "helicopter" is the Rattle-Copter; the name is the truck out back |
| `meridian-91-5` | Meridian 91.5 | **Lamplight** | The art of listening, after dark. | 91.5 | Odette Marsh (warm, low, unhurried) and Teodor Linn (velvet, dry); the lamp is on, the kettle is on |
| `pirate-1400` | Pirate 1400 | **Salt & Static** | Unlicensed, unanchored, unbothered. | 1400 | Captain Rosalind "Red Ros" Marrow (theatrical, Irish) with a fretful first mate and a gravelly Mother Grumm; "Salt and Static" on air |
| `static-city-98-1` | Static City 98.1 | **Small Hours** | The frequency between the frequencies. | 98.1 | Dell Varga (gravelly, confiding) and Marguerite Okafor (deadpan); the night desk, the theatre, the callers who should not be awake |
| `sunbelt-soul-1060` | Sunbelt Soul 1060 AM | **Gold Pin Radio** | Slow it down. We'll wait for you. | 1060 | Cornelius "Velvet" Gentry (deep, slow) and Aunt Odessa (brassy); broadcast from above Gold Pin Lanes (the bowling alley) |
| `tape-hiss-fm` | Tape Hiss FM | **Nine Watts** | Nine watts of whatever this is. | 88.3 | Wren Castellano (deadpan) and Dez Pryor (eager); a basement college station on nine watts |

Scripts: every on-air mention of the old names was replaced (including the sung / chanted ones: "Rattle! Trap! Rock!", "Salt and Static", the
"truck out back" station id); `test/radio-canned/identity.test.mjs` fails if an old name reappears.

## Voices

Each host keeps the existing voice hints (`genderHint`, `ageHint`, `accent`, `style`, `rate`, `pitch`). The rate / pitch hints were spread so that
any two people in one station are at least 0.09 apart (rate and pitch combined), and the leads of different stations at least 0.07, which holds
when the phone has only ONE voice: `src/radio/canned/voices.js` then tells the people apart by pitch and pace alone (and with no English voice at
all it uses the engine default the same way). `identity.test.mjs` checks the hint ranges (0.8 - 1.3), the spacing, and that
`assignHostVoices` yields a distinct voice for every host with zero and with one system voice.

The dial and search read names from the pack JSON; after a rename run `node scripts/stations-index.mjs`.
