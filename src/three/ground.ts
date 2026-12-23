/** Draws the realistic ground of a tile: grass, sand, paving, sea, streets with markings and courts, all worked out in the shader so they stay sharp at any distance. */
import { BufferAttribute, BufferGeometry, Color, DataTexture, DoubleSide, FloatType, Group, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Mesh, NearestFilter, Object3D, RedFormat, RepeatWrapping, RGBAFormat, ShaderMaterial, Texture, Vector3 } from 'three'
import { CAR_STRIDE, GRID, LANE_STRIDE, MARKS, MARGIN, SHORE, type Floor } from './floor.ts'
import { light, sunlit, sunPlaces, sunUniforms, uniforms } from './materials.ts'
import { treeMaterial } from './trees.ts'

/** Squares per side of the height grid. */
const SIDE = GRID + 1

/** Soft random patterns that repeat without a seam: two large ones, a finer one and grain. */
let pattern: DataTexture | null = null
function noiseTexture() {
  if (pattern) return pattern
  const N = 256, data = new Uint8Array(N * N * 4)
  const layer = (channel: number, first: number, octaves: number, salt: number) => {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let sum = 0, all = 0
      for (let o = 0, cells = first, w = 1; o < octaves; o++, cells *= 2, w *= 0.55) {
        const at = (i: number, j: number) => { const v = Math.sin((i % cells) * 127.1 + (j % cells) * 311.7 + salt + o * 17) * 43758.5453; return v - Math.floor(v) }
        const u = (x / N) * cells, v = (y / N) * cells, i = Math.floor(u), j = Math.floor(v), a = (u - i) ** 2 * (3 - 2 * (u - i)), b = (v - j) ** 2 * (3 - 2 * (v - j))
        sum += w * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b)
        all += w
      }
      data[(y * N + x) * 4 + channel] = Math.max(0, Math.min(255, ((sum / all - 0.5) * 1.5 + 0.5) * 255))
    }
  }
  layer(0, 4, 5, 1.3); layer(1, 8, 5, 5.1); layer(2, 32, 3, 9.7); layer(3, 128, 2, 3.9)
  pattern = new DataTexture(data, N, N, RGBAFormat)
  pattern.wrapS = pattern.wrapT = RepeatWrapping
  pattern.magFilter = LinearFilter
  pattern.minFilter = LinearMipmapLinearFilter
  pattern.generateMipmaps = true
  pattern.anisotropy = 4
  pattern.needsUpdate = true
  return pattern
}

/** Heights are read from the same grid by everything on the ground, so streets lie flat on it. */
const height = /* glsl */ `
uniform highp sampler2D uHeights; uniform float uSize; uniform vec3 uEye;
uniform mat4 uSunAt; uniform mat4 uFarAt;
varying vec3 vP; varying vec3 vN; varying vec3 vSunAt; varying vec3 vFarAt;
void sunny() { vSunAt = (uSunAt * vec4(vP, 1.0)).xyz; vFarAt = (uFarAt * vec4(vP, 1.0)).xyz; }
float high(vec2 at) {
  vec2 g = clamp(at / uSize + 0.5, 0.0, 1.0) * ${GRID}.0; ivec2 i = min(ivec2(g), ivec2(${GRID - 1})); vec2 f = g - vec2(i);
  // Exactly the triangles that are drawn, so streets neither float nor sink.
  bool low = f.x + f.y < 1.0; vec2 k = low ? f : 1.0 - f.yx; float corner = texelFetch(uHeights, low ? i : i + ivec2(1), 0).r;
  return corner + (texelFetch(uHeights, i + ivec2(1, 0), 0).r - corner) * k.x + (texelFetch(uHeights, i + ivec2(0, 1), 0).r - corner) * k.y;
}
vec3 slope(vec2 at) { float e = uSize / ${GRID}.0; return normalize(vec3(high(at - vec2(e, 0)) - high(at + vec2(e, 0)), 2.0 * e, high(at - vec2(0, e)) - high(at + vec2(0, e)))); }`

const shared = /* glsl */ `
uniform vec3 uSun; uniform vec3 uEye; uniform float uSize; uniform sampler2D uNoise; uniform float uFade; uniform float uDry; uniform sampler2D uOpen;
varying vec3 vP; varying vec3 vN;
${light}
${sunlit}
// Whole repeats per tile, so patterns run on into the next one.
vec4 noise(float metres) { return texture2D(uNoise, (vP.xz / uSize + 0.5) * max(1.0, floor(uSize / metres + 0.5))); }
float line(float x, float at, float half_, float w) { return smoothstep(at - half_ - w, at - half_ + w, x) * (1.0 - smoothstep(at + half_ - w, at + half_ + w, x)); }
vec4 finish(vec3 base, vec3 extra) {
  vec3 b = base * base, n = normalize(vN);
  // Beside walls and in narrow streets less of the sky lights the ground.
  float open_ = texture2D(uOpen, vP.xz / uSize + 0.5).r, sun = max(dot(n, uSun), 0.0);
  if (sun > 0.0) sun *= sunlit();
  vec3 day = tone(b * daylight(n, sun, open_) + extra);
  float haze = (1.0 - exp(-max(length(uEye - vP) - 700.0, 0.0) / 7000.0)) * 0.6;
  return vec4(mix(day, vec3(0.80, 0.85, 0.90), haze), uFade);
}`

const landVertex = /* glsl */ `${height}
void main() {
  vP = vec3(position.x * uSize, 0.0, position.z * uSize); vN = slope(vP.xz); vP.y = high(vP.xz); sunny();
  vec4 p = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
  // Its depth sits a little further back than its picture, so routes laid over the terrain are never swallowed.
  vec3 to = uEye - vP; float l = length(to);
  vec4 q = projectionMatrix * modelViewMatrix * vec4(vP - to / l * 0.7 * (1.0 + l / 400.0), 1.0);
  gl_Position = vec4(p.xy, q.z / q.w * p.w, p.w);
}`
const landFragment = /* glsl */ `${shared}
uniform sampler2D uMask; uniform sampler2D uShore; uniform float uSea; uniform float uCold; uniform float uTime;
void main() {
  vec2 at = vP.xz / uSize + 0.5;
  float px = max(length(dFdx(vP)), length(dFdy(vP)));
  vec3 m = texture2D(uMask, at).rgb;
  vec3 k = smoothstep(vec3(0.5) - clamp(px * 0.6, 0.12, 0.5), vec3(0.5) + clamp(px * 0.6, 0.12, 0.5), m);
  vec4 wide = noise(260.0), mid = noise(31.0), near = noise(5.3);
  float shore = uSea > 0.5 ? (texture2D(uShore, (at * 256.0 + 1.0) / ${SHORE}.0).r * 255.0 - 128.0) * 2.0 : -200.0;
  float grain = 1.0 - smoothstep(0.03, 0.2, px);

  vec3 paved = mix(vec3(0.70, 0.665, 0.61), vec3(0.735, 0.66, 0.55), uDry) * (0.86 + 0.2 * mid.r + 0.12 * wide.g);
  paved *= 1.0 - 0.14 * grain * max(line(fract(vP.x / 1.2), 0.0, 0.02, px), line(fract(vP.z / 1.2), 0.0, 0.02, px));
  vec3 grass = mix(vec3(0.29, 0.355, 0.155), vec3(0.49, 0.50, 0.275), smoothstep(0.25, 0.8, wide.g * 0.6 + mid.r * 0.45));
  grass = mix(grass, vec3(0.56, 0.52, 0.33), 0.35 * uDry * mid.g) * (0.78 + 0.42 * near.b);
  vec3 sand = mix(vec3(0.86, 0.79, 0.66), vec3(0.93, 0.87, 0.76), mid.r) * (0.94 + 0.1 * near.g);
  sand *= mix(1.0, 0.74, smoothstep(-15.0, -3.0, shore + (mid.g - 0.5) * 9.0));
  vec3 earth = mix(mix(vec3(0.52, 0.45, 0.32), vec3(0.72, 0.60, 0.44), uDry), mix(vec3(0.60, 0.54, 0.38), vec3(0.80, 0.69, 0.53), uDry), wide.r) * (0.84 + 0.3 * mid.g) * (0.94 + 0.12 * near.r);
  vec3 wood = mix(vec3(0.22, 0.27, 0.12), vec3(0.36, 0.36, 0.19), mid.r) * (0.8 + 0.4 * near.b);
  vec3 rock = mix(vec3(0.50, 0.47, 0.43), vec3(0.68, 0.64, 0.58), mid.b) * (0.8 + 0.4 * near.r);
  vec3 snow = vec3(0.95, 0.965, 0.98);

  vec3 water = vec3(0.0), shine = vec3(0.0);
  if (k.b > 0.0) {
    vec4 ripple = texture2D(uNoise, at * max(1.0, floor(uSize / 23.0 + 0.5)) + uTime * vec2(0.011, 0.008)), swell = texture2D(uNoise, at * max(1.0, floor(uSize / 90.0 + 0.5)) - uTime * vec2(0.004, 0.003));
    float far = smoothstep(1.0, 6.0, px);
    if (shore > -14.0) {
      float d = max(shore, 0.0) + (wide.r - 0.5) * 34.0 * smoothstep(5.0, 60.0, shore);
      water = mix(vec3(0.70, 0.83, 0.75), vec3(0.33, 0.73, 0.72), smoothstep(0.0, 26.0, d));
      water = mix(water, vec3(0.10, 0.54, 0.62), smoothstep(22.0, 90.0, d));
      water = mix(water, vec3(0.045, 0.34, 0.49), smoothstep(80.0, 235.0, d));
      water = mix(water, water * vec3(0.62, 0.66, 0.66) + vec3(0.08, 0.09, 0.08), uCold);
      water *= 0.9 + 0.2 * swell.g;
      // Waves roll in along the shore and break in patches; a thin rim of foam runs up the sand.
      float phase = d / 17.0 + (swell.r - 0.5) * 2.4 + uTime * 0.35, crest = fract(phase), patches = smoothstep(0.5, 0.68, texture2D(uNoise, at * max(1.0, floor(uSize / 420.0 + 0.5)) + floor(phase) * 0.37).g);
      float roll = smoothstep(0.0, 0.1, crest) * (1.0 - smoothstep(0.1, 0.5, crest)) * smoothstep(4.0, 14.0, d) * (1.0 - smoothstep(48.0, 74.0, d));
      float foam = roll * patches * smoothstep(0.25, 0.62, ripple.b + 0.5 * (0.5 - crest));
      foam = max(foam, 0.85 * smoothstep(0.35, 0.6, ripple.g) * (1.0 - smoothstep(1.0, 6.5, shore + (swell.b - 0.5) * 7.0)));
      water = mix(water, vec3(0.97, 0.985, 0.98), foam);
      water *= 1.0 + 0.1 * roll * (1.0 - patches);
    } else water = mix(vec3(0.17, 0.29, 0.27), vec3(0.25, 0.37, 0.34), mid.r);
    vec3 eye = normalize(uEye - vP), n = normalize(vec3((ripple.r + ripple.b - 1.0) * 0.22, 1.0, (ripple.g + swell.b - 1.0) * 0.22)), r = reflect(-eye, mix(n, vec3(0.0, 1.0, 0.0), far * 0.7));
    float fresnel = 0.03 + 0.55 * pow(1.0 - max(dot(eye, n), 0.0), 5.0);
    shine = vec3(0.42, 0.55, 0.70) * fresnel * k.b + vec3(1.0, 0.93, 0.78) * (pow(max(dot(r, uSun), 0.0), 90.0) * 0.9) * k.b;
  }
  vec3 low = mix(mix(paved, grass, k.r), mix(sand, earth, k.r), k.g), top = mix(mix(water, wood, k.r), mix(rock, snow, k.r), k.g);
  gl_FragColor = finish(mix(low, top, k.b), shine * (1.0 - k.r) * (1.0 - k.g));
}`

const laneVertex = /* glsl */ `${height}
attribute vec2 aAt; attribute vec2 aAcross; attribute vec4 aKind; attribute vec2 aLong;
varying vec2 vUv; varying vec4 vKind; varying vec2 vLong;
void main() {
  vUv = aAcross; vKind = aKind; vLong = aLong; vP = vec3(aAt.x, high(aAt), aAt.y); vN = slope(aAt); sunny();
  vec4 p = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
  // Only the depth moves towards the viewer, so streets never flicker with the land and nothing shifts sideways.
  vec3 to = uEye - vP; float l = length(to);
  vec4 q = projectionMatrix * modelViewMatrix * vec4(vP + to / l * min(l * 0.5, 1.1 * (1.0 + l / 250.0)), 1.0);
  gl_Position = vec4(p.xy, q.z / q.w * p.w, p.w);
}`
const laneFragment = /* glsl */ `${shared}
uniform sampler2D uMask;
varying vec2 vUv; varying vec4 vKind; varying vec2 vLong;
void main() {
  int kind = int(vKind.x + 0.5);
  float u = vUv.x, v = vUv.y, side = vKind.y, px = max(length(dFdx(vP)), length(dFdy(vP))), w = px * 0.7;
  vec4 mid = noise(31.0), near = noise(5.3);
  vec3 base; float seen = 1.0;
  if (kind == 0) {
    // Gravel in parks and fields, slabs in town.
    vec3 m = texture2D(uMask, vP.xz / uSize + 0.5).rgb, slabs = mix(vec3(0.735, 0.705, 0.655), vec3(0.76, 0.70, 0.60), uDry);
    slabs *= 1.0 - 0.1 * (1.0 - smoothstep(0.03, 0.2, px)) * max(line(fract(u / 0.8), 0.0, 0.03, px), line(fract(v / 0.8), 0.0, 0.03, px));
    base = mix(mix(vec3(0.70, 0.61, 0.49), vec3(0.76, 0.67, 0.53), uDry), vec3(0.66, 0.60, 0.51), mid.r);
    base = mix(base, slabs, max(vLong.y, 1.0 - smoothstep(0.35, 0.65, max(m.r, max(m.g, m.b))))) * (0.9 + 0.2 * near.r);
  }
  else if (kind == 1) {
    base = mix(vec3(0.735, 0.705, 0.655), vec3(0.76, 0.70, 0.60), uDry) * (0.9 + 0.16 * mid.r);
    base *= 1.0 - 0.1 * (1.0 - smoothstep(0.03, 0.2, px)) * line(fract(u / 0.8), 0.0, 0.03, px);
    base = mix(base, vec3(0.83, 0.815, 0.78), line(abs(u), vKind.z + 0.1, 0.1, w)); // kerb
  } else if (kind == 2) {
    base = mix(vec3(0.40, 0.395, 0.39), vec3(0.475, 0.465, 0.45), mid.r) * (0.92 + 0.16 * near.b);
    float a = abs(u);
    base *= 1.0 - 0.1 * line(a, side * 0.5, side * 0.16, 0.5); // worn by wheels
    float paint_ = 0.0, len = vLong.x; int marks = int(vLong.y + 0.5);
    if (len > 0.0) {
      float start = v - vKind.z, stop_ = len - v - vKind.w, d = min(start, stop_), many = float(marks & 7), road = side - ((marks & ${MARKS.margin}) > 0 ? ${MARGIN.toFixed(2)} : 0.0);
      bool first = start < stop_, oneway = (marks & ${MARKS.oneway}) > 0, crossing = (marks & (first ? ${MARKS.crossingAtStart} : ${MARKS.crossingAtEnd})) > 0;
      if (crossing) {
        float band = line(d, 2.1, 1.5, w);
        // Too far away for single stripes: their average.
        paint_ = mix(band * line(fract(u / 1.1), 0.5, 0.25, w / 1.1) * (1.0 - smoothstep(side - 0.5, side - 0.3, a)), band * 0.42, smoothstep(0.35, 0.8, px));
        // Only those who arrive have to stop.
        paint_ = max(paint_, line(d, 5.0, 0.2, w) * (oneway ? (first ? 0.0 : 1.0) : step(0.0, (first ? -1.0 : 1.0) * u)) * step(a, road));
      }
      float open_ = smoothstep(0.0, 0.5, d - (crossing ? 5.4 : 0.6)), wide = 2.0 * road / max(many, 1.0), at = (u + road) / wide, dash = line(fract(v / 9.0), 0.25, 0.2, w / 9.0);
      if (many > 1.5) {
        // Lines between the lanes; where four or more run both ways, a double one in the middle.
        bool middle = !oneway && many > 3.5 && a < wide * 0.5;
        paint_ = max(paint_, open_ * (middle ? line(a, 0.16, 0.06, w) : line(abs(fract(at + 0.5) - 0.5) * wide, 0.0, 0.07, w) * step(a, road - wide * 0.5) * dash));
      }
      if (road < side) paint_ = max(paint_, open_ * 0.8 * line(a, road, 0.05, w) * ((marks & ${MARKS.shoulder}) > 0 ? 1.0 : line(fract(v / 5.7), 0.0, 0.09, w / 5.7) + line(fract(v / 5.7), 1.0, 0.09, w / 5.7)));
    }
    base = mix(base, vec3(0.88, 0.875, 0.85), paint_ * 0.82 * (0.75 + 0.35 * near.r));
  } else if (kind == 3) {
    base = vec3(0.46, 0.42, 0.375) * (0.75 + 0.5 * near.b);
    base = mix(base, vec3(0.62, 0.59, 0.55), line(fract(v / 0.7), 0.5, 0.18, px / 0.7) * step(abs(u), 1.3) * (1.0 - smoothstep(0.2, 0.5, px)));
    float steel = line(abs(u), 0.72, 0.06, w);
    base = mix(base, vec3(0.70, 0.69, 0.68), steel);
    if (vLong.y > 0.5) seen = steel; // laid into a street
  } else if (kind == 7) {
    base = mix(vec3(0.70, 0.68, 0.64), vec3(0.62, 0.59, 0.55), mid.g) * (0.92 + 0.14 * near.b);
    base *= 1.0 - 0.16 * (1.0 - smoothstep(0.03, 0.2, px)) * line(fract(v / 2.6), 0.5, 0.008, px / 2.6);
  } else if (kind == 8) {
    // Two marked bays between every pair of lines, oil stains where engines stand.
    base = mix(vec3(0.40, 0.395, 0.39), vec3(0.46, 0.45, 0.435), mid.r) * (0.92 + 0.16 * near.b);
    base *= 1.0 - 0.12 * line(fract(v / 2.5), 0.5, 0.16, 0.12);
    base = mix(base, vec3(0.88, 0.875, 0.85), line(fract(v / 2.5 + 0.5), 0.5, 0.022, px / 2.5) * 0.8 * (0.75 + 0.35 * near.r));
  } else if (kind == 9) {
    base = mix(vec3(0.24, 0.66, 0.76), vec3(0.42, 0.80, 0.86), near.b);
  } else {
    vec2 p = abs(vUv), h = vKind.yz; float mark = 0.0, t = kind == 5 ? 0.09 : 0.05;
    #define BORDER(size) max(line(p.x, size.x, t, w) * step(p.y, size.y + t), line(p.y, size.y, t, w) * step(p.x, size.x + t))
    if (kind == 4) {
      vec2 c = vec2(11.885, 5.485) * min(1.0, min(h.x / 13.0, h.y / 6.2)); float s = c.x / 11.885;
      base = mix(vec3(0.33, 0.49, 0.36), vec3(0.62, 0.37, 0.295), step(p.x, c.x + 0.9 * s) * step(p.y, c.y + 0.5 * s));
      mark = max(max(BORDER(c), line(p.y, 4.115 * s, t, w) * step(p.x, c.x)), max(line(p.x, 6.4 * s, t, w) * step(p.y, 4.115 * s), line(p.y, 0.0, t, w) * step(p.x, 6.4 * s)));
      base = mix(base, vec3(0.13), line(p.x, 0.0, 0.07, w) * step(p.y, c.y + 0.9)); // net
    } else if (kind == 5) {
      vec2 c = h - 0.05 * h.y - 0.6; float s = c.x / 52.0;
      base = mix(vec3(0.335, 0.43, 0.195), vec3(0.385, 0.48, 0.23), step(0.5, fract(vUv.x / (h.x / 7.0)))) * (0.88 + 0.22 * near.b);
      mark = max(max(BORDER(c), line(p.x, 0.0, t, w) * step(p.y, c.y)), line(length(vUv), 9.15 * s, t, w));
      vec2 q = vec2(c.x - p.x, p.y);
      mark = max(mark, max(line(q.x, 16.5 * s, t, w) * step(q.y, 20.1 * s), line(q.y, 20.1 * s, t, w) * step(q.x, 16.5 * s) * step(0.0, q.x)));
      mark = max(mark, max(line(q.x, 5.5 * s, t, w) * step(q.y, 9.1 * s), line(q.y, 9.1 * s, t, w) * step(q.x, 5.5 * s) * step(0.0, q.x)));
    } else {
      vec2 c = h - 0.8; float s = c.x / 14.0; vec2 q = vec2(c.x - p.x, p.y);
      base = mix(vec3(0.25, 0.42, 0.52), vec3(0.69, 0.40, 0.29), step(p.x, c.x) * step(p.y, c.y));
      base = mix(base, vec3(0.25, 0.42, 0.52), step(0.0, q.x) * step(q.x, 5.8 * s) * step(q.y, 2.45 * s));
      mark = max(max(BORDER(c), line(p.x, 0.0, t, w) * step(p.y, c.y)), max(line(length(vUv), 1.8 * s, t, w), line(length(vec2(q.x - 1.6 * s, q.y)), 6.75 * s, t, w) * step(0.0, q.x) * step(p.y, c.y)));
    }
    base = mix(base * (0.94 + 0.12 * mid.r), vec3(0.92), mark * 0.85);
  }
  gl_FragColor = finish(base, vec3(0.0));
  gl_FragColor.a *= seen;
}`

const grid = (() => {
  const at = new Float32Array(SIDE * SIDE * 3), index: number[] = []
  for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
    at.set([i / GRID - 0.5, 0, j / GRID - 0.5], (j * SIDE + i) * 3)
    if (i < GRID && j < GRID) { const a = j * SIDE + i; index.push(a, a + SIDE, a + 1, a + 1, a + SIDE, a + SIDE + 1) }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(at, 3))
  g.setIndex(index)
  return g
})()

const carMaterial = new ShaderMaterial({ vertexShader: treeMaterial.vertexShader, fragmentShader: treeMaterial.fragmentShader, side: DoubleSide, vertexColors: true, uniforms: { ...treeMaterial.uniforms, uColor: { value: new Color(1, 1, 1) } } })
type V3 = [number, number, number]
/** A slice across a car: place along it, bottom, top, half width at the bottom and at the top. */
type Slice = [number, number, number, number, number]
const carShape = (() => {
  const at: number[] = [], tint: number[] = [], paint: V3 = [1, 1, 1], glass: V3 = [0.06, 0.07, 0.08]
  const face = (corners: V3[], color: V3) => { for (let i = 2; i < corners.length; i++) for (const p of [corners[0], corners[i - 1], corners[i]]) { at.push(...p); tint.push(...color) } }
  const hull = (slices: Slice[], side: V3, top: V3[]) => {
    const [first, ...rest] = slices.map(([z, y0, y1, w0, w1]): V3[] => [[-w0, y0, z], [-w1, y1, z], [w1, y1, z], [w0, y0, z]])
    face(first, side)
    rest.reduce((a, b, i) => { face([a[0], b[0], b[1], a[1]], side); face([a[1], b[1], b[2], a[2]], top[i % top.length]); face([a[2], b[2], b[3], a[3]], side); return b }, first)
    face([...rest[rest.length - 1]].reverse(), side)
  }
  face([[-1.02, 0.05, -2.3], [-1.02, 0.05, 2.3], [1.02, 0.05, 2.3], [1.02, 0.05, -2.3]], [0.03, 0.03, 0.035]) // its shadow
  hull([[-2.16, 0.4, 0.62, 0.72, 0.66], [-1.95, 0.26, 0.79, 0.87, 0.78], [-0.85, 0.24, 0.93, 0.9, 0.84], [1.7, 0.24, 0.96, 0.9, 0.84], [2.05, 0.28, 0.9, 0.87, 0.8], [2.16, 0.42, 0.7, 0.76, 0.72]], paint, [paint])
  hull([[-1.0, 0.9, 0.92, 0.78, 0.76], [-0.25, 0.9, 1.42, 0.8, 0.62], [1.0, 0.9, 1.44, 0.8, 0.62], [1.85, 0.92, 0.95, 0.78, 0.74]], glass, [glass, paint, glass])
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    const disc = (r: number, out: number, n: number) => Array.from({ length: n }, (_, k): V3 => { const t = (k / n) * 6.2832 * x; return [x * out, 0.31 + Math.sin(t) * r, z * 1.32 - Math.cos(t) * r] })
    face(disc(0.32, 0.905, 8), [0.05, 0.05, 0.05])
    face(disc(0.18, 0.915, 6), [0.5, 0.5, 0.52])
    face([[x * 0.42, 0.56, z * 2.17], [x * 0.68, 0.56, z * 2.17], [x * 0.68, 0.68, z * 2.13], [x * 0.42, 0.68, z * 2.13]], z < 0 ? [1.1, 1.1, 1.05] : [0.6, 0.06, 0.05])
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3))
  g.setAttribute('color', new BufferAttribute(new Float32Array(tint), 3))
  g.setAttribute('uv', new BufferAttribute(new Float32Array((at.length / 3) * 2).fill(0.9), 2)) // the plain patch of the tree picture
  g.computeVertexNormals()
  return g
})()
const PAINTS = ['#e9e9e6', '#e9e9e6', '#b9bcc0', '#7d8287', '#3c4046', '#1d1f22', '#23395c', '#8c1f1c', '#6b7a83']

/** Cars are drawn in blocks, so those outside of the picture cost nothing. */
export const CAR_BLOCKS = 6
/** `above`: on top of buildings. */
interface CarBlock { mesh: InstancedMesh; rows: number[]; x: number; z: number; above: boolean }
export interface GroundTile { group: Group; sun: ReturnType<typeof sunPlaces>; cars: CarBlock[]; heights: Float32Array; at: (x: number, z: number) => number; sea: boolean; eye: Vector3; fade: { value: number }; settle: () => void; dispose: () => void }

export const seaTime = { value: 0 }
export const groundMaterials = (uniforms: ShaderMaterial['uniforms']) => [
  new ShaderMaterial({ vertexShader: landVertex, fragmentShader: landFragment, transparent: true, side: DoubleSide, uniforms }),
  new ShaderMaterial({ vertexShader: laneVertex, fragmentShader: laneFragment, transparent: true, depthWrite: false, side: DoubleSide, uniforms }),
]
export function makeGround(f: Floor, size: number): GroundTile {
  const heights = new Float32Array(SIDE * SIDE), relief = new DataTexture(heights, SIDE, SIDE, RedFormat, FloatType)
  relief.minFilter = relief.magFilter = NearestFilter
  relief.needsUpdate = true
  const mask = new Texture(f.mask)
  mask.flipY = false
  mask.minFilter = LinearMipmapLinearFilter
  mask.anisotropy = 4
  mask.needsUpdate = true
  const shore = new DataTexture(f.shore ?? new Uint8Array(SHORE * SHORE), SHORE, SHORE, RedFormat)
  shore.minFilter = shore.magFilter = LinearFilter
  shore.unpackAlignment = 1
  shore.needsUpdate = true
  const open = new Texture(f.open), sun = sunPlaces()
  open.flipY = false
  open.minFilter = LinearFilter
  open.generateMipmaps = false
  open.needsUpdate = true
  const eye = new Vector3(), fade = { value: 1 }
  const both = { ...sunUniforms, ...sun, uOpen: { value: open }, uHeights: { value: relief }, uSize: { value: size }, uEye: { value: eye }, uSun: uniforms.uSun, uNoise: { value: noiseTexture() }, uFade: fade, uDry: { value: f.dry ? 1 : 0 } }
  const [land, lane] = groundMaterials({ ...both, uMask: { value: mask }, uShore: { value: shore }, uSea: { value: f.sea && f.shore ? 1 : 0 }, uCold: { value: Math.max(0, Math.min(1, (Math.abs(f.lat) - 44) / 8)) }, uTime: seaTime })
  const floor = new Mesh(grid, land), g = new BufferGeometry(), n = f.lanes.length / LANE_STRIDE
  const take = (from: number, count: number) => {
    const out = new Float32Array(n * count)
    for (let i = 0; i < n; i++) for (let k = 0; k < count; k++) out[i * count + k] = f.lanes[i * LANE_STRIDE + from + k]
    return new BufferAttribute(out, count)
  }
  g.setAttribute('aAt', take(0, 2)); g.setAttribute('aAcross', take(2, 2)); g.setAttribute('aKind', take(4, 4)); g.setAttribute('aLong', take(8, 2))
  g.setIndex(new BufferAttribute(f.laneIndex, 1))
  const streets = new Mesh(g, lane), group = new Group()
  floor.frustumCulled = streets.frustumCulled = false
  streets.renderOrder = 1
  group.add(floor, streets)
  const blocks = new Map<number, number[]>(), block = (v: number) => Math.max(0, Math.min(CAR_BLOCKS - 1, Math.floor((v / size + 0.5) * CAR_BLOCKS)))
  for (let i = 0; i < f.cars.length; i += CAR_STRIDE) {
    const b = block(f.cars[i + 1]) * CAR_BLOCKS + block(f.cars[i]) + (f.cars[i + 4] ? CAR_BLOCKS ** 2 : 0)
    if (!blocks.get(b)?.push(i)) blocks.set(b, [i])
  }
  const paint = new Color(), middle = (b: number) => ((b + 0.5) / CAR_BLOCKS - 0.5) * size
  const cars = [...blocks].map(([b, rows]): CarBlock => {
    const mesh = new InstancedMesh(carShape, carMaterial, rows.length)
    rows.forEach((i, k) => mesh.setColorAt(k, paint.set(PAINTS[Math.floor(f.cars[i + 3] * PAINTS.length) % PAINTS.length])))
    return { mesh, rows, x: middle(b % CAR_BLOCKS), z: middle(Math.floor(b / CAR_BLOCKS) % CAR_BLOCKS), above: b >= CAR_BLOCKS ** 2 }
  })
  const o = new Object3D()
  /** Height of the drawn ground; the same sum as `high` in the shader. */
  const at = (x: number, z: number) => {
    const gx = Math.min(GRID, Math.max(0, (x / size + 0.5) * GRID)), gz = Math.min(GRID, Math.max(0, (z / size + 0.5) * GRID)), a = Math.min(GRID - 1, Math.floor(gx)), b = Math.min(GRID - 1, Math.floor(gz)), u = gx - a, v = gz - b
    const k = b * SIDE + a, low = u + v < 1, corner = heights[low ? k : k + SIDE + 1]
    return corner + (heights[k + 1] - corner) * (low ? u : 1 - v) + (heights[k + SIDE] - corner) * (low ? v : 1 - u)
  }
  return {
    group, cars, sun, heights, at, sea: f.sea && !!f.shore, eye, fade,
    settle() {
      relief.needsUpdate = true
      for (const { mesh, rows } of cars) {
        rows.forEach((i, k) => {
          const [x, z, turn, , up, ax, az] = f.cars.subarray(i)
          o.position.set(x, at(ax, az) + up, z)
          o.rotation.y = turn
          o.updateMatrix()
          mesh.setMatrixAt(k, o.matrix)
        })
        mesh.instanceMatrix.needsUpdate = true
        mesh.boundingSphere = null // worked out again from the new heights
      }
    },
    dispose() { for (const t of [relief, mask, shore, open]) t.dispose(); f.mask.close(); f.open.close(); land.dispose(); lane.dispose(); g.dispose(); for (const c of cars) c.mesh.dispose() },
  }
}
