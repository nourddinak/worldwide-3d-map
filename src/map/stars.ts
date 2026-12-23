/** Night sky: stars and the Milky Way, fixed in space, so they turn with the globe and stand behind mountains and houses. */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibre } from 'maplibre-gl'

const vertex = `#version 300 es
out vec2 p;
void main() { p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); gl_Position = vec4(p, 1.0, 1.0); }`

const fragment = `#version 300 es
precision highp float;
in vec2 p; out vec4 color;
uniform mat3 uView; uniform vec2 uLens; uniform vec3 uUp; uniform float uPixel; uniform float uLow;
float hash(vec3 q) { q = fract(q * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }
float noise(vec3 q) {
  vec3 i = floor(q), f = fract(q); f = f * f * (3.0 - 2.0 * f);
  vec2 o = vec2(0, 1);
  return mix(mix(mix(hash(i), hash(i + o.yxx), f.x), mix(hash(i + o.xyx), hash(i + o.yyx), f.x), f.y),
             mix(mix(hash(i + o.xxy), hash(i + o.yxy), f.x), mix(hash(i + o.xyy), hash(i + o.yyy), f.x), f.y), f.z);
}
// Each cell of a grid around the viewer holds at most one star, well inside the cell so none is cut off.
vec3 stars(vec3 d, float grid, float share, float size) {
  vec3 cell = floor(d * grid), at = cell + 0.3 + 0.4 * vec3(hash(cell), hash(cell + 7.7), hash(cell + 13.3));
  float kind = hash(cell + 3.1);
  if (kind > share) return vec3(0);
  float away = length(cross(d, normalize(at))) / uPixel / size, power = 0.25 + 0.75 * pow(hash(cell + 21.0), 3.0);
  vec3 tint = mix(vec3(0.72, 0.82, 1.0), vec3(1.0, 0.87, 0.7), hash(cell + 5.5));
  return tint * power * exp(-away * away);
}
void main() {
  vec3 d = normalize(uView * vec3(p * uLens, 1.0));
  float height = dot(d, uUp);
  if (uLow > 0.5 && height < 0.0) discard;
  float band = dot(d, normalize(vec3(-0.45, 0.62, 0.64)));
  float milk = exp(-band * band * 22.0) * smoothstep(0.25, 0.85, 0.6 * noise(d * 5.0) + 0.4 * noise(d * 13.0));
  vec3 c = stars(d, 46.0, 0.10, 1.5) * 1.1 + stars(d, 110.0, 0.12 + 0.35 * milk, 1.0) * 0.8 + stars(d, 230.0, 0.12 + 0.5 * milk, 0.8) * 0.42;
  c += milk * vec3(0.10, 0.115, 0.19);
  // Air near the ground swallows faint stars.
  if (uLow > 0.5) c *= smoothstep(0.0, 0.07, height);
  color = vec4(c, 0.0);
}`

const rad = Math.PI / 180

export class Stars implements CustomLayerInterface {
  readonly id = 'stars'
  readonly type = 'custom' as const
  readonly renderingMode = '3d' as const
  on = false
  private map!: MapLibre
  private program!: WebGLProgram
  private empty!: WebGLVertexArrayObject

  onAdd(map: MapLibre, gl: WebGL2RenderingContext) {
    this.map = map
    this.program = gl.createProgram()!
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, code)
      gl.compileShader(s)
      gl.attachShader(this.program, s)
      gl.deleteShader(s)
    }
    gl.linkProgram(this.program)
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw new Error(`Stars: ${gl.getProgramInfoLog(this.program)}`)
    this.empty = gl.createVertexArray()!
  }

  onRemove(_: MapLibre, gl: WebGL2RenderingContext) {
    gl.deleteProgram(this.program)
    gl.deleteVertexArray(this.empty)
  }

  render(gl: WebGL2RenderingContext | WebGLRenderingContext, { fov }: CustomRenderMethodInput) {
    const { map } = this
    // Looking down from close by, the ground fills the whole screen.
    if (!this.on || !(gl instanceof WebGL2RenderingContext) || (map.getZoom() > 7 && map.getPitch() + (fov / rad) / 2 < 88)) return
    const { lng, lat } = map.getCenter(), a = lng * rad, b = lat * rad, turn = map.getBearing() * rad, tilt = map.getPitch() * rad
    const up = [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)]
    const north = [-Math.sin(b) * Math.cos(a), -Math.sin(b) * Math.sin(a), Math.cos(b)], east = [-Math.sin(a), Math.cos(a), 0]
    const ahead = north.map((n, i) => n * Math.cos(turn) + east[i] * Math.sin(turn)), right = east.map((e, i) => e * Math.cos(turn) - north[i] * Math.sin(turn))
    const forward = ahead.map((v, i) => v * Math.sin(tilt) - up[i] * Math.cos(tilt)), top = ahead.map((v, i) => v * Math.cos(tilt) + up[i] * Math.sin(tilt))
    const { width, height } = gl.canvas, lens = Math.tan(fov / 2)
    const at = (name: string) => gl.getUniformLocation(this.program, name)
    gl.useProgram(this.program)
    gl.uniformMatrix3fv(at('uView'), false, [...right, ...top, ...forward])
    gl.uniform2f(at('uLens'), (lens * width) / height, lens)
    gl.uniform3fv(at('uUp'), up)
    gl.uniform1f(at('uPixel'), ((2 * lens) / height) * devicePixelRatio)
    gl.uniform1f(at('uLow'), map.getZoom() > 7 ? 1 : 0)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(false)
    gl.bindVertexArray(this.empty)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
  }
}
