# Bundled Pandoc gloss filters

These files are adapted copies of the upstream filters, kept locally so Joplin Scholar users do not have to install them separately.

- `pandoc-glossify.lua`: [pandoc-glossify](https://github.com/tzakharko/pandoc-glossify), commit `66af737a61012b0d9ec4b2e86d63380e458e6e43`, copyright Taras Zakharko, Apache License 2.0. See `GLOSSIFY-LICENSE.txt`.
- `pandoc-ling.lua`: [pandoc-ling](https://github.com/cysouw/pandoc-ling), commit `4f416e600f693f1402bdcd1d1cfedbe693df1c61`. The source file retains its original copyright and permission notice; see `LING-LICENSE.txt` for the upstream repository license.

Scholar adapts the filters to share a sequence of example numbers, adds PDF link targets, checks unsupported combinations, and routes grammatical abbreviations through Scholar's small-cap font fallback. The glossify parser also corrects a subexample letter range. See the source for the changes.
