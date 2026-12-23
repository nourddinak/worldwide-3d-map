import { Color, DoubleSide, Matrix4, FrontSide, KeepStencilOp, NotEqualStencilFunc, ReplaceStencilOp, ShaderMaterial, Vector2, Vector3, type DepthTexture, type Texture } from 'three'

/** Shared by every tile, so changing one value restyles all buildings at once. */
export const uniforms = {
  uSun: { value: new Vector3(-0.55, 0.62, 0.5).normalize() },
  uNight: { value: 0 },
  uMoon: { value: new Color('#ffffff') },
  uTint: { value: new Color('#ffffff') },
  uTintMix: { value: 0 },
  uOpacity: { value: 1 },
  uShadow: { value: 0.32 },
}

/** Depth as seen from the sun: a sharp picture of the middle of the view and a coarse one of the wide surroundings. `uStep` is how many metres one dot of each covers, `uSoft` blurs the edge of a shadow. */
export const sunUniforms = { uSunMap: { value: null as DepthTexture | null }, uFarMap: { value: null as DepthTexture | null }, uStep: { value: new Vector2(1, 1) }, uSoft: { value: 0 }, uSunOn: { value: 0 } }
/** Where a tile lies in those two pictures. */
export const sunPlaces = () => ({ uSunAt: { value: new Matrix4() }, uFarAt: { value: new Matrix4() } })
/** The tree picture is filled in by trees.ts; the holes between leaves let the sun through. */
export const sunMaterial = new ShaderMaterial({
  side: DoubleSide, colorWrite: false, uniforms: { uSheet: { value: null as Texture | null } },
  vertexShader: /* glsl */ `
    attribute float aElev; varying vec2 vUv;
    void main() {
      vUv = uv;
      #ifdef USE_INSTANCING
        vec4 p = instanceMatrix * vec4(position, 1.0);
      #else
        vec4 p = vec4(position.x, position.y + aElev, position.z, 1.0);
      #endif
      gl_Position = projectionMatrix * modelViewMatrix * p;
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D uSheet; varying vec2 vUv;
    void main() {
      #ifdef USE_INSTANCING
        if (texture2D(uSheet, vUv).a < 0.38) discard;
      #endif
      gl_FragColor = vec4(1.0);
    }`,
})
/** Shared by walls and ground, so both sit in the same light. */
export const light = /* glsl */ `
vec3 daylight(vec3 n, float sun, float open_) { return mix(vec3(0.31, 0.29, 0.275), vec3(0.44, 0.51, 0.62), n.y * 0.5 + 0.5) * open_ + vec3(1.10, 1.0, 0.83) * sun * mix(0.78, 1.0, open_); }
// Deeper shade and richer colours, as a good camera would show them; colours that are strong already, like brick, calm down instead.
vec3 grade(vec3 c, float strength) {
  float strong = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  c = clamp(mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, 1.0 + strength * (0.6 - 1.7 * strong)), 0.0, 1.0);
  return mix(c, c * c * (3.0 - 2.0 * c), strength);
}
vec3 tone(vec3 c) { return grade(sqrt(c / (1.0 + c * 0.16) * 1.08), 0.34); }`
/** 1 in the sun, 0 in the shade; `vSunAt` and `vFarAt` say where to look. */
export const sunlit = /* glsl */ `
uniform highp sampler2DShadow uSunMap; uniform highp sampler2DShadow uFarMap; uniform float uSunOn; uniform float uSoft;
varying vec3 vSunAt; varying vec3 vFarAt;
float sunlit() {
  if (uSunOn < 0.5) return 1.0;
  vec2 q = abs(vSunAt.xy - 0.5), f = abs(vFarAt.xy - 0.5);
  float edge = smoothstep(0.5, 0.46, max(q.x, q.y)), s = 1.0;
  if (edge < 1.0 && max(f.x, f.y) < 0.5) s = textureLod(uFarMap, vFarAt, 0.0);
  if (edge <= 0.0) return s;
  float near = 0.0;
  near += textureLod(uSunMap, vSunAt + vec3(-uSoft, -uSoft, 0.0), 0.0); near += textureLod(uSunMap, vSunAt + vec3(uSoft, -uSoft, 0.0), 0.0);
  near += textureLod(uSunMap, vSunAt + vec3(-uSoft, uSoft, 0.0), 0.0); near += textureLod(uSunMap, vSunAt + vec3(uSoft, uSoft, 0.0), 0.0);
  return mix(s, near * 0.25, edge);
}`

const vertex = /* glsl */ `
attribute vec4 aNormal; attribute vec4 aInfo; attribute vec4 aColor; attribute float aElev;
uniform float uGrow; uniform vec3 uEye;
varying vec3 vN; varying vec2 vUv; varying vec4 vInfo; varying vec4 vColor; varying vec3 vP; varying vec3 vToEye; varying vec3 vSunAt; varying vec3 vFarAt;
uniform mat4 uSunAt; uniform mat4 uFarAt; uniform vec2 uStep; uniform vec3 uSun;
void main() {
  vN = aNormal.xyz; vUv = uv; vInfo = aInfo; vColor = vec4(aColor.rgb, aColor.a * 255.0); vP = position;
  vec3 p = vec3(position.x, (position.y > 0.0 ? position.y * uGrow : position.y) + aElev, position.z);
  vToEye = uEye - p;
  // A step away from the wall keeps it from shading itself.
  vec3 off = aNormal.xyz + uSun * 0.65;
  vSunAt = (uSunAt * vec4(p + off * uStep.x, 1.0)).xyz; vFarAt = (uFarAt * vec4(p + off * uStep.y, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`

const fragment = /* glsl */ `
uniform vec3 uSun; uniform float uNight; uniform vec3 uMoon; uniform vec3 uTint; uniform float uTintMix; uniform float uOpacity;
uniform sampler2D uPhoto; uniform float uHasPhoto; uniform float uSize;
varying vec3 vN; varying vec2 vUv; varying vec4 vInfo; varying vec4 vColor; varying vec3 vP; varying vec3 vToEye;
${light}
${sunlit}
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// 1 inside the rectangle a..b, softened by about one pixel so windows never shimmer
float box(vec2 p, vec2 a, vec2 b, vec2 w) {
  vec2 s = smoothstep(a - w, a + w, p) * (1.0 - smoothstep(b - w, b + w, p));
  return s.x * s.y;
}
float line(float x, float at, float half_, float w) { return smoothstep(at - half_ - w, at - half_ + w, x) * (1.0 - smoothstep(at + half_ - w, at + half_ + w, x)); }

// What glass mirrors: the sky, or the houses across the street with their uneven roofline.
vec3 mirror(vec3 r) {
  vec3 hit = vP + r * (36.0 / max(length(r.xz), 0.08));
  vec2 lot = floor(hit.xz / 15.0);
  vec3 up = mix(vec3(0.60, 0.70, 0.79), vec3(0.14, 0.31, 0.60), smoothstep(0.0, 0.7, r.y));
  vec3 town = mix(vec3(0.30, 0.27, 0.23), vec3(0.20, 0.22, 0.25), hash(lot + 3.0)) * (0.75 + 0.35 * step(0.45, fract(hit.y / 3.1))) * smoothstep(-6.0, 6.0, hit.y);
  float top = 9.0 + 20.0 * hash(lot);
  return mix(town, up, smoothstep(top - 1.0, top + 1.0, hit.y));
}

// Graphics drivers need many seconds to build code that is repeated. So every material and every kind of window only describes itself, and each is drawn in one place.
void main() {
  // Walls say in the same number what they are covered with: 1 boards, 2 brick, 3 timber over a plastered ground floor, 4 rough stone, 5 the open floors of a car park.
  int code = int(vInfo.x + 0.5), type = code & 15, cloth = code >> 4;
  float seed = vInfo.y / 255.0, floors = vInfo.z, extra = vInfo.w, cells = vColor.a;
  vec3 n = normalize(vN), eye = normalize(vToEye);
  float away = length(vToEye);
  vec3 paint = vColor.rgb * (0.95 + 0.1 * hash(vec2(seed * 97.0, 4.0)));
  vec3 base = paint; float pane = 0.0, shade = 1.0, open_ = 1.0, ao = 1.0;
  vec2 w = clamp(fwidth(vUv) * 0.75, 0.0005, 0.6);
  float detail = 1.0 - smoothstep(0.2, 0.55, max(w.x, w.y));
  // How the wall runs in space, and how many metres one window column and one floor measure.
  vec3 dx = dFdx(vP), dy = dFdy(vP); vec2 ux = dFdx(vUv), uy = dFdy(vUv);
  float det = ux.x * uy.y - ux.y * uy.x;
  det = abs(det) < 1e-9 ? 1e-9 : det;
  vec3 along = (dx * uy.y - dy * ux.y) / det, upward = (dy * ux.x - dx * uy.x) / det;
  float metre = clamp(length(along), 0.2, 30.0), tall = clamp(length(upward), 0.3, 12.0), px = max(length(dx), length(dy));
  // One metre in window units, and how far the view and the sun's rays move sideways for every metre they go into the wall.
  vec2 unit = 1.0 / vec2(metre, tall);
  vec2 slant = vec2(dot(eye, along) * unit.x, dot(eye, upward) * unit.y) * unit / max(dot(n, eye), 0.22);
  vec2 beam = vec2(dot(uSun, along) * unit.x, dot(uSun, upward) * unit.y) * unit / max(dot(n, uSun), 0.12);
  float lit = 0.0, share = 0.0, gloss = 0.0, awning = 0.0, blind = 0.0;
  vec3 inside_ = vec3(0.05, 0.055, 0.065), litColor = vec3(1.0, 0.78, 0.46), blindColor = vec3(0.6), white = vec3(0.92, 0.915, 0.9);
  bool wall = type < 10, clay = paint.r > paint.b * 1.45;

  // ---- What it is made of: pieces laid in rows, with their size, the joints between them as a share of a piece, how far every other row is shifted,
  // how much pieces differ, how dark the joints are, the shadow of the row above, and how round each piece is.
  vec2 at = vec2(vUv.x * metre, vP.y), piece = vec2(1e3), gap = vec2(0.0), stain = at * vec2(0.45, 0.1);
  float odd = 0.0, vary = 0.0, dark = 0.0, lap = 0.0, curve = 0.0, blot = 0.1;
  if (type == 11) {
    // Pitched roofs: metres along the gutter and up the slope. Weather runs down the slope.
    at = vUv; stain = at * vec2(0.8, 0.13); blot = 0.18;
    if (cells > 0.5) { piece.x = 0.5; gap.x = 0.07; dark = 0.24; }
    else { piece = vec2(clay ? 0.24 : 0.3, 0.34); lap = 0.3; vary = 0.24; if (clay) curve = 0.36; else { odd = 0.5; gap.x = 0.05; dark = 0.13; } }
  } else if (type == 12) { at = vUv * vec2(metre, tall); piece = vec2(0.28, 0.25); odd = 0.5; gap = vec2(0.04, 0.06); vary = 0.22; dark = 0.24; }
#ifndef FINE
  else if (type == 10) {
    // Flat roofs, measured in metres from the middle of the building along its walls: sheets over halls, zinc with standing seams, clay tiles, or rolls of felt.
    int finish = int(cells + 0.5);
    at = vUv; stain = at * vec2(0.07, 0.3); blot = 0.12;
    if (finish == 1) { piece.x = 0.5; gap.x = 0.16; dark = 0.16; }
    else if (finish == 2) { piece = vec2(0.65, 7.0); gap = vec2(0.05, 0.004); vary = 0.12; dark = 0.22; }
    else if (finish == 3) { piece = vec2(0.42); gap = vec2(0.05); vary = 0.14; dark = 0.12; }
    else if (finish == 4) { piece = vec2(7.5); gap = vec2(0.005); vary = 0.05; dark = 0.2; }
    else { piece = vec2(8.0, 1.1); gap = vec2(0.004, 0.03); odd = 0.37; vary = 0.08; dark = 0.14; }
  } else if (type == 9) { piece = vec2(1.1, 0.55); odd = 0.5; gap = vec2(0.02, 0.04); vary = 0.14; dark = 0.16; }
  else if (type == 2) { piece.y = 0.52; gap.y = 0.05; dark = vUv.y < 2.0 ? 0.2 : 0.06; }
  else if (cloth == 5) { piece = vec2(metre, tall); gap = vec2(0.004, 0.006); dark = 0.25; blot = 0.16; }
  else if (type == 8) { if (seed < 0.55) { piece.x = 0.57; curve = 0.16; } else { piece = vec2(metre, tall); gap = vec2(0.006, 0.012); dark = 0.2; } }
  else if (type == 4 || (type > 0 && cloth == 2)) { piece = vec2(0.42, 0.15); odd = 0.5; gap = vec2(0.03, 0.08); vary = 0.26; dark = -0.3; }
  else if (type > 0 && cloth == 1) { piece = vec2(3.7, 0.2); odd = 0.37; gap = vec2(0.002, 0.09); vary = 0.06; dark = 0.22; }
  else if (type > 0 && cloth == 3) {
    // Some are wood down to the footing, the others from the first floor up.
    float low = 1.0 - smoothstep(-0.05, 0.05, vP.y - (seed < 0.45 ? 2.8 : 0.6));
    base = mix(base, vec3(0.90, 0.875, 0.83), low);
    piece = vec2(3.7, 0.24); odd = 0.37; gap = vec2(0.002, 0.08); vary = 0.24 * (1.0 - low); dark = 0.35 * (1.0 - low);
  } else if (type > 0 && cloth == 4) { piece = vec2(0.62, 0.36); odd = 0.4; gap = vec2(0.05, 0.06); vary = 0.34; dark = 0.2; }
#endif
  vec2 g = at / piece, soft = px / piece;
  float row = floor(g.y), near = 1.0 - smoothstep(0.15, 0.55, max(soft.x, soft.y));
  g.x += odd * mod(row, 2.0);
  vec2 joint = 1.0 - smoothstep(gap - soft, gap + soft + 1e-4, abs(fract(g + 0.5) - 0.5));
  base *= 1.0 + near * vary * (hash(vec2(floor(g.x), row) + floor(seed * 90.0)) - 0.5);
  base *= 1.0 - near * (dark * max(joint.x, joint.y) + lap * smoothstep(0.72, 1.0, 1.0 - fract(g.y)) + curve * smoothstep(0.3, 1.0, abs(fract(g.x) - 0.5) * 2.0));
  base *= 1.0 - 0.5 * blot + blot * noise(stain + seed * 40.0);

  // ---- The one opening this piece of wall can have: its rectangle, how deep the pane sits, the surround in metres, glazing bars, shutters, and something in front of it.
  vec2 cell = floor(vUv), p = fract(vUv), lo = vec2(0.0), hi = vec2(0.0), glassLo = vec2(-9.0), glassHi = vec2(9.0), bars = vec2(0.0), frontLo = vec2(0.0), frontHi = vec2(0.0);
  float deep = 0.0, rim = 0.0, clear = 1.0, front = 0.0, leafWide = 0.0;
  vec3 stone = base, frame = white, frontColor = base, leaf = base;
  float r = hash(cell + seed * 91.0), col = hash(vec2(cell.x, seed * 57.0));

  if (type == 10 || type == 11) {
    if (uHasPhoto > 0.5) {
      // The aerial photo colours roofs from far away only. Closer up it is a blur of roofs and shadows that makes clean edges look molten.
      vec3 photo = textureLod(uPhoto, vP.xz / uSize + 0.5, max(0.0, log2(px * 1024.0 / uSize))).rgb;
      base = mix(base, clamp(photo * 1.15 + 0.06, 0.0, 1.0), 0.45 * smoothstep(0.5, 1.6, px));
    }
    if (type == 11) {
      // Rows further off, where single tiles melt together. floors holds the way up to the ridge in eighths.
      float mid = 1.0 - smoothstep(0.15, 0.6, px);
      base *= 1.0 - (mid - near * 0.7) * 0.1 * step(0.5, fract(vUv.y / 0.68)) - 0.22 * mid * line(floors / 8.0 - vUv.y, 0.34, 0.05, px);
      ao = mix(0.84, 1.0, smoothstep(0.0, 1.2, vUv.y));
    } else {
      // Patches of newer and older roofing, strips that let daylight into halls, and shade along the edge.
      float mend = hash(floor((vUv + seed * 31.0) / vec2(7.3, 4.6)) + seed), edge = min(floors - abs(vUv.x), extra - abs(vUv.y));
      base *= 1.0 + 0.045 * (step(0.8, mend) - step(mend, 0.14));
      if (cells > 0.5 && cells < 1.5) base = mix(base, vec3(0.78, 0.85, 0.87), 0.7 * line(fract(vUv.x / 9.0 + seed), 0.5, 0.06, px / 9.0) * step(2.0, edge) * step(0.35, seed));
      ao = mix(0.68, 1.0, smoothstep(-0.2, 1.7, edge));
    }
  } else if (type == 12) {
    // Slate storey with a dormer window in every column, under a small lead roof.
    if (cells > 0.5) {
      lo = vec2(0.32, 0.16); hi = vec2(0.68, 0.74); rim = 0.2; stone = vec3(0.88, 0.85, 0.79); frame = vec3(0.93); bars.x = 2.0; deep = 0.22;
      frontLo = vec2(0.2, 0.84); frontHi = vec2(0.8, 0.93); frontColor = vec3(0.50, 0.53, 0.57); front = 1.0;
    }
    share = 0.12; lit = step(r, 0.28);
  } else if (type == 0 && cloth > 0) {
    if (cloth == 1) { share = 0.85; gloss = 1.0; pane = 0.85; inside_ = vec3(0.10, 0.13, 0.15); }
    else if (cloth == 2) {
      // Solar panels.
      base = mix(vec3(0.10, 0.13, 0.22), vec3(0.55, 0.58, 0.62), max(line(fract(vUv.x), 0.0, 0.03, w.x), line(fract(vUv.y), 0.0, 0.03, w.y)) * detail);
      pane = 0.5; share = 0.5; gloss = 1.0; inside_ = vec3(0.012, 0.018, 0.05);
    }
#ifdef FINE
  } else if (type == 13) {
    // Wrought iron: bars up close, an even grey-dark veil from afar.
    float bar = max(line(fract(vUv.x * 7.0), 0.5, 0.09, w.x * 7.0), max(line(vUv.y, 0.95, 0.04, w.y), line(vUv.y, 0.12, 0.03, w.y)));
    float close_ = 1.0 - smoothstep(0.02, 0.06, px);
    if (close_ > 0.5 && bar < 0.4) discard;
    base = mix(mix(paint, vec3(0.1), 0.55), vec3(0.09, 0.095, 0.1), close_);
  } else if (type == 14) {
    base = mix(paint, vec3(0.93, 0.9, 0.84), step(0.5, fract(vUv.x * 0.9)) * step(0.45, seed));
    awning = 1.0;
#else
  } else if (type == 15 || cells < 0.5) {
    // Iron, and walls without windows.
  } else if (detail <= 0.0 && px > 0.3) {
    // Too far for windows to show: only the wall's average look matters, which saves most of the work in a wide view.
    share = type == 6 ? 0.8 : type == 3 ? 0.4 : type == 7 ? 0.42 : type == 2 ? 0.27 : type == 4 ? 0.24 : type == 1 ? 0.2 : type == 5 ? 0.2 : 0.06;
    if (type == 6) { inside_ = paint * paint * 0.42; base = mix(paint * 0.75, vec3(0.16, 0.18, 0.2), 0.5); gloss = 1.0; }
    if (cloth == 5) { base *= 0.6; share = 0.0; }
  } else if ((vUv.y >= 0.0 || type < 8) && cell.y < floors) {
    // On a slope the downhill side shows floors below the front door. They count from 64, so none of them gets a door or a shop.
    if (cell.y < 0.0) cell.y += 64.0;
    bool shop = type != 1 && extra > 0.5 && cell.y < 0.5;
    lit = step(r, 0.34);
    if (r > 0.17) litColor = vec3(1.0, 0.86, 0.64);

    if (shop) {
      // Shopfront: wide glass under a painted sign, with a lit room behind it.
      vec3 sign_ = seed < 0.25 ? vec3(0.13, 0.27, 0.24) : seed < 0.5 ? vec3(0.42, 0.13, 0.12) : seed < 0.75 ? vec3(0.13, 0.17, 0.27) : vec3(0.23, 0.2, 0.17);
      base = mix(base, sign_, (1.0 - smoothstep(0.94 - w.y, 0.94 + w.y, p.y)) * detail);
      lo = vec2(0.05, 0.08); hi = vec2(0.95, 0.74); stone = sign_; frame = sign_ * 0.8; bars.x = 2.0; deep = 0.3;
      inside_ = vec3(0.17, 0.145, 0.11) * (0.6 + 0.9 * hash(vec2(floor(vUv.x * 5.0), seed)));
      lit = 1.0; share = 0.5; litColor = vec3(1.0, 0.88, 0.68);
    } else if (type == 1) {
      // extra: door column + 1, plus 128 when the garage takes the first two columns, plus 64 when it takes the last two.
      float door = mod(extra, 64.0), left = step(127.5, extra), right = step(63.5, mod(extra, 128.0)), gx = left > 0.5 ? vUv.x * 0.5 : (vUv.x - cells + 2.0) * 0.5;
      share = 0.2; stone = white; rim = 0.12;
      if (left + right > 0.5 && cell.y < 0.5 && gx >= 0.0 && gx <= 1.0) {
        p.x = gx; unit.x *= 0.5; slant.x *= 0.5; beam.x *= 0.5; w.x *= 0.5;
        lo = vec2(0.1, -0.3); hi = vec2(0.9, 2.3 * unit.y); deep = 0.24; clear = 0.0;
        frame = (seed < 0.6 ? white : vec3(0.52, 0.42, 0.33)) * 0.93 * (1.0 - 0.3 * max(line(fract(vP.y / 0.56), 0.5, 0.03, px / 0.56), 0.6 * line(fract(gx * 8.0), 0.5, 0.05, w.x * 8.0)));
      } else if (door > 0.5 && abs(cell.x - (door - 1.0)) < 0.1 && cell.y < 0.5) {
        vec2 wide = vec2(0.52, 0.0) * unit;
        frame = seed < 0.3 ? vec3(0.15, 0.27, 0.23) : seed < 0.55 ? vec3(0.45, 0.14, 0.11) : seed < 0.8 ? vec3(0.17, 0.21, 0.32) : vec3(0.36, 0.23, 0.14);
        lo = vec2(0.5, -0.3) - wide; hi = vec2(0.5, 2.15 * unit.y) + wide; deep = 0.25;
        glassLo = vec2(0.5, 1.45 * unit.y) - wide * 0.55; glassHi = vec2(0.5, 1.95 * unit.y) + wide * 0.55;
      } else {
        float wide = (cell.y < 0.5 && r > 0.6 ? 0.95 : 0.6) * unit.x;
        lo = vec2(0.5 - wide, 0.95 * unit.y); hi = vec2(0.5 + wide, min(2.25 * unit.y, 0.86)); rim = 0.07; bars = vec2(2.0, 0.52); deep = 0.14;
        if (seed > 0.45 && seed < 0.85 && cloth != 2) { leafWide = 0.52; leaf = seed < 0.6 ? vec3(0.2, 0.28, 0.33) : seed < 0.72 ? vec3(0.2, 0.3, 0.24) : vec3(0.38, 0.25, 0.17); }
      }
    } else if (type == 2) {
      // Cut stone with a carved band at every floor, and an iron rail in front of each tall window.
      shade *= 1.0 + detail * (0.15 * line(p.y, 0.965, 0.03, w.y) - 0.28 * line(p.y, 0.905, 0.028, w.y));
      lo = vec2(0.5 - 0.58 * unit.x, 0.05); hi = vec2(0.5 + 0.58 * unit.x, 0.76); rim = 0.16; stone = paint * 1.1; frame = vec3(0.88, 0.86, 0.82); bars = vec2(2.0, 0.76); deep = 0.34;
      frontLo = vec2(0.5 - 0.72 * unit.x, 0.05); frontHi = vec2(0.5 + 0.72 * unit.x, 0.32); frontColor = vec3(0.1, 0.105, 0.11);
      front = step(0.5, cell.y) * mix(0.62, max(line(fract(p.x * metre * 7.0), 0.5, 0.12, w.x * metre * 7.0), line(p.y, 0.31, 0.012, w.y)), 1.0 - smoothstep(0.02, 0.06, px));
      share = 0.27;
    } else if (type == 3) {
      shade *= 1.0 - 0.14 * detail * line(p.y, 0.985, 0.02, w.y);
      frame = vec3(0.23, 0.24, 0.26); bars.x = 2.0; share = 0.4; deep = 0.2;
      if (seed < 0.4) {
        if (mod(cell.x + floor(seed * 17.0), 3.0) < 0.5) {
          // Loggias: whole columns of open-air rooms behind a parapet.
          lo = vec2(0.05, 0.02); hi = vec2(0.95, 0.88); bars.x = 3.0; deep = 1.25;
          frontLo = vec2(0.02, -0.03); frontHi = vec2(0.98, 0.33); front = 1.0; frontColor = seed < 0.2 ? white * 0.96 : paint * vec3(0.66, 0.64, 0.63);
        } else { lo = vec2(0.16, 0.28); hi = vec2(0.84, 0.82); }
      } else if (seed < 0.68) {
        // Bands of windows between bands of wall.
        lo = vec2(-0.1, 0.3); hi = vec2(1.1, 0.82);
        if (r > 0.8) { clear = 0.0; frame = paint * vec3(0.5, 0.5, 0.52); }
      } else {
        // Tall doors with glass rails, in some columns.
        float tallDoor = step(0.55, col);
        base = mix(base, paint * vec3(0.62, 0.6, 0.6), step(0.72, col) * detail);
        stone = paint * 0.9; lo = vec2(0.18, mix(0.3, 0.05, tallDoor)); hi = vec2(0.82, 0.84); deep = 0.24;
        frontLo = vec2(0.14, 0.04); frontHi = vec2(0.86, 0.34); front = 0.45 * tallDoor; frontColor = vec3(0.55, 0.62, 0.65);
      }
    } else if (type == 4) {
      if (cell.y < 0.5 && seed > 0.5) base = mix(base, white * 0.95, detail);
      base = mix(base, vec3(0.8, 0.77, 0.7), max(box(p, vec2(0.5 - 0.72 * unit.x, 0.79), vec2(0.5 + 0.72 * unit.x, 0.87), w), line(p.y, 0.99, 0.02, w.y) * step(0.3, seed)) * detail);
      lo = vec2(0.5 - 0.55 * unit.x, 0.24); hi = vec2(0.5 + 0.55 * unit.x, 0.79); stone = paint * 0.8; frame = white * 0.94; bars = vec2(seed < 0.5 ? 0.0 : 2.0, 0.5); deep = 0.2;
      share = 0.24;
    } else if (type == 5) {
      vec3 wood = seed < 0.3 ? vec3(0.26, 0.40, 0.47) : seed < 0.6 ? vec3(0.42, 0.29, 0.19) : vec3(0.27, 0.37, 0.28);
      vec3 pale = min(paint * 1.12, vec3(1.0));
      bars.x = 2.0; share = 0.2; frame = wood;
      if (col > 0.74 && floors > 2.5) {
        // A column of balcony doors in a shady niche.
        lo = vec2(0.12, 0.02); hi = vec2(0.88, 0.84); stone = paint * 0.92; deep = 0.85;
        frontLo = vec2(0.08, -0.02); frontHi = vec2(0.92, 0.3); front = 1.0; frontColor = seed > 0.5 ? pale : paint * 0.9;
      } else {
        lo = vec2(0.5 - 0.55 * unit.x, 0.26); hi = vec2(0.5 + 0.55 * unit.x, 0.78); rim = 0.1; stone = pale; deep = 0.2;
        if (seed > 0.5) frame = white * 0.95;
        // Roller blinds, each let down as far as somebody liked.
        blind = step(hi.y - (hi.y - lo.y) * smoothstep(0.35, 1.0, r), (p - slant * 0.14).y) * step(0.35, r);
        blindColor = mix(vec3(0.80, 0.77, 0.70), wood, step(0.55, seed)) * (0.86 + 0.18 * step(0.5, fract(p.y * 26.0)));
        if (seed > 0.72) { leafWide = 0.5; leaf = wood; }
      }
    } else if (type == 6) {
      // Curtain walls: every panel sits at a slightly different angle, so reflections break up like in real glass.
      base = mix(paint * 0.75, vec3(0.16, 0.18, 0.2), 0.5);
      n = normalize(n + 0.03 * (vec3(hash(cell + 3.0), r, col) - 0.5) * detail);
      gloss = 1.0; share = 0.84; lit = step(r, 0.4); deep = 0.05; frame = base; stone = base;
      lo = vec2(0.03, 0.02); hi = vec2(0.97, 0.985);
      inside_ = paint * paint * 0.42 * (0.75 + 0.5 * r);
      if (seed < 0.42) inside_ = mix(inside_, paint * 0.4, 1.0 - smoothstep(0.18, 0.22, p.y));
      else if (seed < 0.7) {
        // Bands of glass between bands of panels.
        base = mix(base, mix(paint, vec3(0.78, 0.79, 0.79), 0.62), detail * 0.7 + 0.3);
        lo = vec2(-0.1, 0.32); hi = vec2(1.1, 1.0); stone = base; deep = 0.16; share = 0.6;
      } else {
        // Slim pillars from the pavement to the roof.
        base = mix(base, mix(paint, vec3(0.80, 0.77, 0.71), 0.75), detail * 0.7 + 0.3);
        lo = vec2(0.18, -0.1); hi = vec2(0.82, 1.1); stone = base; deep = 0.45; share = 0.58;
      }
    } else if (type == 7) { lo = vec2(0.13, 0.22); hi = vec2(0.87, 0.86); stone = paint * 0.92; frame = vec3(0.24, 0.25, 0.27); bars.x = seed < 0.5 ? 0.0 : 2.0; deep = 0.38; share = 0.42; }
    else if (cloth == 5) {
      // Open floors between parapets: the dark ceiling, a row of lamps, and the roofs of parked cars behind the wall.
      lo = vec2(0.05, 0.37); hi = vec2(0.95, 0.9); deep = 1.4; clear = 0.0; stone = paint * 0.8;
      vec2 back = p - slant * 2.4; float spot_ = (cell.x + back.x) * metre / 2.6, car = hash(vec2(floor(spot_), cell.y + seed * 71.0));
      frame = mix(vec3(0.13, 0.13, 0.14), vec3(0.24, 0.235, 0.225), smoothstep(0.9, 0.3, back.y));
      frame = mix(frame, vec3(0.62, 0.58, 0.48) + uNight * 0.6, box(vec2(fract((cell.x + back.x) * metre / 5.2), back.y), vec2(0.42, 0.8), vec2(0.58, 0.84), vec2(0.03, 0.02)));
      float hood = 0.46 - 0.35 * pow(abs(fract(spot_) - 0.5) * 2.0, 4.0);
      if (car < 0.7) frame = mix(frame, car < 0.2 ? vec3(0.62) : car < 0.35 ? vec3(0.4, 0.42, 0.45) : car < 0.42 ? vec3(0.42, 0.12, 0.1) : car < 0.5 ? vec3(0.14, 0.2, 0.32) : vec3(0.17, 0.175, 0.18), 1.0 - smoothstep(hood - 0.02, hood + 0.02, back.y));
      // Some hide behind upright fins or a mesh of metal.
      if (seed > 0.66) { frontLo = vec2(0.0, 0.3); frontHi = vec2(1.0, 0.95); frontColor = seed > 0.83 ? vec3(0.66, 0.68, 0.7) : vec3(0.45, 0.33, 0.24); front = line(fract(p.x * metre * 2.2), 0.5, 0.16, w.x * metre * 2.2); }
      awning = uNight * 2.4 * step(lo.y, p.y) * step(p.y, hi.y);
    } else if (type == 8) {
      base *= mix(0.62, 1.0, smoothstep(1.0, 1.12, vP.y));
      if (cell.y < 1.5 && hash(vec2(cell.x, seed * 31.0)) < 0.3) {
        // Loading gates.
        p.y = vUv.y; lo = vec2(0.18, -0.5); hi = vec2(0.82, 4.2 * unit.y); deep = 0.35; clear = 0.0; frame = vec3(0.42, 0.45, 0.48) * (0.85 + 0.2 * step(0.5, fract(vP.y * 2.2)));
      } else if (cell.y == floors - 1.0 || seed >= 0.55) { lo = vec2(0.05, 0.42); hi = vec2(0.95, 0.76); frame = vec3(0.3); bars.x = 4.0; deep = 0.15; }
      // The coloured band many shops and depots carry under the roof.
      if (seed > 0.8) base = mix(base, seed > 0.9 ? vec3(0.62, 0.16, 0.13) : vec3(0.12, 0.27, 0.45), smoothstep(-w.y, w.y, vUv.y - floors + 0.24) * detail);
      share = 0.05;
    } else if (type == 9) {
      // Tall pointed windows, one every other column and three floors high.
      vec2 high = vec2(fract(vUv.x * 0.5), fract(vUv.y / 3.0 - 0.1));
      if (cells > 1.5 && vUv.y > 0.3 && vUv.y < floors - 0.6) {
        float arch = 1.0 - smoothstep(-0.02, 0.02, abs(high.x - 0.5) - 0.13 * (1.0 - smoothstep(0.62, 0.86, high.y)));
        base = mix(base, paint * 0.8, box(high, vec2(0.33, 0.1), vec2(0.67, 0.9), vec2(w.x * 0.5, w.y / 3.0)) * 0.35 * detail);
        pane = arch * step(0.14, high.y) * step(high.y, 0.86);
      }
      share = 0.08; lit *= 0.6;
    }
#endif
  }

  // ---- Draws that opening: through it shows the pane behind or, seen from the side, the thickness of the wall.
  if (deep > 0.0 && detail > 0.0) {
    vec2 around = rim * unit, edge = 0.055 * unit, size = hi - lo;
    if (leafWide > 0.0) base = mix(base, leaf * (0.86 + 0.2 * step(0.5, fract(p.y * 24.0))), box(vec2(abs(p.x - 0.5), p.y), vec2(hi.x - 0.5 + 0.05 * unit.x, lo.y), vec2(hi.x - 0.5 + leafWide * unit.x, hi.y), w) * detail);
    base = mix(base, stone, box(p, lo - around, hi + around, w) * step(0.01, rim) * detail);
    // A ledge under the window catches the light and throws a small shadow.
    float below = (lo.y - around.y - p.y) * tall;
    shade *= 1.0 + detail * step(0.01, rim) * smoothstep(-w.x, w.x, size.x * 0.5 + around.x * 1.5 - abs(p.x - 0.5)) * (below < 0.0 ? 0.0 : below < 0.07 ? 0.14 : below < 0.24 ? -0.26 : 0.0);
    float hole = box(p, lo, hi, w) * detail;
    vec2 q = p - slant * deep, m = (q - lo) / size;
    float seen = box(q, lo, hi, w), glass = box(q, max(lo + edge, glassLo), min(hi - edge, glassHi), w) * clear;
    if (bars.x > 0.0) glass *= 1.0 - line(fract(m.x * bars.x + 0.5), 0.5, 0.035 * unit.x / size.x * bars.x, w.x / size.x * bars.x);
    if (bars.y > 0.0) glass *= 1.0 - line(m.y, bars.y, 0.03 * unit.y / size.y, w.y / size.y);
    base = mix(base, mix(stone * (q.y > hi.y ? 0.4 : q.y < lo.y ? 1.0 : 0.68), frame, seen), hole);
    open_ = mix(1.0, box(q + beam * deep, lo, hi, w + 0.03), hole);
    shade *= mix(1.0, 0.72 + 0.28 * (1.0 - smoothstep(0.55, 1.0, m.y)), hole * seen);
    pane = max(pane, glass * hole);
    front *= box(p, frontLo, frontHi, w) * detail;
    base = mix(base, frontColor, front); pane *= 1.0 - front; shade = mix(shade, 1.0, front); open_ = mix(open_, 1.0, front);
  }
  if (uTintMix > 0.0) base = mix(base, base * 0.35 + uTint * 0.75, uTintMix);

  // Corners, the foot of a wall and the strip under the eaves get less sky.
  if (wall) {
    ao = mix(0.52, 1.0, smoothstep(-1.0, 7.0, vP.y));
    if (cells > 0.5) ao *= mix(0.84, 1.0, smoothstep(0.0, 1.5, min(vUv.x, cells - vUv.x) * metre)) * mix(0.76, 1.0, smoothstep(0.0, 0.5, floors - vUv.y));
  }

  vec3 b = base * base;
  float sun = max(dot(n, uSun), 0.0);
  if (sun > 0.0 && uNight < 0.5) sun *= sunlit() * mix(1.0, open_, detail);
  vec3 falls = daylight(n, sun, ao), day = b * falls * shade;
  if (pane > 0.0 || share > 0.0) {
    vec3 back = reflect(-eye, n);
    float fresnel = (gloss > 0.5 ? 0.4 : 0.12) + (gloss > 0.5 ? 0.55 : 0.75) * pow(1.0 - max(dot(n, eye), 0.0), 4.0);
    float curtain = gloss < 0.5 ? step(0.62, hash(cell * 1.7 + seed)) : 0.0;
    vec3 room = mix(inside_, vec3(0.36, 0.34, 0.30), curtain * 0.6) * (0.5 + 0.6 * ao);
    vec3 seen = mirror(back);
    if (gloss > 0.5) seen *= mix(vec3(1.0), clamp(paint * 1.7, 0.0, 1.3), 0.55);
    vec3 glass = (mix(room, seen, fresnel) + vec3(1.0, 0.9, 0.7) * pow(max(dot(back, uSun), 0.0), 220.0) * (1.0 + gloss)) * mix(shade, 1.0, 0.35);
    glass = mix(glass, blindColor * blindColor * falls * 0.9, blind);
    // Far away a window is smaller than a pixel, so fade to the wall's average colour.
    day = mix(mix(day, glass, share), mix(day, glass, pane), detail);
  }
  day = tone(day);

  vec3 color = day;
  if (uNight > 0.0) {
    // Moonlight, warm light from the street, and lit rooms. Distant windows merge into bigger lit patches instead of vanishing.
    float street = wall || type > 12 ? 1.0 - smoothstep(0.0, 16.0, vP.y) : 0.0, k = exp2(ceil(log2(max(1.0, max(w.x, w.y) * 3.0))));
    vec2 q = vUv / k;
    float far = wall && cells > 0.5 ? box(fract(q), vec2(0.22), vec2(0.78), clamp(w / k, 0.0005, 0.5)) * step(hash(floor(q) + seed * 53.0), 0.3) * step(0.12, share) * (vUv.y > 0.0 && vUv.y < floors ? 1.0 : 0.0) : 0.0;
    float glow = mix(far * 0.8, pane * lit * (1.0 - blind) * (0.65 + 0.35 * hash(cell + 5.0)), detail);
    // From above, a town by moonlight would run together into one dark sheet: roofs differ more than by day, and the tops of their edges catch the light.
    float own = type == 10 || type == 11 ? mix(0.6, 1.3, hash(vec2(seed * 61.0, 7.0))) : type == 0 && cloth == 0 && n.y > 0.9 ? 1.75 : 1.0;
    vec3 night = base * uMoon * own * (0.8 + 0.6 * n.y + 0.6 * sun) * mix(0.7, 1.0, shade) * (1.0 - 0.6 * pane * detail) + base * vec3(0.36, 0.21, 0.09) * street * ao + glow * litColor * 0.98 + awning * base * 0.22;
    if (type == 15) night = base * vec3(2.1, 1.68, 1.02) * (0.5 + 0.5 * smoothstep(-1.0, 1.0, n.y + n.x)); // floodlit iron
    color = mix(day, night, uNight);
  }
  float haze = (1.0 - exp(-max(away - 700.0, 0.0) / 7000.0)) * 0.6;
  gl_FragColor = vec4(mix(color, mix(vec3(0.80, 0.85, 0.90), vec3(0.05, 0.075, 0.14), uNight), haze), uOpacity);
}`

/** Two materials with the same settings: only the close-up one has see-through railings, because those stop the GPU from skipping hidden walls early. */
export function buildingMaterials(size: number, photo: Texture | null) {
  const solid = new ShaderMaterial({
    vertexShader: vertex, fragmentShader: fragment, side: FrontSide,
    uniforms: { ...uniforms, ...sunUniforms, ...sunPlaces(), uPhoto: { value: photo }, uHasPhoto: { value: photo ? 1 : 0 }, uSize: { value: size }, uGrow: { value: 1 }, uEye: { value: new Vector3() } },
  })
  const fine = new ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, side: DoubleSide, defines: { FINE: 1 } })
  fine.uniforms = solid.uniforms
  return { solid, fine }
}

/** Lays every building flat on the ground along the sun's direction. The stencil darkens each pixel once. */
export const shadowMaterial = new ShaderMaterial({
  vertexShader: /* glsl */ `
    attribute float aElev; uniform vec3 uSun; uniform float uGrow;
    void main() {
      vec3 p = position; float h = max(p.y, 0.0) * uGrow;
      p.xz -= uSun.xz / uSun.y * h;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p.x, aElev + 0.2, p.z, 1.0);
    }`,
  fragmentShader: 'uniform float uShadow; void main() { gl_FragColor = vec4(0.03, 0.05, 0.12, uShadow); }',
  uniforms: { uSun: uniforms.uSun, uShadow: uniforms.uShadow, uGrow: { value: 1 } },
  side: DoubleSide, transparent: true, depthWrite: false,
  stencilWrite: true, stencilRef: 1, stencilFunc: NotEqualStencilFunc,
  stencilZPass: ReplaceStencilOp, stencilFail: KeepStencilOp, stencilZFail: KeepStencilOp,
})

/** The same for trees, which stand on their own spot of ground instead of carrying a height per vertex. */
export const treeShadowMaterial = shadowMaterial.clone()
treeShadowMaterial.uniforms = { uSun: uniforms.uSun, uShadow: uniforms.uShadow }
treeShadowMaterial.vertexShader = /* glsl */ `
  uniform vec3 uSun; varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 p = instanceMatrix * vec4(position, 1.0);
    float ground = instanceMatrix[3].y + 0.2, h = max(p.y - ground, 0.0);
    p.xz -= uSun.xz / uSun.y * h;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p.x, ground + 0.2, p.z, 1.0);
  }`
// The holes between leaves show in the shadow too.
treeShadowMaterial.fragmentShader = 'uniform float uShadow; uniform sampler2D uSheet; varying vec2 vUv; void main() { if (texture2D(uSheet, vUv).a < 0.38) discard; gl_FragColor = vec4(0.03, 0.05, 0.12, uShadow); }'
