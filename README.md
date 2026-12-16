# Jade Empire: Special Edition for Vortex

Version 1.1.0, GOG only. With 1.0.x, in Vortex, installing, deploying, the texture swap and purging have
been run with two face retextures and one outfit mod. Nothing has been checked in game.

- Installs mod files into `override/`, `movies/` or the game folder.
- The game prefers its own `.txb` textures to a mod's `.tga`. On deploy the matching `.txb` is
  moved to `txb-set-aside/`; purging or removing the mod puts it back.
- "Mod conflicts" page: optional merging of `.2da` tables (off by default), a choice per
  clashing value, and which mod wins a shared texture. While merging is on, Vortex's own
  `.2da` conflict warnings are hidden (restart Vortex after changing it).
- When an archive holds several versions of the same files, asks which one you want.
- "Assistant" page (prototype): ask an AI model about crashes and mod conflicts with your own API key.
  It sends your mod list and, for some analyses, the end of `vortex.log` and `Logs/d3d.log`, only when
  you click, and shows the request first.
- Warns when a mod replaces a non-English dialogue file or `d3d9.dll`.

Tests: `node tests/test.js` and `node tests/test_merge.js`

Game imagery belongs to its respective owners.
