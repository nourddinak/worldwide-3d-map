import test from 'node:test'
import assert from 'node:assert/strict'
import { Stencil } from '../src/three/stencil.ts'
import { bend, GRID, madeUpAisles, parkingBays, SHORE, shoreDistance, within } from '../src/three/floor.ts'
import { addBuilding, addCanopy, classify, CLOTH, estimateHeight, FACADE, fitBox, inset, inside, Mesh, signedArea, type BuildingInput, type P } from '../src/three/buildingGeometry.ts'
import { pickTrees, roomAround, standFree } from '../src/three/canopy.ts'
import { comesOut, gatesOf, openStreets, placeHouses, Plots, shareOn, splitShape, StreetIndex, streetsThrough, withoutStrips } from '../src/three/plots.ts'
import { isPassage, joinWays, outlineOf, PAVEMENT, planStreets, type Way } from '../src/three/roads.ts'
import { cornerOf, takeRounds } from '../src/three/rounds.ts'
import { latFromY, lineLength, lngFromX, mercX, mercY, parseCoords, mollweide } from '../src/geographic/coords.ts'
import { utm } from '../src/geographic/projections.ts'

const turn = (ring: P[], a: number, dx = 0, dz = 0): P[] =>
  ring.map(([x, z]) => [x * Math.cos(a) - z * Math.sin(a) + dx, x * Math.sin(a) + z * Math.cos(a) + dz])
const rect = (w: number, d: number): P[] => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
const L: P[] = [[0, 0], [12, 0], [12, 6], [6, 6], [6, 14], [0, 14]]
const input = (ring: P[], o: Partial<BuildingInput> = {}): BuildingInput =>
  ({ rings: [ring], height: 6, minHeight: 0, seed: 0.3, wall: [1, 1, 1], roof: [1, 1, 1], roofStyle: 'gabled', flatRegion: false, ...o })

/** Plan-view area of all roof triangles; it must equal the footprint, or the roof has gaps or overlaps. */
function roofArea(m: Mesh) {
  let sum = 0
  for (let i = 0; i < m.indices; i += 3) {
    const t = [0, 1, 2].map((k) => m.index[i + k])
    if (m.info[t[0] * 4] < 10) continue
    sum += Math.abs(signedArea(t.map((v) => [m.position[v * 3], m.position[v * 3 + 2]] as P)))
  }
  return sum
}

test('box fits a turned house of any size', () => {
  for (const [w, d, a] of [[9, 7, 0.4], [14, 3, 2.1], [220, 90, -1]]) {
    const b = fitBox(turn(rect(w, d), a, 50, -20))
    assert.ok(Math.abs(b.w - w) < 1e-6 && Math.abs(b.d - d) < 1e-6)
    assert.ok(Math.hypot(b.x - 50, b.z + 20) < 1e-6)
    assert.ok(Math.abs(Math.sin(b.angle - a)) < 1e-6)
  }
})

test('roof covers the footprint exactly for every style, shape and angle', () => {
  for (const ring of [rect(10, 8), L, [...L].reverse(), rect(8, 8)])
    for (const roofStyle of ['gabled', 'hipped', 'flat'] as const)
      for (const a of [0, 0.7, 3]) {
        const m = new Mesh(), r = turn(ring as P[], a)
        addBuilding(m, input(r, { roofStyle }))
        assert.ok(Math.abs(roofArea(m) - Math.abs(signedArea(r))) < 1e-3, `${roofStyle} ${a}`)
      }
})

test('ridge equals the real height, and walls meet the roof', () => {
  const m = new Mesh()
  addBuilding(m, input(rect(10, 8), { height: 7 }))
  const ys = m.position.filter((_, i) => i % 3 === 1)
  assert.ok(Math.abs(Math.max(...ys) - 7) < 1e-9)
  // Gable ends rise to the ridge, so some wall vertex is as high as the roof.
  assert.ok(m.position.some((y, i) => i % 3 === 1 && m.info[Math.floor(i / 3) * 4] < 10 && Math.abs(y - 7) < 1e-9))
})

test('wall normals point outward for both ring directions', () => {
  for (const ring of [rect(10, 8), rect(10, 8).reverse()]) {
    const m = new Mesh()
    addBuilding(m, input(ring))
    for (let v = 0; v < m.vertices; v++) if (m.info[v * 4] < 10)
      assert.ok(m.position[v * 3] * m.normal[v * 4] + m.position[v * 3 + 2] * m.normal[v * 4 + 2] > 0)
  }
})

test('a garage and its door stay on the street side and lead away from the house', () => {
  for (const seed of [0.2, 0.8]) {
    const { door, gate } = addBuilding(new Mesh(), input(turn(rect(15, 10), 0.3), { street: [0, 1], seed, garage: true }))
    assert.ok(door && gate && Math.hypot(door.at[0] - gate.at[0], door.at[1] - gate.at[1]) > 3)
    for (const e of [door, gate]) assert.ok(e.at[0] * e.out[0] + e.at[1] * e.out[1] > 0 && e.out[1] > 0.9)
  }
  assert.equal(addBuilding(new Mesh(), input(rect(7, 6), { street: [0, 1], garage: true })).gate, undefined) // no room
})

test('exactly one wall gets the door, on the street side', () => {
  const m = new Mesh()
  addBuilding(m, input(rect(10, 8), { street: [0, 1] }))
  const doors = Array.from(m.pack().info, (d, i) => (i % 4 === 3 && d ? (i - 3) / 4 : -1)).filter((v) => v >= 0)
  assert.ok(doors.length > 0 && doors.every((v) => m.normal[v * 4 + 2] === 127))
})

test('size decides the building kind', () => {
  assert.deepEqual([[12, 3], [110, 5], [110, 24], [900, 90], [6000, 9]].map(([a, h]) => classify(a, h)),
    ['shed', 'house', 'apartment', 'tower', 'hall'])
})

test('coordinates', () => {
  for (const [lng, lat] of [[-9.6, 30.42], [139.7, 35.66], [-73.98, 40.75], [151.2, -33.87]]) {
    assert.ok(Math.abs(lngFromX(mercX(lng)) - lng) < 1e-9 && Math.abs(latFromY(mercY(lat)) - lat) < 1e-9)
  }
  assert.deepEqual(parseCoords('30.42, -9.6'), [-9.6, 30.42])
  assert.equal(parseCoords('120, 10'), null)
  assert.equal(parseCoords('Paris'), null)
  assert.match(utm([2.2945, 48.8584])!, /^31N 4482\d\d E 54119\d\d N$/)
  assert.ok(Math.abs(lineLength([[0, 0], [1, 0]]) - 111195) < 5)
})

test('the equal-area world map puts places where the satellite pictures have them', () => {
  const near = ([x, y]: [number, number], X: number, Y: number) => assert.ok(Math.hypot(x - X, y - Y) < 1, `${x} ${y}`)
  near(mollweide(0, 0), 0, 0)
  near(mollweide(180, 0), 18040095.7, 0)
  near(mollweide(0, 90), 0, 9020047.85)
  near(mollweide(2.3522, 48.8566), 181565.6, 5753213.5)
})

test('estimated heights grow with density, follow real neighbours and stay believable', () => {
  const suburb = estimateHeight(120, 0.12, 0.5), town = estimateHeight(120, 0.28, 0.5), medina = estimateHeight(120, 0.45, 0.5)
  assert.ok(suburb < town && town < medina && suburb > 4 && medina < 16)
  assert.ok(Math.abs(estimateHeight(200, 0.1, 0.5, 24) - 24) < 1)
  assert.ok(estimateHeight(10, 0.5, 0.9) < 3)
  for (let s = 0; s < 1; s += 0.05) for (const a of [30, 150, 800, 5000]) assert.ok(estimateHeight(a, 0.5, s) > 3 && estimateHeight(a, 0.5, s) < 20)
})

test('a large footprint is a house in a suburb and a block in a city', () => {
  assert.equal(classify(420, 7, 0.15), 'house')
  assert.equal(classify(420, 7, 0.5), 'apartment')
})

test('close-up detail stays finite, near the building, and leaves the main shape alone', () => {
  const thin: P[] = [[0, 0], [20, 0], [20, 0.6], [10, 0.7], [0, 0.5]], court = [rect(30, 24), rect(12, 8)]
  const cases: [P[][], Partial<BuildingInput>][] = [
    [[rect(24, 13)], { height: 19, autoRoof: 'mansard', facade: FACADE.classic, shop: true, shared: [false, true, false, true] }],
    [court, { height: 20, autoRoof: 'mansard', facade: FACADE.classic }], [[L], { height: 6, facade: FACADE.house }],
    [[thin], { height: 12, autoRoof: 'mansard', facade: FACADE.brick }], [[rect(16, 14)], { height: 30, facade: FACADE.brick, tank: true }],
    [[rect(40, 30)], { height: 120, facade: FACADE.glass }], [[rect(6, 6)], { height: 96, landmark: true, autoRoof: 'hipped' }],
    [[rect(30, 14)], { height: 15, facade: FACADE.modern, shop: true }], [[rect(16, 13)], { height: 9, facade: FACADE.plaster, flatRegion: true }], [[L], { height: 7, facade: FACADE.plaster, flatRegion: true, south: true }],
  ]
  for (const [rings, o] of cases) for (const seed of [0.05, 0.5, 0.95]) {
    const b = input(rings[0], { roofStyle: 'auto', street: [0, 1], seed, ...o, rings })
    const m = new Mesh(), fine = new Mesh(), alone = new Mesh()
    addBuilding(m, b, undefined, undefined, fine)
    addBuilding(alone, b)
    assert.deepEqual(m.pack(), alone.pack())
    for (const x of [m, fine]) {
      const p = x.pack()
      assert.ok(p.index.every((i) => i < x.vertices) && p.position.every(Number.isFinite))
      for (let v = 0; v < x.vertices; v++) assert.ok(Math.abs(p.position[v * 3]) < 26 && Math.abs(p.position[v * 3 + 2]) < 26 && p.position[v * 3 + 1] <= b.height + 8)
    }
    // Walls and roofs end at the recorded height; lift rooms and machinery (drawn as plain walls, some with a flat roof) stand on top of that.
    let top = 0, gear = 0
    for (let v = 0; v < m.vertices; v++) { const y = m.position[v * 3 + 1], what = m.info[v * 4] % 16; if (what && !(what === 10 && y > b.height)) top = Math.max(top, y); else gear = Math.max(gear, y) }
    assert.ok(Math.abs(top - b.height) < 0.01, `the recorded height is kept: ${top} for ${b.height}`)
    assert.ok(gear < b.height + 4, 'machinery stays low')
  }
  assert.equal(inset(rect(4, 1), () => 1), null) // too narrow to move inwards by a metre
})

test('nothing on top of an L-shaped tower reaches over its walls', () => {
  const ring = L.map(([x, z]): P => [x * 5, z * 5]), m = new Mesh(), fine = new Mesh()
  addBuilding(m, input(ring, { height: 60, facade: FACADE.glass, roofStyle: 'auto' }), undefined, 'tower', fine)
  let above = 0
  for (const x of [m, fine]) for (let i = 0; i < x.indices; i += 3) {
    const t = [0, 1, 2].map((k) => x.index[i + k])
    if (t.some((v) => x.position[v * 3 + 1] < 60.5)) continue
    const [cx, cz] = [0, 2].map((k) => t.reduce((sum, v) => sum + x.position[v * 3 + k], 0) / 3)
    assert.ok(inside(ring, cx, cz))
    above++
  }
  assert.ok(above > 20)
})

test('the stencil marks shapes with their holes and lines with their width', () => {
  const map = new Stencil(1000), square = rect(100, 60)
  map.fill([turn(square, 0.5, 40, -30), turn(rect(30, 20), 0.5, 40, -30)], 1)
  map.line([[-400, 0], [-300, 80], [-300, 200]], 5, 2)
  for (let i = 0; i < 4000; i++) {
    const x = ((i * 37.7) % 1000) - 500, z = ((i * 91.3) % 1000) - 500
    const deep = (r: P[], by: number) => [[0, 0], [by, 0], [-by, 0], [0, by], [0, -by]].map(([a, b]) => inside(r, x + a, z + b)), outer = deep(turn(square, 0.5, 40, -30), 1), hole = deep(turn(rect(30, 20), 0.5, 40, -30), 1)
    if (new Set(outer).size === 1 && new Set(hole).size === 1) assert.equal(map.has(x, z, 1), outer[0] && !hole[0])
    const away = Math.min(...[[[-400, 0], [-300, 80]], [[-300, 80], [-300, 200]]].map(([a, b]) => { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz))); return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) }))
    if (Math.abs(away - 5) > 0.8) assert.equal(map.has(x, z, 2), away < 5, `${away} m`)
  }
  assert.ok(map.has(-400, -4, 2) && !map.has(-9999, 0, 2)) // round ends, nothing outside
  map.line([[10, 10], [10, 10]], 1.2, 4)
  assert.ok(map.has(10, 10, 4) && !map.has(15, 10, 4) && !map.has(10, 15, 4)) // a single spot
})

test('parking bays lie inside their car park, never on top of each other, and leave gaps for what stands there', () => {
  const lot = turn(rect(62, 35), 0.4, 20, -10), aisles = madeUpAisles(lot), free = (x: number, z: number) => inside(lot, x, z)
  assert.equal(aisles.length, 2)
  const all = aisles.flatMap((a) => parkingBays(a, free).bays)
  assert.ok(all.length > 80, `${all.length} bays`)
  all.forEach(([x, z], i) => { assert.ok(inside(lot, x, z)); for (const o of all.slice(i + 1)) assert.ok(Math.hypot(o[0] - x, o[1] - z) > 2.4) })
  const [tx, tz] = all[10], gap = parkingBays(aisles[0], (x, z) => free(x, z) && Math.hypot(x - tx, z - tz) > 3)
  assert.equal(gap.rows.length, 3)
  assert.deepEqual(madeUpAisles(rect(40, 6)), []) // too narrow to drive into
})

const LOTS = { front: 10, depth: 13, gap: 0.2, setback: 1 }
const areaOf = (r: P[]) => Math.abs(signedArea(r))

test('land too narrow for a house is not built on, and a block keeps its size', () => {
  const n = 100, cells = new Uint8Array(n * n), at = (x: number, y: number) => y * n + x
  for (let x = 0; x < n; x++) for (let y = 0; y < n; y++) if ((y > 10 && y < 14) || (x > 40 && x < 80 && y > 40 && y < 70)) cells[at(x, y)] = 1
  const left = withoutStrips(cells, n, 3)
  assert.equal(left[at(50, 12)], 0)
  assert.equal(left.reduce((a, b) => a + b, 0), 39 * 29)
})

test('houses fill a built-up block in rows, stay on it and never overlap', () => {
  const size = 200, n = 220, cells = new Uint8Array(n * n), on = (x: number, z: number) => Math.abs(z) > 4 && x < 60 // a street along z = 0, and a field from x = 60 on
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (on((i + 0.5) * (size / n) - size / 2, (j + 0.5) * (size / n) - size / 2)) cells[j * n + i] = 1
  const noise = (a: number, b: number) => { const v = Math.sin(a * 12.99 + b * 78.23) * 43758.5; return v - Math.floor(v) }
  const houses = placeHouses([{ line: [[-100, 0], [0, 0], [100, 0]], half: 3.5 }], new Plots(size, n, cells), LOTS, () => true, noise), taken = new Set<string>()
  assert.ok(houses.reduce((sum, h) => sum + areaOf(h), 0) > 160 * 192 * 0.45, `${houses.length} houses`)
  for (const h of houses) {
    const xs = h.map((p) => p[0]), zs = h.map((p) => p[1]), mine = new Set<string>()
    for (const [x, z] of h) assert.ok(Math.abs(z) > 3 && x < 61 && Number.isFinite(x + z))
    for (let x = Math.min(...xs) + 1; x < Math.max(...xs) - 1; x++) for (let z = Math.min(...zs) + 1; z < Math.max(...zs) - 1; z++) mine.add(`${Math.round(x)},${Math.round(z)}`)
    for (const key of mine) { assert.ok(!taken.has(key), 'overlap'); taken.add(key) }
  }
})

test('along a wide verge the houses still stand in line, and unwanted land stays empty', () => {
  const size = 200, n = 200, cells = new Uint8Array(n * n)
  for (let j = 0; j < n; j++) if (Math.abs(j + 0.5 - 100) > 9) cells.fill(1, j * n, (j + 1) * n) // the street needs 3.5 m, the verge takes 5.5 more
  const houses = placeHouses([{ line: [[-100, 0], [100, 0]], half: 3.5 }], new Plots(size, n, cells), LOTS, (x) => x < 40, () => 0.5)
  const front = houses.map((h) => Math.min(...h.map((p) => Math.abs(p[1])))).filter((z) => z < 14)
  assert.ok(front.length >= 24 && Math.max(...front) - Math.min(...front) < 0.01, `${front.length} houses from ${Math.min(...front)} to ${Math.max(...front)}`)
  assert.ok(houses.every((h) => (h[0][0] + h[2][0]) / 2 < 40))
})

test('a detected blob becomes the houses it is made of', () => {
  const one = splitShape(turn([[0, 0], [9, 0.6], [10, 9], [4, 10.5], [0, 9]], 0.5, 30, 30), LOTS, false)
  assert.equal(one.length, 1)
  assert.equal(one[0].length, 4) // straightened
  const row = turn(rect(80, 24), 0.7, 100, -50), houses = splitShape(row, LOTS, false)
  assert.equal(houses.length, 16) // 8 along the street, 2 deep
  assert.ok(Math.abs(houses.reduce((s, h) => s + areaOf(h), 0) - 80 * 24) < 1)
  assert.equal(splitShape(row, LOTS, true).length, 1) // a hall stays in one piece
  const L: P[] = [[0, 0], [60, 0], [60, 12], [12, 12], [12, 50], [0, 50]], bent = splitShape(L, LOTS, false)
  assert.ok(bent.length > 6 && bent.every((h) => inside(L, (h[0][0] + h[2][0]) / 2, (h[0][1] + h[2][1]) / 2)), 'the empty corner of an L stays empty')
})

test('trees stand where the height map has them, with their real height', () => {
  const n = 200, map = new Uint8Array(n * n), dot = (x: number, y: number, h: number, r: number) => { for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (i * i + j * j <= r * r) map[(y + j) * n + x + i] = Math.max(2, Math.round(h - Math.hypot(i, j))) }
  dot(30, 40, 12, 3)
  dot(150, 60, 6, 2)
  const lone = pickTrees(map, n, 1.2, 1000)
  assert.equal(lone.length / 3, 2)
  assert.ok(Math.abs(lone[0] * n - 30.5) < 3 && Math.abs(lone[1] * n - 40.5) < 3 && lone[2] === 12)
  const wood = pickTrees(new Uint8Array(n * n).fill(15), n, 1.2, 1000).length / 3
  assert.ok(wood > 300 && wood < 1500, `${wood} trees`)
  assert.equal(pickTrees(new Uint8Array(n * n), n, 1.2, 1000).length, 0)
})

test('trees leave the street for its edge, and stay out where there is no room', () => {
  const street = (x: number) => Math.abs(x) < 4, moved = standFree(1, 20, street)!
  assert.ok(!street(moved[0]) && Math.hypot(moved[0] - 1, moved[1] - 20) < 5, 'moved to the nearest edge')
  assert.deepEqual(standFree(6, 20, street), [6, 20], 'a tree beside the street stays where it is')
  assert.equal(standFree(1, 20, () => true), undefined)
  assert.equal(roomAround(7.5, 0, street), 3)
})

test('a street running through a detected shape is opened up', () => {
  const block = rect(40, 20), streets = new StreetIndex()
  streets.add([[-3, -60], [-3, 60]], 3.5)
  streets.add([[200, -60], [200, 60]], 3.5)
  const pieces = openStreets(block, streets.near(block))
  assert.equal(pieces.length, 2)
  assert.ok(pieces.flat().every(([x]) => Math.abs(x + 3) >= 3.5 - 1e-6), 'nothing stands on the street')
  assert.ok(Math.abs(pieces.reduce((n, p) => n + Math.abs(signedArea(p)), 0) - 33 * 20) < 1e-6)
  assert.deepEqual(openStreets(block, [{ line: [[30, -60], [30, 60]], half: 3.5 }]), [block], 'a street beside the shape changes nothing')
})

test('every triangle faces the way its wall does, so none vanishes when hidden sides are skipped', () => {
  const mesh = new Mesh(), corners: P[] = [[0, 0], [9, 0], [9, 6], [0, 6]]
  mesh.prism(corners, 0, 5, [0, 0, 0, 0], [0, 0, 0])
  mesh.prism([...corners].reverse(), 0, 5, [0, 0, 0, 0], [0, 0, 0], undefined, 2)
  const { position: p, normal, index } = mesh.pack()
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [...index.subarray(i, i + 3)].map((v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]])
    const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]), n = normal.subarray(index[i] * 4)
    assert.ok((u[1] * w[2] - u[2] * w[1]) * n[0] + (u[2] * w[0] - u[0] * w[2]) * n[1] + (u[0] * w[1] - u[1] * w[0]) * n[2] > 0)
  }
})

const way = (line: P[], kind = 'minor', half = 3.5, more: Partial<Way> = {}): Way => ({ line, half, kind, oneway: false, ramp: false, bridge: false, aisle: false, ...more })
/** Is this the outline of a shape that every ray from its middle leaves just once? */
const round = (at: P, ring: P[]) => {
  let turned = 0
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length], a: P = [p[0] - at[0], p[1] - at[1]], b: P = [q[0] - at[0], q[1] - at[1]], step = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1])
    assert.ok(step > -1e-6, `the outline runs back at corner ${i}`)
    turned += step
  })
  assert.ok(Math.abs(turned - Math.PI * 2) < 1e-6)
}

test('streets of any width meet at any angle in one junction with rounded corners', () => {
  for (const angle of [0.5, 0.9, 1.57, 2.2]) for (const [wide, narrow] of [[8, 3.5], [3.5, 3.5], [5, 2.5]]) {
    const { pieces, joints } = joinWays([way([[-100, 0], [100, 0]], 'secondary', wide), way([[-60 * Math.cos(angle), -60 * Math.sin(angle)], [60 * Math.cos(angle), 60 * Math.sin(angle)]], 'minor', narrow)])
    assert.equal(joints.length, 1)
    assert.equal(pieces.length, 4)
    for (const wider of [0, 0.2, PAVEMENT]) round(joints[0].at, outlineOf(joints[0], wider))
    // Lanes and crossings begin where the junction ends, beyond the edge of the other street.
    for (const p of pieces) assert.ok(Math.max(...p.clear) >= (p.way.kind === 'minor' ? wide : narrow) && Math.max(...p.clear) <= 45)
  }
  const cross = joinWays([way([[-50, 0], [50, 0]]), way([[0, -50], [0, 50]])]).joints[0], ring = outlineOf(cross, 0)
  assert.ok(inside(ring, 4, 4) && !inside(ring, 6, 6)) // rounded, but not a square
})

test('a side road ends at a street without cutting it, and a bridge meets nothing below', () => {
  const { pieces, joints } = joinWays([way([[-50, 0], [50, 0]]), way([[0, -30], [0, 30]], 'service', 2.5)])
  assert.deepEqual(pieces.map((p) => p.way.kind).sort(), ['minor', 'service', 'service'])
  assert.ok(joints.length === 1 && joints[0].mouth)
  round(joints[0].at, outlineOf(joints[0], 0))
  assert.equal(joinWays([way([[-50, 0], [50, 0]]), way([[0, -30], [0, 30]], 'primary', 8, { bridge: true })]).joints.length, 0)
})

const arc = (r: number, from: number, to: number, x = 0, z = 0, n = 16): P[] => Array.from({ length: n + 1 }, (_, i) => { const a = from + ((to - from) * i) / n; return [x + Math.cos(a) * r, z + Math.sin(a) * r] })
test('a roundabout becomes one ring, however it is mapped', () => {
  const full = Math.PI * 2, whole = arc(20, 0, full)
  whole[16] = whole[0]
  assert.equal(takeRounds([way(whole, 'primary', 8)]).rounds.length, 1)
  assert.ok(takeRounds([way(whole, 'primary', 8)]).rounds[0].half < 5.5) // nobody drives the other way
  const parts = [way(arc(20, 0, 2), 'primary', 5), way([...arc(20, 2, 4)].reverse(), 'primary', 5), way(arc(20, 4, full), 'primary', 5)], street = way([[60, 0], [20, 0]], 'primary', 5)
  const split = takeRounds([street, ...parts])
  assert.ok(split.rounds.length === 1 && split.rest.length === 1 && Math.abs(split.rounds[0].mean - 20) < 0.3)
  const oval = whole.map(([x, z]): P => [x * 1.2, z])
  assert.equal(takeRounds([way(oval)]).rounds.length, 1)
  // Cut off at the edge of the tile, but not a hairpin bend inside of it.
  const cut = way(arc(20, 1.2, full - 1.2, 95), 'primary', 5)
  assert.equal(takeRounds([cut], 100).rounds.length, 1)
  assert.equal(takeRounds([cut], 1000).rounds.length, 0)
  // A block of houses is no roundabout, and neither is a long loop.
  const block: P[] = [[0, 0], [20, 0], [40, 0], [40, 20], [40, 40], [20, 40], [0, 40], [0, 20], [0, 0]]
  assert.equal(takeRounds([way(block), way(whole.map(([x, z]): P => [x * 3, z]))]).rounds.length, 0)
})

test('streets end at a roundabout without reaching into its island', () => {
  const ring = arc(20, 0, Math.PI * 2), slip: P[] = [[60, 34], [35, 26], [Math.cos(Math.PI / 4) * 20, Math.sin(Math.PI / 4) * 20]]
  ring[16] = ring[0]
  const { pieces, joints, rounds } = planStreets([way(ring, 'primary', 8), way([[-80, 0], [-20, 0]], 'primary', 8), way([[80, 0], [20, 0]], 'minor', 3.5), way(slip, 'primary', 5, { oneway: true })], [], () => false)
  assert.ok(rounds.length === 1 && pieces.length === 3 && !joints.length)
  const { mean, half, corners } = rounds[0]
  for (const p of pieces) {
    const end = p.line[p.line.length - 1], before = p.line[p.line.length - 2], l = Math.hypot(end[0] - before[0], end[1] - before[1]), nx = -(end[1] - before[1]) / l, nz = (end[0] - before[0]) / l
    for (const s of [1, -1]) assert.ok(Math.hypot(end[0] + nx * s * p.half, end[1] + nz * s * p.half) > mean - half)
    assert.ok(p.joints[1]?.round && p.clear[1] > 0)
  }
  assert.ok(corners.length >= 5)
  for (const c of corners) for (const wider of [0, 0.2, PAVEMENT]) for (const [x, z] of cornerOf(c, wider)?.ring ?? []) assert.ok(Math.hypot(x, z) > mean - half && Math.hypot(x, z) < mean + 30)
})

test('streets fit between their houses, and side roads stop at a wall', () => {
  const gap = (d: number) => (_: number, z: number) => Math.abs(z) > d
  const half = (kind: string, usual: number, d: number) => planStreets([way([[-60, 0], [60, 0]], kind, usual)], [], gap(d)).pieces[0].half
  assert.ok(half('minor', 3.5, 3) < 2.5) // an old town
  assert.ok(half('primary', 8, 15) > 8.5) // a wide avenue
  assert.equal(half('minor', 3.5, 40), 3.5)
  const { pieces } = planStreets([way([[-60, 0], [60, 0]], 'service', 2.5)], [], (x) => Math.abs(x) < 10)
  assert.equal(pieces.length, 2)
  for (const p of pieces) for (const [x] of p.line) assert.ok(Math.abs(x) >= 9)
  // Two halves of a divided road never lie on top of each other.
  const both = planStreets([way([[-60, 0], [60, 0]], 'primary', 5), way([[60, 7], [-60, 7]], 'primary', 5)], [], () => false).pieces
  assert.ok(both[0].half + both[1].half <= 7)
})

test('a block with a street running through it gets an archway', () => {
  const block = rect(60, 20), street = { line: [[3, -40], [3, 40]] as P[], half: 4 }, found = streetsThrough([block, turn(rect(10, 10), 0, 40)], [street])
  assert.deepEqual([...found.keys()], [0])
  const over: P[][] = [], beside = openStreets(block, found.get(0)!, over), size = (list: P[][]) => list.reduce((sum, r) => sum + Math.abs(signedArea(r)), 0)
  assert.equal(beside.length, 2)
  assert.ok(Math.abs(size(over) - 160) < 1e-6 && Math.abs(size(beside) - 1040) < 1e-6)
})

test('a road through a building is an archway, a driveway that ends inside is a garage door', () => {
  const block = rect(60, 20), covered = (x: number, z: number) => inside(block, x, z), across: P[] = [[3, -40], [3, 40]], garage: P[] = [[3, -40], [3, 0]]
  assert.ok(comesOut(block, across) && !comesOut(block, garage))
  assert.ok(isPassage([[3, -11], [3, 11]], covered) && !isPassage([[3, -300], [3, 300]], covered), 'a real tunnel stays underground')
  assert.equal(gatesOf(block, across).length, 2)
  const [door, ...more] = gatesOf(block, garage)
  assert.equal(more.length, 0)
  assert.deepEqual([door.at.map(Math.round), door.out.map((v) => Math.round(v) + 0)], [[3, -10], [0, -1]])
})

test('ground share tells a building from the car park it is said to stand on', () => {
  const lot = (x: number) => x < 0
  assert.equal(shareOn(turn(rect(20, 10), 0.3, -40), lot), 1)
  assert.equal(shareOn(turn(rect(20, 10), 0.3, 40), lot), 0)
  assert.ok(Math.abs(shareOn(rect(20, 10), lot) - 0.4) < 0.11)
})

test('a canopy has air below its roof and no post on the road', () => {
  const m = new Mesh(), road = (x: number) => Math.abs(x) < 4
  addCanopy(m, input(rect(30, 12), { height: 5, minHeight: 4.45 }), (x) => !road(x))
  assert.ok(m.indices > 0)
  let posts = 0
  for (let i = 0; i < m.vertices; i++) if (m.position[i * 3 + 1] < 4) { posts++; assert.ok(!road(m.position[i * 3])) }
  assert.ok(posts > 0)
})

test('a car park with several floors gets stair towers inside its outline', () => {
  const m = new Mesh(), ring = turn(rect(70, 40), 0.5)
  addBuilding(m, input(ring, { height: 12, facade: FACADE.hall, cloth: CLOTH.decks, roofStyle: 'flat' }), fitBox(ring), 'hall')
  let top = 0
  for (let i = 0; i < m.vertices; i++) { top = Math.max(top, m.position[i * 3 + 1]); assert.ok(inside(turn(rect(71, 41), 0.5), m.position[i * 3], m.position[i * 3 + 2])) }
  assert.ok(top > 14 && top < 15)
})

test('a path is split wherever the ground under it folds', () => {
  const size = GRID * 10, line = bend([[-101, -43], [133, 77], [133, 20]], size), triangle = ([x, z]: number[]) => [x, z, x + z].map((v) => Math.floor(v / 10)).join()
  for (let i = 1; i < line.length; i++) {
    const at = (t: number) => triangle([0, 1].map((k) => line[i - 1][k] + (line[i][k] - line[i - 1][k]) * t))
    if (Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]) > 0.5) assert.equal(at(0.02), at(0.98))
  }
  assert.deepEqual(line[line.length - 1], [133, 20])
})

test('lines are trimmed at the edge of a tile', () => {
  assert.deepEqual(within([[-20, 0], [20, 0]], 10), [[[-10, 0], [10, 0]]])
  assert.equal(within([[-5, 0], [15, 0], [15, 5], [-5, 5]], 10).length, 2)
  assert.deepEqual(within([[20, 20], [30, 20]], 10), [])
})

test('sea distance is 128 at the waterline and grows out to sea', () => {
  const side = 768, d = shoreDistance((i) => i % side >= 384, side, 4), row = 100 * SHORE
  assert.ok(Math.abs(d[row + 128] - 128) < 3)
  assert.ok(d[row + 158] > 170 && d[row + 98] < 85)
})
