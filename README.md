# ShredGnar

A stylised, lightly cel-shaded snowboarding game that runs in the browser. Four resorts, deep carved tracks, a lot of flying snow.

**Play it:** https://bedinski.github.io/ShredGnar/

| | |
|---|---|
| ![Bluebird Basin: a heelside carve throwing a wall of snow](docs/bluebird.jpg) Bluebird Basin | ![Yukimori: slashing powder beside the birches](docs/yukimori.jpg) Yukimori |
| ![Col du Loup: a toeside turn at sunset](docs/colduloup.jpg) Col du Loup | ![Revontuli Park: night riding under the aurora](docs/revontuli.jpg) Revontuli Park |

## The yeti

![The yeti slapping hands with a rider going past](docs/yeti.jpg)

A snow yeti lives on every run. He waves you in, bursts out of drifts, dances beside the jumps, slides down next to you on his belly, throws snowballs and waits for you at the finish.

- **Ride close past him** for a high five, or do it in the air for a flying five.
- **Ride straight into him** and you bounce off his belly into the air.
- **Jump right over him**, or **dodge his snowballs**, for extra points.

## Controls

| | Ground | Air |
|---|---|---|
| **A / D** or arrows | carve | spin |
| **W / S** or arrows | tuck / brake | |
| **Space** | hold to load, release to pop | |
| **Q** | | back flip, or front flip with **W** |
| **E** | | hold to grab, a new one each press |
| **Shift** | spend flow on speed | |
| **R** (hold), **M**, **F**, **Esc** | restart, mute, full screen, pause | |

Everything you need mid-run is under your left hand. Flips only start when there is time to land them, and a spin squares itself up before you touch down.

On a phone or tablet, your left thumb steers from anywhere on the left (push up to tuck, down to brake) and your right thumb has **Pop**, **Grab** and **Boost**, which becomes **Flip** in the air. It plays upright or sideways; Add to Home Screen gives you the whole screen.

A gamepad works from the menu on: left stick to carve and spin, **A** to load and pop, **B** to flip (stick up for a front flip), **X Y LB** to grab, **LT / RT** to brake and boost.

On a computer the picture is drawn at the monitor's own resolution, up to 4K. If the graphics chip can't keep up, the game lowers its internal resolution by itself.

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
- **Trees and rocks** all sit in one data texture and are drawn in a handful of batches, picked by 32 m tile and distance (`src/world/scatter.js`).
- **The rider** is sculpted from distance fields at load and posed every frame with IK from the physics state (`src/rider/`).
- **The yeti** is sculpted the same way (`src/yeti/mesh.js`), with his face drawn in the shader so it can change with his mood. What he does and where he turns up is in `src/yeti/yeti.js`.
- **Resorts** are data: slope profile, line, features and light (`src/world/resorts.js`).

Built with [three.js](https://threejs.org) and Vite. Apart from the app icon, the game ships no image, model or audio files: everything is generated.
