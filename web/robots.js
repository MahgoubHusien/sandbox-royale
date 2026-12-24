import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export const colors = [
  '#06c5b4',
  '#ff4137',
  '#ffaf0b',
  '#9652ed',
  '#378eff',
  '#fe638c',
  '#9bdb2e',
  '#ff7427'
]
export const colorOf = (i) =>
  colors[i] || '#' + new T.Color().setHSL((i * 0.618) % 1, 0.85, 0.5, T.SRGBColorSpace).getHexString()
const dark = '#162238',
  steel = '#34435a',
  white = '#fff7d7',
  rubber = '#151e2e'

// Bake the small plates, hinges and lights together, retaining movable joints.
function part(parent, draw) {
  const pieces = [],
    bright = []
  function piece(geom, color, x, y, z, rx = 0, ry = 0, rz = 0, lit = false) {
    let g = geom.index ? geom.toNonIndexed() : geom
    g.deleteAttribute('uv')
    g.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z)
    const c = new T.Color(color),
      attr = new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3)
    for (let i = 0; i < attr.count; i++) attr.setXYZ(i, c.r, c.g, c.b)
    g.setAttribute('color', attr)
    ;(lit ? bright : pieces).push(g)
  }
  const box = (w, h, d, r, ...args) =>
    piece(r ? new RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d), ...args)
  const wheel = (r, d, ...args) => piece(new T.CylinderGeometry(r, r, d, 10), ...args)
  draw(box, wheel)
  const group = new T.Group()
  for (const [i, list] of [pieces, bright].entries()) {
    if (!list.length) continue
    const geom = mergeGeometries(list)
    const mesh = new T.Mesh(
      geom,
      i
        ? new T.MeshBasicMaterial({ vertexColors: true })
        : new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.12 })
    )
    mesh.castShadow = !i
    mesh.receiveShadow = !i
    group.add(mesh)
    list.forEach((g) => g.dispose())
  }
  parent.add(group)
  return group
}

export function makeRobot(index) {
  const color = colorOf(index),
    eye = index % 2 ? '#fff5a0' : '#bfffff',
    root = new T.Group(),
    legs = []
  const chassis = part(root, (box, wheel) => {
    box(0.53, 0.16, 0.46, 0.04, dark, 0, 0.24, 0)
    wheel(0.185, 0.09, steel, 0, 0.34, 0)
    for (const s of [-1, 1]) {
      if (index % 2) continue
      box(0.18, 0.245, 0.66, 0.08, rubber, s * 0.255, 0.13, 0)
      box(0.2, 0.09, 0.56, 0.03, color, s * 0.255, 0.249, 0)
      for (const z of [-0.18, 0, 0.18]) {
        wheel(0.087, 0.03, steel, s * 0.348, 0.12, z, 0, 0, Math.PI / 2)
        wheel(0.04, 0.036, dark, s * 0.35, 0.12, z, 0, 0, Math.PI / 2)
      }
      for (let j = -3; j <= 3; j++) box(0.19, 0.04, 0.04, 0, steel, 0.255 * s, 0.023, j * 0.082)
      for (const f of [-1, 1])
        for (let j = -1; j <= 1; j++)
          box(0.186, 0.029, 0.035, 0, steel, s * 0.255, 0.13 + 0.061 * j, 0.323 * f)
    }
  })
  if (index % 2)
    for (const s of [-1, 1])
      for (const f of [-1, 1]) {
        const leg = part(root, (box, wheel) => {
          box(0.245, 0.105, 0.125, 0.02, steel, s * 0.09, 0, 0, 0, 0, s * 0.43)
          box(0.126, 0.277, 0.15, 0.028, color, s * 0.223, -0.053, 0, 0, 0, s * 0.48)
          box(0.138, 0.092, 0.176, 0.016, dark, s * 0.278, -0.175, 0.012)
          wheel(0.052, 0.17, steel, s * 0.16, 0.047, 0, Math.PI / 2)
        })
        leg.position.set(0.131 * s, 0.23, 0.21 * f)
        legs.push(leg)
      }
  const head = part(root, (box, wheel) => {
    box(0.56, 0.35, 0.46, 0.069, color, 0, 0, 0)
    box(0.51, 0.24, 0.122, 0.05, dark, 0, 0.007, 0.2)
    box(0.43, 0.169, 0.042, 0.025, '#0c1523', 0, 0.013, 0.25)
    if (index % 3 === 1) {
      wheel(0.106, 0.08, steel, 0, 0.02, 0.269, Math.PI / 2)
      wheel(0.076, 0.09, '#ff8000', 0, 0.02, 0.272, Math.PI / 2)
      wheel(0.046, 0.1, eye, 0, 0.02, 0.274, Math.PI / 2, 0, 0, true)
    } else {
      for (const s of [-1, 1])
        box(0.075, 0.091, 0.024, 0.01, eye, 0.102 * s, 0.018, 0.278, 0, 0, s * 0.14, true)
    }
    box(0.32, 0.082, 0.067, 0.018, dark, 0, -0.072, -0.23)
    box(0.204, 0.03, 0.016, 0, eye, 0, -0.07, -0.265, 0, 0, 0, true)
    for (const s of [-1, 1]) {
      box(0.038, 0.012, 0.38, 0, white, s * 0.046, 0.176, 0)
      box(0.038, 0.24, 0.01, 0, white, s * 0.046, 0, -0.231)
      wheel(0.118, 0.079, dark, s * 0.277, -0.013, 0, 0, 0, Math.PI / 2)
      wheel(0.079, 0.089, color, s * 0.28, -0.013, 0, 0, 0, Math.PI / 2)
      if (index % 4 !== 2 || s === 1) {
        box(0.018, 0.205, 0.02, 0, steel, s * 0.18, 0.232, -0.14, 0, 0, -s * 0.26)
        box(0.039, 0.05, 0.04, 0.008, eye, s * 0.207, 0.335, -0.14, 0, 0, -s * 0.26, true)
      }
      box(0.102, 0.13, 0.147, 0.019, steel, s * 0.3, -0.109, 0.088)
    }
    box(0.118, 0.125, 0.21, 0.024, color, -0.342, -0.123, 0.144)
    if (index % 4 === 2) box(0.54, 0.068, 0.2, 0.016, color, 0, 0.158, 0.145)
  })
  head.position.y = 0.52
  const gun = part(head, (box, wheel) => {
    box(0.153, 0.156, 0.235, 0.025, color, 0, 0, 0)
    wheel(0.072, 0.22, steel, 0, 0, 0.149, Math.PI / 2)
    wheel(0.087, 0.084, rubber, 0, 0, 0.236, Math.PI / 2)
    wheel(0.051, 0.009, eye, 0, 0, 0.281, Math.PI / 2, 0, 0, true)
    for (const z of [-0.076, -0.022, 0.032]) box(0.01, 0.062, 0.026, 0, eye, 0.078, 0, z, 0, 0, 0, true)
  })
  gun.position.set(0.335, -0.078, 0.14)
  const shadow = new T.Mesh(
    new T.CircleGeometry(0.51, 24),
    new T.MeshBasicMaterial({ color: 0x1b2533, transparent: true, opacity: 0.21, depthWrite: false })
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.014
  root.add(shadow)
  return {
    root,
    gun,
    head,
    chassis,
    animate(t, moving, shot, weapon) {
      head.position.y = 0.52 + 0.012 * Math.sin(t * 4 + index) + moving * 0.018 * Math.sin(t * 14)
      gun.position.z = 0.14 - shot * 0.087
      gun.scale.z = weapon ? 1 : 0.56
      legs.forEach(
        (leg, j) =>
          (leg.position.y =
            0.23 + moving * 0.076 * Math.max(0, Math.sin(t * 14 + (j % 3 ? Math.PI : 0))))
      )
    }
  }
}
