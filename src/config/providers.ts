/**
 * Every outside data source, in one place. Change a provider here or through the VITE_ variables
 * in .env (see .env.example); nothing else in the app knows which company serves the data.
 */
const env = import.meta.env

export interface Imagery {
  id: string; name: string; note: string; tiles: string; maxzoom: number; attribution: string
  /** west, south, east, north; missing means worldwide. */
  bounds?: [number, number, number, number]
  /** Name of the variable that has to be set before this source can work. */
  needs?: string
}

const esriKey = env.VITE_ARCGIS_KEY
const mapboxKey = env.VITE_MAPBOX_TOKEN
const maptilerKey = env.VITE_MAPTILER_KEY

export const IMAGERY: Imagery[] = [
  {
    id: 'esri', name: 'Esri World Imagery', note: 'Worldwide, sharpest in cities',
    tiles: esriKey
      ? `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false&token=${esriKey}`
      : 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false',
    maxzoom: 19,
    attribution: 'Powered by <a href="https://www.esri.com">Esri</a> | Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  },
  {
    id: 's2', name: 'Sentinel-2 cloudless', note: 'Worldwide, 10 m per pixel, open licence',
    tiles: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg', maxzoom: 14,
    attribution: '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX (modified Copernicus Sentinel data 2016 & 2017)',
  },
  {
    id: 'nasa', name: 'NASA Blue Marble', note: 'Worldwide overview, public domain',
    tiles: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg',
    maxzoom: 8, attribution: 'Imagery: NASA EOSDIS GIBS',
  },
  {
    id: 'ign', name: 'IGN aerial photos', note: 'France only, 20 cm per pixel',
    tiles: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
    maxzoom: 19, bounds: [-5.2, 41.3, 9.6, 51.1], attribution: '© <a href="https://www.ign.fr">IGN</a> Géoplateforme',
  },
  {
    id: 'swiss', name: 'swisstopo SWISSIMAGE', note: 'Switzerland only, 10 cm per pixel',
    tiles: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
    maxzoom: 20, bounds: [5.9, 45.8, 10.5, 47.85], attribution: '© <a href="https://www.swisstopo.admin.ch">swisstopo</a>',
  },
  {
    id: 'usgs', name: 'USGS imagery', note: 'United States only, public domain',
    tiles: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
    maxzoom: 16, bounds: [-179, 18.5, -66, 71.5], attribution: 'Imagery: USGS The National Map',
  },
  {
    id: 'mapbox', name: 'Mapbox Satellite', note: 'Worldwide', needs: mapboxKey ? undefined : 'VITE_MAPBOX_TOKEN',
    tiles: `https://api.mapbox.com/v4/mapbox.satellite/{z}/{x}/{y}.jpg90?access_token=${mapboxKey}`, maxzoom: 20,
    attribution: '© <a href="https://www.mapbox.com/about/maps/">Mapbox</a> © Maxar',
  },
  {
    id: 'maptiler', name: 'MapTiler Satellite', note: 'Worldwide', needs: maptilerKey ? undefined : 'VITE_MAPTILER_KEY',
    tiles: `https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=${maptilerKey}`, maxzoom: 19,
    attribution: '© <a href="https://www.maptiler.com/copyright/">MapTiler</a>',
  },
]

export const PROVIDERS = {
  /** Vector map and building footprints, OpenMapTiles schema. */
  vector: {
    tilejson: env.VITE_VECTOR_TILEJSON || 'https://tiles.openfreemap.org/planet',
    glyphs: env.VITE_GLYPHS_URL || 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  },
  /** Buildings missing from OpenStreetMap. Overture publishes these tiles for inspection, not for busy public sites: host your own copy for that. */
  overture: {
    releases: 'https://stac.overturemaps.org/catalog.json',
    tiles: env.VITE_EXTRA_BUILDINGS_PMTILES || 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/{release}/buildings.pmtiles',
    attribution: '<a href="https://docs.overturemaps.org/attribution">© Overture Maps Foundation</a>',
  },
  /** Every building on Earth as image recognition found it in satellite pictures, with estimated heights. Free for non-commercial use only. */
  detected: {
    tiles: env.VITE_DETECTED_BUILDINGS || 'https://data.source.coop/tge-labs/globalbuildingatlas-lod1/{area}.parquet',
    attribution: '<a href="https://github.com/zhu-xlab/GlobalBuildingAtlas">© GlobalBuildingAtlas, TU Munich</a>',
  },
  /** How much of every ten metres of the Earth lies under a roof (2022), for towns where nobody has found the single houses, and how tall buildings are on average, every ninety metres (2018). */
  roofs: {
    tiles: env.VITE_ROOF_SHARE || 'https://jrc-ghsl.s3.eu-central-1.amazonaws.com/emc-built-s/r2025a/54009/10m/2022/EMC_BUILT_S_E2022_GLOBE_R2025A_54009_10_V1_0.tif',
    heights: env.VITE_USUAL_HEIGHTS || 'https://jrc-ghsl.s3.eu-central-1.amazonaws.com/ghs-built-h-anbh/r2023a/4326/3asec/2018/GHS_BUILT_H_ANBH_E2018_GLOBE_R2023A_4326_3ss_V1_0.tif',
    attribution: '<a href="https://registry.opendata.aws/emc-built/">© European Union, Copernicus EMC-BUILT R2025A and JRC GHSL R2023A</a>',
  },
  /** Height of every tree on Earth, about one measurement per metre. */
  canopy: {
    tiles: env.VITE_TREE_HEIGHTS || 'https://data.source.coop/tge-labs/meta-chm-v2/chm/{quadkey}.tif',
    attribution: '<a href="https://source.coop/tge-labs/meta-chm-v2">© Meta, tree heights</a>',
  },
  /** Terrarium-encoded elevation, used for terrain, hill shading and route profiles. */
  terrain: {
    tiles: env.VITE_TERRAIN_TILES || 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp',
    tileSize: Number(env.VITE_TERRAIN_TILE_SIZE) || 512, maxzoom: 15,
    /** The sharpest level that exists for the whole world; beyond it only some countries have data (the Alps, Japan, the USA and more). */
    worldzoom: 12,
    attribution: '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>',
  },
  /** City lights on the dark globe. */
  night: {
    tiles: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_CityLights_2012/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg',
    maxzoom: 8, attribution: 'Night lights: NASA EOSDIS GIBS',
  },
  /** 'photon' suggests while you type; 'nominatim' forbids that, so it searches on Enter. */
  geocoder: (env.VITE_GEOCODER || 'photon') as 'photon' | 'nominatim',
  photon: env.VITE_PHOTON_URL || 'https://photon.komoot.io',
  nominatim: env.VITE_NOMINATIM_URL || 'https://nominatim.openstreetmap.org',
  weather: 'https://api.open-meteo.com/v1/forecast',
  wikipedia: 'https://en.wikipedia.org/w/api.php',
}
