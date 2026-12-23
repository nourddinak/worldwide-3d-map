/** Tree models: trunks with limbs, crowns of leaf clusters cut out of a painted sheet, and palms with feathered leaves. Each has lighter versions for further away. */
import { BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, InstancedMesh, LinearMipmapLinearFilter, Matrix4, ShaderMaterial, Vector3 } from 'three'
import { TREE, TREE_STRIDE } from './buildings.worker.ts'
import { light, sunMaterial, sunUniforms, treeShadowMaterial, uniforms } from './materials.ts'

type V3 = [number, number, number]
const rough = (i: number) => { const v = Math.sin(i * 12.9898 + 4.1) * 43758.5453; return v - Math.floor(v) }

// ---- The painted sheet: broad leaves, needles, a palm leaf, small leaves for trees further away, and a plain patch for wood ------------

const SHEET = { leaves: [0, 0], needles: [0.5, 0], frond: [0, 0.5], small: [0.5, 0.5], plain: [0.9, 0.9] } as const
function paintSheet() {
  const N = 1024, H = N / 2, canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')!
  canvas.width = canvas.height = N
  const grey = (v: number, warm = 0) => `rgb(${v * (1 + warm)},${v},${v * (0.86 - warm)})`
  const leaf = (x: number, y: number, long: number, wide: number, turn: number, color: string) => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(turn)
    ctx.fillStyle = color
    ctx.beginPath(); ctx.moveTo(0, -long); ctx.quadraticCurveTo(wide, 0, 0, long); ctx.quadraticCurveTo(-wide, 0, 0, -long); ctx.fill()
    ctx.restore()
  }
  // Dark leaves first and bright ones on top give the cluster depth.
  for (let i = 0; i < 330; i++) {
    const a = rough(i) * 6.283, k = i / 330, r = Math.sqrt(rough(i + 900)) * (0.44 - 0.07 * k) * H * (0.72 + 0.28 * Math.sin(a * 5 + 1))
    leaf(H / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r, 19 + rough(i + 50) * 13, 13 + rough(i + 70) * 7, a + 1.57 + (rough(i + 300) - 0.5) * 2.2, grey(95 + k * 110 + rough(i + 500) * 50, (rough(i + 700) - 0.4) * 0.16))
  }
  // A flat spray of needles: a stem at the bottom that branches towards the tip.
  ctx.lineCap = 'round'
  const needles = (x: number, y: number, dx: number, dy: number, long: number, salt: number) => {
    for (let k = 0; k < long; k += 3) for (const side of [-1, 1]) {
      const t = k / long, l = 25 * (1 - t * 0.6), px = x + dx * k, py = y + dy * k, nx = dx * 0.65 - dy * side * 0.76, ny = dy * 0.65 + dx * side * 0.76
      ctx.strokeStyle = grey(105 + rough(k + salt) * 120)
      ctx.lineWidth = 4.2
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + nx * l, py + ny * l); ctx.stroke()
    }
  }
  const cx = H + H / 2
  for (let i = 0; i < 9; i++) for (const side of [-1, 1]) {
    const y = H - 30 - i * 44, l = 205 * (1 - i / 10.5) * (i ? 1 : 0.7)
    needles(cx, y, side * 0.8, -0.6, l, i * 31 + side)
  }
  needles(cx, H - 10, 0, -1, H - 40, 7)
  // Half circles of narrow leaflets along a spine that runs from left to right.
  for (let i = 0; i < 74; i++) for (const side of [-1, 1]) {
    const t = i / 74, x = 14 + t * (H - 60), l = H * 0.43 * Math.sin(Math.min(1, t * 3.2 + 0.25) * 1.57) * (1 - t ** 3 * 0.72), lean = 0.45 + t * 0.7
    ctx.save(); ctx.translate(x, H + H / 2); ctx.rotate(side * (1.57 - lean * 0.75) + (rough(i * 2 + side) - 0.5) * 0.12)
    ctx.fillStyle = grey(135 + rough(i + side * 40) * 115)
    ctx.beginPath(); ctx.moveTo(0, -4.4); ctx.quadraticCurveTo(l * 0.5, -4.6, l, 0); ctx.quadraticCurveTo(l * 0.5, 4.6, 0, 4.4); ctx.fill()
    ctx.restore()
  }
  ctx.fillStyle = grey(235, 0.05)
  ctx.fillRect(0, H + H / 2 - 4, H - 40, 8)
  ctx.fillStyle = '#fff'
  ctx.fillRect(H + 8, H + 8, H - 8, H - 8)
  ctx.clearRect(H, H, H / 2, H / 2)
  const mid = H * 1.25
  ctx.fillStyle = grey(110)
  ctx.beginPath(); ctx.arc(mid, mid, 82, 0, 7); ctx.fill()
  for (let i = 0; i < 900; i++) {
    const a = rough(i + 0.3) * 6.283, k = i / 900, r = Math.sqrt(rough(i + 2000)) * 112 * (0.8 + 0.2 * Math.sin(a * 6 + 2))
    leaf(mid + Math.cos(a) * r, mid + Math.sin(a) * r, 5 + rough(i + 60) * 5, 4 + rough(i + 80) * 4, rough(i + 400) * 6.28, grey(85 + k * 110 + rough(i + 600) * 60, (rough(i + 800) - 0.4) * 0.16))
  }
  const t = new CanvasTexture(canvas)
  t.flipY = false
  t.premultiplyAlpha = true // keeps dark rims off the leaves when the picture is shrunk
  t.minFilter = LinearMipmapLinearFilter
  t.anisotropy = 4
  return t
}
const sheet = { value: paintSheet() }

// ---- Building shapes ------------------------------------------------------------------------------

/** Collects corners with their colour; every shape below adds to one of these. */
class Shape {
  at: number[] = []; index: number[] = []; normal: number[] = []; uv: number[] = []; color: number[] = []
  corner(p: Vector3 | V3, n: Vector3, u: number, v: number, c: Color, light: number) {
    const [x, y, z] = p instanceof Vector3 ? [p.x, p.y, p.z] : p
    this.at.push(x, y, z); this.normal.push(n.x, n.y, n.z); this.uv.push(u, v); this.color.push(c.r * light, c.g * light, c.b * light)
    return this.at.length / 3 - 1
  }
  build() {
    const g = new BufferGeometry()
    for (const [name, list, n] of [['position', this.at, 3], ['normal', this.normal, 3], ['uv', this.uv, 2], ['color', this.color, 3]] as const) g.setAttribute(name, new BufferAttribute(new Float32Array(list), n))
    g.setIndex(this.index)
    g.computeBoundingSphere()
    return g
  }
  /** A tapering round piece of wood from one point to another. */
  limb(from: V3, to: V3, r0: number, r1: number, sides: number, color: Color, leaves = false) {
    const a = new Vector3(...from), b = new Vector3(...to), dir = b.clone().sub(a).normalize(), x = new Vector3(0.31, 0.1, 0.94).cross(dir).normalize(), y = dir.clone().cross(x)
    const on = (k: number) => x.clone().multiplyScalar(Math.cos((k / sides) * 6.2832)).addScaledVector(y, Math.sin((k / sides) * 6.2832))
    for (let k = 0; k <= sides; k++) {
      const n = on(k), light = 0.85 + rough((k % sides) + from[0] * 7) * 0.25
      const [u, v] = leaves ? [0.625 + (k / sides - 0.5) * 0.12, 0.57] : SHEET.plain
      const i = this.corner(a.clone().addScaledVector(n, r0), n, u, v, color, light)
      this.corner(b.clone().addScaledVector(n, r1), n, u, leaves ? 0.68 : v, color, light)
      if (k) this.index.push(i - 2, i - 1, i, i, i - 1, i + 1)
    }
  }
  /** A shady, uneven heart, so nobody looks straight through a crown. */
  heart([cx, cy, cz]: V3, r: number, squash: number, color: Color) {
    const sides = 6, c = new Vector3(cx, cy, cz), put = (x: number, y: number, z: number, salt: number) => {
      const n = new Vector3(x, y, z).normalize(), w = r * (0.85 + rough(salt + cx) * 0.3)
      return this.corner(n.clone().multiply(new Vector3(w, w * squash, w)).add(c), n, 0.625 + (n.x + n.y * 0.4) * 0.05, 0.625 + (n.z + n.y * 0.4) * 0.05, color, 0.8 + 0.3 * n.y)
    }
    const top = put(0, 1, 0, 1), foot = put(0, -1, 0, 2), ring = [0, 1].flatMap((i) => Array.from({ length: sides }, (_, k) => { const a = ((k + i / 2) / sides) * 6.2832; return put(Math.cos(a), i ? -0.45 : 0.45, Math.sin(a), k * 3 + i) }))
    for (let k = 0; k < sides; k++) { const a = ring[k], b = ring[(k + 1) % sides], d = ring[sides + k], e = ring[sides + ((k + 1) % sides)]; this.index.push(top, a, b, a, d, b, b, d, e, foot, e, d) }
  }
  /** One cut-out cluster lying across `out`, lit as part of the round crown around `middle`. */
  cluster(p: Vector3, out: Vector3, size: number, spin: number, middle: Vector3, low: Color, high: Color, light: number, small: boolean) {
    const part = small ? SHEET.small : SHEET.leaves, half = small ? 0.125 : 0.25
    const x = new Vector3(0.3, 1, 0.2).cross(out).normalize().applyAxisAngle(out, spin), y = out.clone().cross(x), c = low.clone().lerp(high, Math.max(0, Math.min(1, 0.5 + out.y * 0.5)))
    const first = this.at.length / 3
    this.index.push(first, first + 1, first + 2, first, first + 2, first + 3)
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const q = p.clone().addScaledVector(x, i * size).addScaledVector(y, j * size)
      this.corner(q, q.clone().sub(middle).normalize().lerp(out, 0.35).normalize(), part[0] + half + i * half * 0.97, part[1] + half + j * half * 0.97, c, light)
    }
  }
}

interface Lobe { at: V3; r: number }
/** A leafy crown made of round lobes. `many` clusters are spread evenly over them all. */
function crown(s: Shape, lobes: Lobe[], squash: number, many: number, size: number, low: string, high: string, small: boolean) {
  const a = new Color(low), b = new Color(high), all = lobes.reduce((n, l) => n + l.r * l.r, 0), middle = new Vector3()
  for (const l of lobes) middle.add(new Vector3(...l.at).multiplyScalar((l.r * l.r) / all))
  middle.y -= 0.6
  const top = Math.max(...lobes.map((l) => l.at[1] + l.r * squash)), foot = Math.min(...lobes.map((l) => l.at[1] - l.r * squash))
  lobes.forEach(({ at, r }, n) => {
    if (lobes.length < 2 || many > 60 || n < 2) s.heart(at, r * 0.72, squash, a.clone().lerp(b, 0.3))
    const count = Math.max(3, Math.round((many * r * r) / all))
    for (let i = 0; i < count; i++) {
      const y = 1 - ((i + 0.5) / count) * 1.75, ring = Math.sqrt(1 - y * y), t = i * 2.39996 + n, salt = i + n * 57
      const out = new Vector3(Math.cos(t) * ring, y, Math.sin(t) * ring), p = new Vector3(...at).addScaledVector(out.clone().multiply(new Vector3(1, squash, 1)), r * (0.74 + rough(salt) * 0.26))
      // Clusters buried in a neighbouring lobe are never seen.
      if (lobes.some((l, m) => m !== n && p.distanceTo(new Vector3(...l.at)) < l.r * 0.6)) continue
      const tilt = out.clone().add(new Vector3(rough(salt + 11) - 0.5, rough(salt + 13) - 0.3, rough(salt + 17) - 0.5).multiplyScalar(1.1)).normalize()
      s.cluster(p, tilt, size * (0.8 + rough(salt + 19) * 0.45), rough(salt + 23) * 6.28, middle, a, b, (0.62 + 0.5 * ((p.y - foot) / (top - foot))) * (0.82 + rough(salt + 29) * 0.36), small)
    }
  })
  return s
}

const BARK = new Color('#6b5743'), PALE = new Color('#8d8272'), PALM = new Color('#85705a')
/** A round street tree. */
const PLANE: Lobe[] = [{ at: [0, 5.5, 0], r: 2.1 }, { at: [1.7, 5, 0.5], r: 1.5 }, { at: [-1.5, 5.2, -0.9], r: 1.55 }, { at: [-0.5, 4.6, 1.7], r: 1.4 }, { at: [0.6, 5, -1.7], r: 1.35 }, { at: [0.2, 7, 0.1], r: 1.45 }]
/** A wide, flat-topped pine or old park tree. */
const PARK: Lobe[] = [{ at: [0.2, 6.6, 0], r: 1.9 }, { at: [2.2, 6, 0.6], r: 1.5 }, { at: [-2, 6.2, 0.7], r: 1.6 }, { at: [0.7, 5.9, -2.1], r: 1.5 }, { at: [-0.5, 6, 2.1], r: 1.45 }, { at: [-1.5, 6.9, -1.2], r: 1.3 }]
function leafy(lobes: Lobe[], level: number, park: boolean) {
  const s = new Shape(), bark = park ? BARK : PALE, fork = park ? 3.9 : 2.7, sides = [7, 5, 3][level]
  s.limb([0, -0.3, 0], [0.1, fork, 0.05], park ? 0.33 : 0.26, park ? 0.22 : 0.17, sides, bark)
  if (level < 2) for (const l of lobes) s.limb([0.1, fork - 0.2, 0.05], l.at, 0.13, 0.04, level ? 3 : 4, bark)
  return crown(s, level > 1 ? [{ at: [0, park ? 6.2 : 5.3, 0], r: 2.75 }] : lobes, park ? 0.62 : level > 1 ? 0.95 : 0.88, [120, 36, 11][level], [0.95, 1.45, 2.2][level], park ? '#27381a' : '#30451f', park ? '#64793f' : '#7c964c', level > 0).build()
}

function conifer(level: number) {
  const s = new Shape(), low = new Color('#1d3120'), high = new Color('#56734a'), tall = 9.4, rings = [11, 6, 3][level], up = new Vector3(0, 1, 0)
  s.limb([0, -0.3, 0], [0, tall - 0.6, 0], 0.24, 0.03, level > 1 ? 3 : 5, BARK)
  s.limb([0, 1.3, 0], [0, tall, 0], [0.9, 1.5, 1.75][level], 0.03, 6, low.clone().lerp(high, 0.25), true)
  for (let i = 0; i < rings; i++) {
    const t = i / rings, y = 1.3 + t * (tall - 1.9), reach = 2.35 * (1 - t) ** 0.85 + 0.3, count = Math.max(level > 1 ? 3 : 4, Math.round([9, 6, 4][level] * (1 - t * 0.45)))
    for (let k = 0; k < count; k++) {
      const a = (k / count) * 6.2832 + i * 0.9 + rough(i * 13 + k) * 0.4, r = reach * (0.85 + rough(i + k * 7) * 0.3), out = new Vector3(Math.cos(a), 0, Math.sin(a)), across = new Vector3(-out.z, 0, out.x), wide = r * [0.45, 0.65, 1.0][level]
      const on = (along: number, side: number) => new Vector3(0, y + 0.25 - along * along * r * 0.42 - Math.abs(side) * 0.16 * wide, 0).addScaledVector(out, along * r).addScaledVector(across, side * wide)
      const first = s.at.length / 3
      s.index.push(first, first + 1, first + 2, first, first + 2, first + 3)
      for (const [u, v] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
        const n = out.clone().multiplyScalar(0.75).addScaledVector(up, 0.6).normalize()
        s.corner(on(v, u), n, SHEET.needles[0] + 0.25 + u * 0.244, SHEET.needles[1] + 0.494 - v * 0.48, low.clone().lerp(high, 0.25 + v * 0.55 + t * 0.2), 0.62 + v * 0.4 + rough(k + i * 3) * 0.12)
      }
    }
  }
  return s.build()
}

function palm(level: number) {
  const s = new Shape(), top = 7.3, leaves = [30, 14, 7][level], steps = [4, 2, 1][level], old = new Color('#a08b5c'), low = new Color('#40552a'), high = new Color('#8aa355')
  s.limb([0, -0.3, 0], [0.12, top * 0.5, 0.05], 0.27, 0.19, [8, 5, 3][level], PALM)
  s.limb([0.12, top * 0.5, 0.05], [0, top - 0.45, 0], 0.19, 0.2, [8, 5, 3][level], PALM)
  // The knob of cut leaf stems under the crown.
  if (level < 2) s.limb([0, top - 0.95, 0], [0, top + 0.05, 0], 0.2, 0.36, 7, new Color('#7a6647'))
  for (let i = 0; i < leaves; i++) {
    // Young leaves stand up in the middle, old ones hang down around them.
    const age = (i + 0.5) / leaves, a = i * 2.39996, long = 2.5 + Math.sin(age * 3) * 0.75, lift = 1.35 - age * 2.05, dry = age > 0.93 && level < 2
    const out = new Vector3(Math.cos(a), 0, Math.sin(a)), across = new Vector3(-out.z, 0, out.x), wide = [0.62, 0.8, 1.05][level]
    const spine = (t: number) => {
      const bend = lift - t * (1.25 + age * 0.35), r = long * (t - 0.12 * t * t) * Math.max(0.45, Math.cos(lift * 0.75))
      return new Vector3(0, top + long * (Math.sin(lift) * t + (bend - lift) * t * 0.52), 0).addScaledVector(out, r)
    }
    for (let k = 0; k < steps; k++) for (const side of [-1, 1]) {
      const t0 = k / steps, t1 = (k + 1) / steps, p = spine(t0), q = spine(t1), sag = wide * 0.5
      const e = p.clone().addScaledVector(across, side * wide).add(new Vector3(0, -sag, 0)), f = q.clone().addScaledVector(across, side * wide).add(new Vector3(0, -sag, 0))
      const n = new Vector3(0, 0.85, 0).addScaledVector(out, 0.3 + age * 0.3).addScaledVector(across, side * 0.42).normalize()
      const put = (v: Vector3, t: number, edge: number) => s.corner(v, n, SHEET.frond[0] + 0.006 + t * 0.478, SHEET.frond[1] + 0.25 + side * edge * 0.24, dry ? old : low.clone().lerp(high, 0.8 - age * 0.65 + t * 0.2), (0.72 + t * 0.35) * (0.9 + rough(i) * 0.2))
      const first = s.at.length / 3
      put(p, t0, 0); put(e, t0, 1); put(q, t1, 0); put(f, t1, 1)
      s.index.push(first, first + 1, first + 2, first + 2, first + 1, first + 3)
    }
  }
  return s.build()
}

const BUSH: Lobe[] = [{ at: [0, 0.75, 0], r: 0.95 }, { at: [0.75, 0.6, 0.35], r: 0.65 }, { at: [-0.55, 0.55, -0.55], r: 0.6 }]
const bush = (level: number) => crown(new Shape(), level > 1 ? [{ at: [0, 0.65, 0], r: 1.15 }] : BUSH, 0.8, [30, 12, 5][level], [0.55, 0.8, 1.0][level], '#2b3f1c', '#6f8a45', level > 0).build()

/** First index: how far away; second: kind, with the park tree as a second look for leafy ones. */
const PARK_TREE = 4
export const models: BufferGeometry[][] = [0, 1, 2].map((level) => {
  const list: BufferGeometry[] = []
  list[TREE.leafy] = leafy(PLANE, level, false); list[TREE.conifer] = conifer(level); list[TREE.palm] = palm(level); list[TREE.bush] = bush(level); list[PARK_TREE] = leafy(PARK, level, true)
  return list
})

// ---- Drawing --------------------------------------------------------------------------------------

/** Turns places in this frame into places in the sun's picture. */
export const treeSun = { value: new Matrix4() }
/** Lit per corner instead of per pixel: leaves overlap so much that every pixel is painted several times. */
export const treeMaterial = new ShaderMaterial({
  vertexColors: true, side: DoubleSide,
  uniforms: { uSun: uniforms.uSun, uColor: { value: new Color() }, uAmbient: { value: new Color() }, uSunLight: { value: new Color() }, uSheet: sheet, uSunMap: sunUniforms.uSunMap, uSunOn: sunUniforms.uSunOn, uTreeSun: treeSun },
  vertexShader: /* glsl */ `
    uniform vec3 uSun; uniform vec3 uColor; uniform vec3 uAmbient; uniform vec3 uSunLight; uniform mat4 uTreeSun;
    varying vec3 vShade; varying vec3 vSun; varying vec2 vUv; varying vec3 vAt;
    void main() {
      vec3 n = normalize(mat3(instanceMatrix) * normal);
      vec4 p = instanceMatrix * vec4(position, 1.0);
      // Far enough out to clear the tree's own near side; what remains is the shade of houses and of the crown's far side.
      vAt = (uTreeSun * modelMatrix * vec4(p.xyz + uSun * 1.6 + n * 0.5, 1.0)).xyz;
      vec3 c = uColor * color * instanceColor * 0.3183;
      // Leaves let some light through, so the shady side is never black.
      vShade = c * uAmbient * 1.2; vSun = c * uSunLight * (max(dot(n, uSun), 0.0) * 0.85 + 0.15); vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * p;
    }`,
  // The shadow picture is read here and not per corner: graphics crashed on an Intel chip while it was read per corner.
  fragmentShader: /* glsl */ `
    uniform sampler2D uSheet; uniform highp sampler2DShadow uSunMap; uniform float uSunOn;
    varying vec3 vShade; varying vec3 vSun; varying vec2 vUv; varying vec3 vAt;
    ${light}
    void main() {
      vec4 t = texture2D(uSheet, vUv);
      float lit = texture(uSunMap, vAt);
      if (t.a < 0.38) discard;
      vec2 q = abs(vAt.xy - 0.5);
      if (uSunOn < 0.5 || max(q.x, q.y) > 0.495) lit = 1.0;
      vec3 c = vShade + vSun * mix(0.3, 1.0, lit);
      c = mix(c * 12.92, 1.055 * pow(c, vec3(0.41667)) - 0.055, step(0.0031308, c));
      gl_FragColor = vec4(grade(c * (0.42 + 0.72 * t.rgb / t.a), 0.2), 1.0);
    }`,
})
treeShadowMaterial.uniforms.uSheet = sunMaterial.uniforms.uSheet = sheet

export interface Grove { x: number; z: number; mesh: InstancedMesh; shadow: InstancedMesh; kind: number; rows: Float32Array }

/** Squares per side of a tile: trees outside the view, or far away, then cost little. */
const PARTS = 12
/** How far a square reaches from its middle, as a share of the tile. */
export const GROVE_REACH = 0.75 / PARTS
export function* plantGroves(trees: Float32Array, size: number): Generator<void, Grove[]> {
  const groups = new Map<number, number[]>(), color = new Color()
  for (let i = 0; i < trees.length; i += TREE_STRIDE) {
    const at = (v: number) => Math.max(0, Math.min(PARTS - 1, Math.floor((v / size + 0.5) * PARTS)))
    const kind = trees[i + 4] === TREE.leafy && (trees[i + 3] * 17) % 1 < 0.4 ? PARK_TREE : trees[i + 4]
    const key = (at(trees[i + 1]) * PARTS + at(trees[i])) * 8 + kind, list = groups.get(key)
    if (list) list.push(i)
    else groups.set(key, [i])
  }
  // Drawn in random order, so leaving out the last ones thins a wood evenly.
  const mix = (i: number) => (i * 7919) % 104729
  const groves: Grove[] = []
  for (const [key, list] of groups) {
    yield
    list.sort((a, b) => mix(a / TREE_STRIDE) - mix(b / TREE_STRIDE))
    const kind = key % 8, part = key >> 3, rows = new Float32Array(list.length * TREE_STRIDE)
    const mesh = new InstancedMesh(models[2][kind], treeMaterial, list.length), shadow = new InstancedMesh(models[2][kind], treeShadowMaterial, list.length)
    shadow.instanceMatrix = mesh.instanceMatrix
    list.forEach((from, i) => {
      rows.set(trees.subarray(from, from + TREE_STRIDE), i * TREE_STRIDE)
      const r = trees[from + 3], tone = 0.74 + ((r * 7.3) % 1) * 0.5
      mesh.setColorAt(i, color.setRGB(tone * (0.84 + r * 0.32), tone, tone * (0.8 + ((r * 3.1) % 1) * 0.3)))
    })
    groves.push({ x: (((part % PARTS) + 0.5) / PARTS - 0.5) * size, z: ((Math.floor(part / PARTS) + 0.5) / PARTS - 0.5) * size, mesh, shadow, kind, rows })
  }
  return groves
}
/** The light version of every tree is enough for what the sun sees. */
export const plainGrove = (g: Grove) => { g.mesh.geometry = models[2][g.kind] }
/** Picks the shape and the number of trees for how far away the viewer is, in metres; `hurry` rises when the device cannot keep up. */
export function dressGrove(g: Grove, away: number, hurry: number) {
  const d = away * (1 + hurry), level = d < 110 ? 0 : d < 320 ? 1 : 2
  g.mesh.geometry = models[level][g.kind]
  g.shadow.geometry = models[Math.max(1, level)][g.kind]
  g.mesh.count = Math.ceil((g.rows.length / TREE_STRIDE) * (d < 800 ? 1 : g.kind === TREE.bush ? 0 : d < 1500 ? 0.6 : 0.3))
  g.shadow.count = g.mesh.count
}
