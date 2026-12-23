import type { Colors, Mode, Settings } from '../types/index.ts'

const standard: Colors = {
  land: '#f1efe6', ocean: '#8fc3e0', water: '#9ccbe4', coast: '#74aecf', park: '#c5e0ae', wood: '#a9cf97', sand: '#f0e2b8', ice: '#f7fbfd',
  building: '#dcd5c8', road: '#ffffff', major: '#fde9a9', motorway: '#f6bf6a', rail: '#b4b0ab', border: '#8d7fa3',
  label: '#2c3440', halo: '#ffffff', waterLabel: '#2f6f97', shadow: '#5b6a50', highlight: '#ffffff',
}
const dark: Colors = {
  land: '#181a1e', ocean: '#0b1118', water: '#101a24', coast: '#2c4152', park: '#17231b', wood: '#152019', sand: '#26231c', ice: '#2e3338',
  building: '#2b2e34', road: '#3f434b', major: '#6f5d46', motorway: '#ad8044', rail: '#34383f', border: '#7d838f',
  label: '#e7e9ee', halo: '#0c0d10', waterLabel: '#7ea4c4', shadow: '#000000', highlight: '#3f444d',
}
const starlight: Colors = {
  land: '#12163a', ocean: '#060a22', water: '#0a1238', coast: '#4659b0', park: '#152347', wood: '#121e40', sand: '#201f45', ice: '#323a78',
  building: '#272e5e', road: '#434d8f', major: '#7484d6', motorway: '#b3bfff', rail: '#30376b', border: '#8b93e6',
  label: '#eceeff', halo: '#070a1f', waterLabel: '#8ea4f5', shadow: '#02030f', highlight: '#5a68c4',
}
/** Lines and names drawn over photos need their own contrast. */
const photo: Colors = { ...dark, road: '#ffffff', major: '#ffe7a3', motorway: '#ffc864', border: '#ffffff', label: '#ffffff', halo: '#10151d', waterLabel: '#cfe8ff', coast: '#bfe2ff' }

const night: Colors = { ...photo, road: '#b39a78', major: '#e0ad66', motorway: '#ffc67a', border: '#a3b2e0', halo: '#060a14', waterLabel: '#9cc2f0', coast: '#5c7fb8' }

export const THEMES: Record<Mode, Colors> = { standard, satellite: photo, hybrid: photo, dark, night, starlight }
export const MODES: { id: Mode; name: string }[] = [
  { id: 'standard', name: 'Standard' }, { id: 'satellite', name: 'Satellite' }, { id: 'hybrid', name: 'Hybrid' },
  { id: 'dark', name: 'Dark' }, { id: 'night', name: 'Night' }, { id: 'starlight', name: 'Starlight' },
]
export const isPhoto = (m: Mode) => m === 'satellite' || m === 'hybrid' || m === 'night'
export const isNight = (m: Mode) => m === 'dark' || m === 'night' || m === 'starlight'

export const COLOR_NAMES: [keyof Colors, string][] = [
  ['land', 'Land'], ['ocean', 'Ocean'], ['water', 'Rivers and lakes'], ['coast', 'Coastline'], ['park', 'Parks'], ['wood', 'Forests'],
  ['sand', 'Sand'], ['ice', 'Ice'], ['building', 'Simple buildings'], ['road', 'Streets'], ['major', 'Main roads'], ['motorway', 'Motorways'],
  ['rail', 'Railways'], ['border', 'Country borders'], ['label', 'Names'], ['halo', 'Name outline'], ['waterLabel', 'Water names'],
  ['shadow', 'Terrain shade'], ['highlight', 'Terrain light'],
]

export const DEFAULTS: Settings = {
  show: {
    labels: true, pois: true, roads: true, borders: true, coast: true, buildings: true, trees: true, terrain: true, shadows: true,
    routes: true, markers: true, events: true, me: true, models: true,
  },
  detailedBuildings: true, estimateHeights: true, realGround: true, fillGaps: true, roofStyle: 'auto', roofPhoto: true, tint: '', tintStrength: 0.6, buildingOpacity: 1,
  exaggeration: 1, imageryOpacity: 1,
  camera: { zoom: 1.6, pitch: 60, bearing: 0, speed: 1, orbit: false, globe: true },
  quality: 'auto', units: 'km', animate: true,
}
