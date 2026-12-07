# AI in hardware engineering · the demos · Alexander Heemels

The demo slides from the talk *Engineering, in the age of AI* by Alexander Heemels (December 2026). The slides and everything on them were made with AI: an interactive graph, a 3D assembly from official Thorlabs CAD, the assembly manual and an alignment animation rendered in Blender.

**Open the slides:** the GitHub Pages site of this repository (it opens `slides/ai4hw-demos.html`).

## Keys

| Key | Action |
|---|---|
| → ↓ Space PageDown | Next slide |
| ← ↑ Shift+Space PageUp | Previous slide |
| Home / End | First / last slide |
| `f` | Full screen |

On the graph slide, drag the slider. On the 3D assembly slide, drag to turn, scroll to zoom, and use the step buttons (or ← / → while the view has focus) to take it apart and put it back.

## Run it locally

Everything is in this folder, nothing to install and no internet needed. In a terminal, in this folder:

```bash
python3 -m http.server 8770
```

Then open <http://localhost:8770/slides/ai4hw-demos.html>. On Windows you can also double-click `Start presentation.bat`.

## What's in here

- `slides/ai4hw-demos.html`: the deck. `slides/` holds its scripts, styles, media and the 3D viewer (`slides/assemblies/`); `assets/` holds the fonts and the light engine.
- `slides/vendor/three/`: three.js r170 (MIT licence, see its `LICENSE`).
- The 3D models are built from Thorlabs' official STEP files.

## Editing

This repository is the whole project: edit `slides/ai4hw-demos.html` (and the scripts and styles next to it) here, check it with the local server above, then commit and push. GitHub Pages republishes `main` within a minute.
