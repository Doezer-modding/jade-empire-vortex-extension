# Jade Empire: Special Edition for Vortex

Version 0.1.0, GOG only. In Vortex, installing, deploying, the texture swap and purging have
been run with two face retextures and one outfit mod. Nothing has been checked in game.

- Installs mod files into `override/`, `movies/` or the game folder.
- The game prefers its own `.txb` textures to a mod's `.tga`. On deploy the matching `.txb` is
  moved to `txb-set-aside/`; purging or removing the mod puts it back.
- When an archive holds several versions of the same files, asks which one you want.
- Warns when a mod replaces a non-English dialogue file or `d3d9.dll`.

Test: `node tests/test.js`
