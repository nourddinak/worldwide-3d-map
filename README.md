<div align="center">

# Worldwide 3D map

**The whole planet in your browser, with real buildings, trees, streets and mountains in 3D. The 3D world is built from open data, and you need no account or key.**

### [Open the live map](https://nourddinak.github.io/worldwide-3d-map/)

[![Live map](https://img.shields.io/badge/live_map-open-2f7bff?logo=googleearth&logoColor=white)](https://nourddinak.github.io/worldwide-3d-map/)
[![CI](https://github.com/nourddinak/worldwide-3d-map/actions/workflows/ci.yml/badge.svg)](https://github.com/nourddinak/worldwide-3d-map/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-2ea44f)](LICENSE)
[![Pull requests welcome](https://img.shields.io/badge/pull_requests-welcome-2ea44f)](CONTRIBUTING.md)
![Node 22.18+](https://img.shields.io/badge/node-22.18+-5fa04e?logo=nodedotjs&logoColor=white)

![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-087ea4?logo=react&logoColor=white)
![MapLibre GL](https://img.shields.io/badge/MapLibre_GL-6-396cb2?logo=maplibre&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-0.188-000000?logo=threedotjs&logoColor=white)
![Vite 8](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=white)

[![Accessibility 100](https://img.shields.io/badge/accessibility-100-0cce6b?logo=lighthouse&logoColor=white)](#lighthouse)
[![Best practices 100](https://img.shields.io/badge/best_practices-100-0cce6b?logo=lighthouse&logoColor=white)](#lighthouse)
[![SEO 100](https://img.shields.io/badge/SEO-100-0cce6b?logo=lighthouse&logoColor=white)](#lighthouse)

![Paris in 3D, with roofs, trees, streets and the river](docs/paris.jpg)

</div>

| Standard | Starlight |
|---|---|
| ![New York by day](docs/new-york-day.jpg) | ![The same view at night, with lit windows](docs/new-york-starlight.jpg) |

<sub>Pictures: map data © OpenStreetMap contributors, OpenFreeMap, OpenMapTiles, Overture Maps, GlobalBuildingAtlas (TU Munich), Meta, Mapterhorn, Copernicus.</sub>

**Contents:** [Quick start](#quick-start) · [Features](#features) · [Real or estimated](#what-is-real-and-what-is-estimated) · [Data sources](#data-sources) · [Settings](#settings) · [How it works](#how-it-works) · [Lighthouse](#lighthouse) · [Putting it online](#putting-it-online) · [Contributing](#contributing) · [Licence](#licence)

## Quick start

You need [Node.js](https://nodejs.org) 22.18 or newer.

```sh
git clone https://github.com/nourddinak/worldwide-3d-map.git
cd worldwide-3d-map
npm install
npm run dev
```

Open http://localhost:5173 and fly somewhere.

| Command | What it does |
|---|---|
| `npm run dev` | Runs the app while you work on it |
| `npm test` | Runs the checks |
| `npm run build` | Checks the types and writes the finished site to `dist` |
| `npm run preview` | Shows the finished site on your computer |

## Features

- **Buildings everywhere.** Mapped footprints first, then buildings found in satellite pictures, with roofs, windows, balconies and shops that fit the region
- **Lifelike ground.** Streets with lanes, pavements, crossings and roundabouts, sports courts, parked cars, beaches and a sea with waves
- **Trees and mountains.** Trees where satellites measured them, and terrain for the whole Earth
- **Six looks.** Standard, Satellite, Hybrid, Dark, Night with lit windows, and Starlight
- **Your own things.** Tap a building to see its size and height, or replace it with your own GLB model. Add markers and models anywhere
- **Studio.** Change every colour, the sun, buildings, camera and overlays, then save the look or share it as a file
- **Search, landmarks nearby, weather, find me, and a heatmap** of busy places
- **Private.** What you make stays in your browser, and Settings has a backup button. Search text and the places you look at go to the services listed below, because that is where the map comes from

| Streets and roundabouts | Mountains |
|---|---|
| ![A roundabout with its island, crossings and the streets that lead to it](docs/roundabout.jpg) | ![Zermatt and the mountains around it](docs/zermatt.jpg) |

<details>
<summary><b>Keyboard shortcuts</b></summary>

| Key | Action | Key | Action |
|---|---|---|---|
| `1`–`6` | Looks | `L` | Layers |
| `/` | Search | `C` | Studio |
| `T` | 2D or 3D | `M` | Models |
| `N` | North up | `H` | Heatmap |
| `R` | Reset the view | `G` | Find me |
| `Esc` | Close | | |

</details>

## What is real and what is estimated

Nobody has measured every window on Earth. This is what you can trust:

| | Real | Estimated |
|---|---|---|
| Buildings | Footprints mapped by people, or found in satellite pictures where nobody mapped them | Single houses in areas both sources missed: a satellite map of roofs says where, the exact outlines are made up (the building's card says so) |
| Heights | Mapped, or measured from space (often a floor off) | The rest, from size and neighbourhood |
| Walls, windows, roofs | Recorded colours and roof shapes where they exist | Everything else |
| Trees | Position and height from satellite measurement, single trees people mapped | The species. A crown seen over a street is planted at its edge |
| Streets | Course and type | The width, from the type of street and the space between the houses; lanes, crossings and parked cars |
| Mountains | Measured terrain worldwide, sharper in some countries | – |

Some houses are still missing where no open source has them. The first visit to a place takes a few seconds until every house stands.

## Data sources

> [!IMPORTANT]
> The code is MIT, but **the data has its own terms**. GlobalBuildingAtlas and the free weather service are for **non-commercial use only**. Check this table before you publish the map or earn money with it.

| Data | Source | Terms |
|---|---|---|
| Streets, places, buildings | [OpenFreeMap](https://openfreemap.org), [OpenMapTiles](https://openmaptiles.org), © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors | Free, also commercially. ODbL, credit required |
| More buildings, land cover | [Overture Maps](https://docs.overturemaps.org) | The public tiles are for trying out. Host your own copy for a busy site (`VITE_EXTRA_BUILDINGS_PMTILES`) |
| Buildings found from space | [GlobalBuildingAtlas](https://github.com/zhu-xlab/GlobalBuildingAtlas), TU Munich | **Non-commercial only** (CC BY-NC 4.0, parts ODbL). To leave it out for everyone, turn off `fillGaps` in `src/map/themes.ts` |
| Share of roofs, usual heights | [Copernicus EMC-BUILT and GHSL](https://registry.opendata.aws/emc-built/), European Union | CC BY 4.0 |
| Tree heights | [Meta canopy height](https://source.coop/tge-labs/meta-chm-v2) | CC BY 4.0 |
| Terrain | [Mapterhorn](https://mapterhorn.com) | Credit required |
| Satellite photos, in the looks Satellite, Hybrid and Night | Esri World Imagery; also Sentinel-2, NASA, IGN, swisstopo, USGS, Mapbox, MapTiler | It is unclear whether the Esri address without a key may be used on a public site. Get an ArcGIS key (`VITE_ARCGIS_KEY`) or choose another source |
| Search | [Photon](https://photon.komoot.io) or [Nominatim](https://nominatim.org) | Fair use; host your own for many visitors |
| Weather | [Open-Meteo](https://open-meteo.com) | Free for non-commercial use |

The app never runs recognition on the Esri photos, because Esri does not allow that. Houses and trees come from open datasets that were made for it. Keep the credits in the corner of the map visible.

## Settings

Everything works without any setup. To use your own keys or your own copies of the data, copy [`.env.example`](.env.example) to `.env.local` and fill in only what you want to change. Everything named `VITE_` ends up in the web page, so use keys that are limited to your own domain. `.env.local` is never committed.

All sources are listed in [`src/config/providers.ts`](src/config/providers.ts). Recording runs, saved routes, group runs and quests exist but are switched off; set `RUNS` to `true` in [`src/config/features.ts`](src/config/features.ts) to bring them back.

## How it works

```mermaid
flowchart LR
  A[Open map tiles] --> W
  B[Buildings, roofs and trees<br>seen from space] --> D[detect.worker]
  D --> W[buildings.worker]
  W -->|houses, streets, trees| T[Three.js layer]
  E[Terrain] --> M[MapLibre GL]
  A --> M
  T --> M
  M --> S[Your screen]
```

MapLibre GL draws the map, and one Three.js layer inside it draws buildings, trees and models. Each tile is built in the background, so the map keeps moving. The 3D part is only downloaded when you get close enough to see it.

| Folder | What is inside |
|---|---|
| `src/map` | The map, its looks (`themes.ts`), street widths, stars |
| `src/three` | 3D: houses, streets (`roads.ts`), roundabouts (`rounds.ts`), ground, trees |
| `src/components` | The interface |
| `src/services` | Search, weather, heights |
| `src/app` | App state and saving |
| `tests` | Checks for shapes, streets, coordinates and data |

## Lighthouse

Measured with Lighthouse 13.9.1 on a Windows laptop, as a first visit with nothing saved, from a local server with compression.

| | Performance | Accessibility | Best practices | SEO | First content | Largest content |
|---|---|---|---|---|---|---|
| Desktop | 64 | 100 | 100 | 100 | 0.2 s | 1.4 s |
| Phone (simulated) | 43 | 100 | 100 | 100 | 0.8 s | 5.9 s |

Performance is held back by one thing: on a first visit the graphics card has to prepare MapLibre's drawing programs, which blocks the page for a few seconds on Windows. Lighthouse also slows the processor down four times for the phone test, and noted that this laptop is slower than it expects. Ideas for making this faster are very welcome.

## Putting it online

`npm run build` makes a plain static site in `dist`. Any web host can serve it; no server code is needed. Turn on compression (most hosts do by default) and use HTTPS, because browsers only share your position over HTTPS. For a site in a subfolder, build with `npx vite build --base=/your-folder/`.

The live map is published by [GitHub Actions](.github/workflows/ci.yml) to GitHub Pages after every change that passes the tests. For your own copy, put your repository's name in that file, and set Settings → Pages → Source to "GitHub Actions".

Read the [data terms](#data-sources) first.

## Contributing

Bug reports, ideas and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Is a street or building itself wrong? Fix it on [OpenStreetMap](https://www.openstreetmap.org) and every map gets better.

## Licence

The code is under the [MIT licence](LICENSE). The map data keeps the licences in [the table above](#data-sources). The Draco and Basis Universal decoders in `public/decoders` come from Google and Binomial by way of three.js, under the [Apache 2.0 licence](public/decoders/LICENSE).

Made possible by [OpenStreetMap](https://www.openstreetmap.org) and its mappers, [MapLibre](https://maplibre.org), [Three.js](https://threejs.org), [OpenFreeMap](https://openfreemap.org), [Overture Maps](https://overturemaps.org), [Mapterhorn](https://mapterhorn.com) and everyone who publishes open data.
