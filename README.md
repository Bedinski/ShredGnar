# ShredGnar

A stylised, lightly cel-shaded snowboarding game that runs in the browser. Four resorts, deep carved tracks, a lot of flying snow.

**Play it:** https://bedinski.github.io/ShredGnar/

## Controls

| | Ground | Air |
|---|---|---|
| **A / D** or arrows | carve | spin |
| **W / S** or arrows | tuck / brake | front flip / back flip |
| **Space** | hold to load, release to pop | |
| **J K L U I O P** | | grabs |
| **Shift** | spend flow on speed | |
| **R**, **M**, **Esc** | restart, mute, pause | |

Gamepads and touch work too.

## Running it locally

```
npm install
npm run dev      # http://localhost:5199
npm run build    # one self-contained dist/index.html
```

## How it works

- **The hill** is one height field written by a fragment shader (`src/world/terrain.js`) and read back for physics, so what you ride is exactly what you see.
- **Tracks** are drawn into a scrolling deformation map (`src/world/trails.js`). The snow mesh displaces from it and marches it toward the sun for shadows (`src/world/snow.js`).
- **Spray** is a curtain mesh peeled off the board's edge plus powder, crumbs and glitter, all animated in closed form on the GPU (`src/fx/spray.js`).
- **The rider** is sculpted from distance fields at load and posed every frame with IK from the physics state (`src/rider/`).
- **Resorts** are data: slope profile, line, features and light (`src/world/resorts.js`).

Built with [three.js](https://threejs.org) and Vite. No image, model or audio files: everything is generated.
