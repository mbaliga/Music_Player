# Bundled fonts (offline)

Latin subsets (Basic Latin + Latin-1 + common punctuation), WOFF2, from the google/fonts repository.

| File | Family | Licence | Size |
|---|---|---|---|
| Caveat.woff2 | Caveat (pinned wght 600) | SIL OFL 1.1 (OFL-Caveat.txt) | ~50 KB |
| PatrickHand.woff2 | Patrick Hand | SIL OFL 1.1 (OFL-PatrickHand.txt) | ~30 KB |
| PermanentMarker.woff2 | Permanent Marker | Apache 2.0 (LICENSE-Apache-PermanentMarker.txt) | ~28 KB |
| SpecialElite.woff2 | Special Elite | Apache 2.0 (LICENSE-Apache-SpecialElite.txt) | ~52 KB |
| Archivo.woff2 | Archivo (variable, wght 100-900), Hyle's UI sans | SIL OFL 1.1 (OFL-Archivo.txt) | ~35 KB |
| JetBrainsMono.woff2 | JetBrains Mono (variable, wght 400-700), Hyle's data voice | SIL OFL 1.1 (OFL-JetBrainsMono.txt) | ~31 KB |

The pen fonts are declared in src/cassette/cassette.css; Archivo and JetBrains Mono in src/hyle/hyle.css (the Hyle type tokens, font.family.sans / mono). Nothing is fetched at runtime.
