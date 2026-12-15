# Director Stage

A real-time, low-latency **30 × 30 × 14 ft** clay film-directing sandbox and pre-visualization workbench built with Vite, React, TypeScript, and Three.js.

## Features

- **Synchronized Dual Viewport (Single `WebGLRenderer`, 0-frame lag):**
  - **Left — Stage Diorama:** Matte clay 30×30 ft room with auto-cutaway walls, 1ft/5ft floor tape grid, 3D camera rig + live FOV frustum & translucent focus-plane slice, layable dolly rails, aim reticle, and 1 draggable Key Light C-stand.
  - **Right — Always-On Cinema Monitor:** Enclosed studio walls, diorama gizmos hidden, calibrated **Full Frame (36×24mm)** & **Super35 (24.89×18.66mm)** gates, swappable prime lenses (`18 / 24 / 35 / 50 / 85 / 135mm`) + continuous Zoom (`14–200mm`), aspect mattes (`2.39:1`, `1.85:1`, `16:9`, `4:3`), physically calibrated **Circle-of-Confusion Depth of Field** (`T1.4–T16`), **Click-in-Monitor to Rack Focus**, and **Focus Peaking**.
- **Framing & Rig Presets:**
  - Subject framing presets (`CU`, `MS`, `WS`, `OTS`, `Low`, `Bird's Eye`) with live **Lock Subject** tracking.
  - Rig modes: `Tripod`, `Orbit`, `Dolly Track` (curved Catmull-Rom floor rail), `Crane / Jib`, plus additive `Handheld` micro-sway.
- **DAW-Style Multi-Pass Automation (`OFF / READ / TOUCH / WRITE`):**
  - Looping shot timeline (`5s / 10s / 20s / 30s`, 24fps timecode) for Camera Rig & Lens lanes with live Dolly Fader, overdubbing, Touch crossfade release, Gaussian `Smooth`, and `Clear Lane`.
- **0ms Procedural Clay Set Dressing:**
  - One-click randomized low-poly props (`Table`, `Chair`, `Sofa`, `Potted Plant`, `Floor Lamp`, `Bookshelf`, `Wall Flat`, `Doorway Flat`, `Apple Box`, `Column`) and minimal Standing/Sitting clay actors with clear eyeline nose indicators.
- **Editable 3D Take Export (`.glb` + Blender `.py`):**
  - **1-Click `.glb`:** Exports the full 30×30 room, every actor and prop as separate movable named meshes, `KeyLight_01`, and the animated `CinemaCamera` (`Take_Camera_Move`), automatically converted from feet → meters (`× 0.3048`).
  - **1-Click Blender `.py`:** Imports the `.glb`, configures scene FPS/resolution/sensor width, enables physical DoF, and binds exact keyframes for animated `lens`, `dof.focus_distance`, and `dof.aperture_fstop`.
  - Plus debounced `localStorage` auto-save, `.director.json` save/load, and 1-click `.png` monitor still capture.

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

```bash
npm test      # Run Vitest unit & export suites
npm run build # TypeScript type-check & production Vite build
```

## Stage Controls

- **Left-Drag:** Move Camera Rig, Aim Target, Actors, Props, Key Light, or Dolly Pins across the floor
- **Shift + Drag:** Adjust vertical height (pedestal / aim elevation / light height)
- **Right-Drag (or Space + Drag):** Orbit diorama view
- **Middle-Drag:** Pan diorama view • **Scroll:** Zoom diorama view
- **Q / E:** Rotate selected actor or prop • **R:** Toggle selected actor Standing / Sitting
- **Cmd/Ctrl + D:** Duplicate selected • **Backspace / Delete:** Remove selected
- **Space:** Play / Pause timeline
- **Click Focus (Right Monitor):** Click any surface in the cinema monitor to rack focus directly to it
