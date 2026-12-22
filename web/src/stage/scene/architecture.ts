import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { NOISE } from '../core/glsl'
import type { Ambience } from './ambience'
import { ALTAR_PITCH, ALTAR_ROWS, SIDES, SILL_Y, WINDOW_HEIGHT, WINDOW_WIDTH, altarPoint, altarRow, altarYaw, sign, wallSpot, type Side } from './layout'

const IRON_VERT = /* glsl */ `
varying vec3 vN; varying vec3 vW;
void main() { vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }
`
const IRON_FRAG = /* glsl */ `
varying vec3 vN; varying vec3 vW;
uniform vec3 uLeftGlow, uRightGlow; uniform float uLeftCandle, uRightCandle, uDim;
${NOISE}
void main() {
  vec3 n = normalize(vN); vec3 v = normalize(cameraPosition - vW);
  if (dot(n, v) < 0.) n = -n;
  float fres = pow(1. - max(dot(n, v), 0.), 2.6);
  float s = sign(vW.x);
  vec3 own = s < 0. ? uLeftGlow : uRightGlow; vec3 far = s < 0. ? uRightGlow : uLeftGlow;
  float candle = s < 0. ? uLeftCandle : uRightCandle;
  float grain = .82 + .3 * vnoise(vW.xy * 9. + vW.z * 5.);
  vec3 c = vec3(.0024, .0028, .0068) * grain;
  // 切成硬边的两档高光，铁件和角色的画法保持一致。
  float moon = smoothstep(.46, .5, dot(n, normalize(vec3(-s * .25, .75, .62))));
  c += vec3(.0065, .0105, .026) * moon * grain;
  c += own * fres * .085 + far * smoothstep(.55, .62, dot(n, normalize(vec3(-s, .1, .25)))) * .009;
  c += vec3(1., .4, .1) * candle * smoothstep(.2, .3, dot(n, normalize(vec3(-s * .5, -.35, .7)))) * exp(-abs(vW.y - .7) * 1.7) * .035;
  gl_FragColor = vec4(c * (1. - uDim * .75), 1.);
}
`

function box(w: number, h: number, d: number, at: THREE.Vector3, yaw: number) {
  return new THREE.BoxGeometry(w, h, d).toNonIndexed().rotateY(yaw).translate(at.x, at.y, at.z)
}

function rod(r0: number, r1: number, h: number, x: number, y: number, z: number, sides = 7) {
  return new THREE.CylinderGeometry(r1, r0, h, sides, 1).toNonIndexed().translate(x, y + h / 2, z)
}

/** 奉烛台：三级烛阶、前沿星石托、背后的尖拱屏。 */
function altar(side: Side): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = []
  const yaw = altarYaw(side), width = ALTAR_PITCH * 5 + 0.1
  const at = (u: number, v: number, y: number) => altarPoint(side, u, v, y)
  for (let row = 0; row < ALTAR_ROWS; row++) {
    const { v, y } = altarRow(row)
    parts.push(box(width, 0.05, 0.27, at(0, v, y - 0.045), yaw), box(width - 0.06, y - 0.08, 0.05, at(0, v + 0.1, (y - 0.08) / 2), yaw))
    for (let i = 0; i < 5; i++) {
      const p = at((i - 2) * ALTAR_PITCH, v, y)
      parts.push(rod(0.03, 0.105, 0.05, p.x, p.y - 0.02, p.z, 8))
    }
  }
  parts.push(box(width, 0.045, 0.3, at(0, 0.64, 0.16), yaw))
  for (let i = 0; i < 5; i++) {
    const p = at((i - 2) * ALTAR_PITCH, 0.64, 0)
    parts.push(rod(0.13, 0.05, 0.09, p.x, 0.18, p.z, 6), rod(0.03, 0.03, 0.18, p.x, 0, p.z, 5))
    for (const [du, dv] of [[-0.12, 0], [0.12, 0], [0, -0.12]] as const) {
      const q = at((i - 2) * ALTAR_PITCH + du, 0.64 + dv, 0)
      parts.push(rod(0.016, 0.006, 0.16, q.x, 0.2, q.z, 4))
    }
  }
  for (const u of [-width / 2, width / 2]) {
    for (const v of [0.72, -0.42]) { const p = at(u, v, 0); parts.push(rod(0.045, 0.035, v > 0 ? 0.36 : 1.5, p.x, 0, p.z, 6)) }
    const p = at(u, -0.42, 0)
    parts.push(rod(0.05, 0.004, 0.3, p.x, 1.5, p.z, 5))
  }
  // 背屏：一道尖拱，中间留给刻着士气的铭牌。
  const foot = [at(-width / 2, -0.42, 1.25), at(width / 2, -0.42, 1.25)], apex = at(0, -0.42, 2.02)
  for (const from of foot) {
    const arch = new THREE.QuadraticBezierCurve3(from, from.clone().lerp(apex, 0.35).setY(1.95), apex)
    parts.push(new THREE.TubeGeometry(arch, 12, 0.035, 5, false).toNonIndexed())
  }
  parts.push(rod(0.045, 0.004, 0.34, apex.x, apex.y - 0.02, apex.z, 5), box(width, 0.04, 0.05, at(0, -0.42, 1.25), yaw))
  return parts
}

/** 立柱、断裂的穹肋、窗台与奉烛台。全部合并成一个网格，一次绘制。 */
export function buildArchitecture(ambience: Ambience): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = []
  const top = SILL_Y + WINDOW_HEIGHT
  for (const side of SIDES) {
    const s = sign(side)
    for (let i = -0.5; i <= 4.5; i += 1) {
      const spot = wallSpot(side, i)
      const p = spot.position.clone().addScaledVector(spot.normal, 0.02)
      const h = top - 0.75
      parts.push(rod(0.13, 0.11, h, p.x, 0, p.z, 8))
      for (const k of [-1, 1]) {
        const q = p.clone().addScaledVector(spot.along, 0.13 * k).addScaledVector(spot.normal, 0.09)
        parts.push(rod(0.055, 0.05, h, q.x, 0, q.z, 6))
      }
      parts.push(rod(0.24, 0.2, 0.32, p.x, 0, p.z, 8), rod(0.13, 0.25, 0.28, p.x, h - 0.1, p.z, 8), rod(0.17, 0.17, 0.07, p.x, h * 0.52, p.z, 8))
      // 穹肋朝殿心弯过去，断在半空，露出星空。
      const reach = [0.62, 0.48, 0.78, 0.55, 0.7, 0.5][Math.round(i + 0.5)]!
      const start = p.clone().setY(h + 0.1)
      const curve = new THREE.QuadraticBezierCurve3(start, start.clone().add(new THREE.Vector3(-s * 0.35, 2.5, 0.1)), new THREE.Vector3(s * 0.25, top + 4.1, p.z * 0.92 - 0.3))
      const cut = new THREE.CatmullRomCurve3(Array.from({ length: 12 }, (_, k) => curve.getPoint(k / 11 * reach)))
      parts.push(new THREE.TubeGeometry(cut, 16, 0.085, 6, false).toNonIndexed())
      const end = cut.getPoint(1), tangent = cut.getTangent(1)
      const spike = new THREE.ConeGeometry(0.085, 0.5, 6).toNonIndexed()
      spike.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent))
      parts.push(spike.translate(end.x + tangent.x * 0.22, end.y + tangent.y * 0.22, end.z + tangent.z * 0.22))
      // 窗间的尖拱
      if (i < 4) {
        const next = wallSpot(side, i + 1), mid = wallSpot(side, i + 0.5)
        const a = p.clone().setY(h - 0.05), c = next.position.clone().setY(h - 0.05), apex = mid.position.clone().setY(top + 0.42)
        for (const from of [a, c]) {
          const arch = new THREE.QuadraticBezierCurve3(from, from.clone().lerp(apex, 0.28).setY(top + 0.2), apex)
          parts.push(new THREE.TubeGeometry(arch, 10, 0.06, 5, false).toNonIndexed())
        }
        parts.push(rod(0.06, 0.004, 0.6, apex.x, apex.y - 0.05, apex.z, 5))
      }
    }
    for (let i = 0; i < 5; i++) {
      const spot = wallSpot(side, i)
      const at = (d: number, y: number) => spot.position.clone().addScaledVector(spot.normal, d).setY(y)
      parts.push(box(WINDOW_WIDTH + 0.16, 0.12, 0.5, at(0.18, SILL_Y - 0.02), spot.yaw))
      parts.push(box(WINDOW_WIDTH + 0.02, SILL_Y - 0.1, 0.3, at(0.1, SILL_Y / 2 - 0.05), spot.yaw))
    }
    parts.push(...altar(side))
  }
  const { uLeftGlow, uRightGlow, uLeftCandle, uRightCandle, uDim } = ambience.uniforms
  const material = new THREE.ShaderMaterial({ vertexShader: IRON_VERT, fragmentShader: IRON_FRAG, uniforms: { uLeftGlow, uRightGlow, uLeftCandle, uRightCandle, uDim }, side: THREE.DoubleSide })
  const cleaned = parts.map(g => {
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name)
    return g
  })
  const mesh = new THREE.Mesh(mergeGeometries(cleaned), material)
  for (const g of cleaned) g.dispose()
  mesh.renderOrder = -30
  mesh.frustumCulled = false
  return mesh
}
