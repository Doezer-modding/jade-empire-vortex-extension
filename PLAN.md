# Jade Empire: Vortex extension plan

Researched 2026-12-11, before the first run in Vortex. See the README for what has been tested.

## Facts

| Fact | Value | How known |
|---|---|---|
| Nexus domain / game id | `jadeempire` / 323, 113 mods, 197,800 downloads | Nexus public API |
| Existing support | none: `supportsVortex: false`, no "Jade" site extension | Nexus public API |
| GOG id | 1207659237 | `goggame-1207659237.info` |
| Steam id | not verified | check before adding |
| Executable | `JadeEmpire.exe` (GOG task runs it as admin) | same file |
| `override/` | flat, 3181 files that ship with the game | local install |
| Already in the root | a `d3d9.dll` (shipped with the game) | local install |
| Local game language | French | `goggame-*.info` |

## Mod shapes (from the mod pages; archive contents not seen yet)

| Shape | Goes to | Examples (mod id) |
|---|---|---|
| Loose `.tga .txi .2da .gui` etc. | `override/` | 16, 49, 82 |
| Cutscenes `.bik` + load screens | `movies/` + `override/` | 74 |
| `dialog.tlk` | game root | 55 |
| ENB files, possibly a `d3d9.dll` | game root | 11 |
| Variant folders plus "original files" | user picks | 21 |
| Texmod fonts, save editor, batch tools | not installable | 82 (fonts), 18, 62 |

## Design

One install target (game root); the installer places each file in `override/`, `movies/`
or the root. No mod types. Vortex should back up overwritten game files; verify this in-app.

## Steps

1. **0.1** Game registration and installer, with offline tests on real archives.
2. **0.2** The Jade-specific value:
   - A `.txb` beats a `.tga` of the same name, so a retexture silently does nothing.
     Set the `.txb` aside on deploy and restore it on purge.
   - Warn before a mod replaces `dialog.tlk` in a non-English install.
   - Warn when a mod replaces the shipped `d3d9.dll`.
3. **0.3** Choice dialog for variant packs, then test in Vortex and publish.

Not planned: Texmod, `.2da` merging, save editing.
