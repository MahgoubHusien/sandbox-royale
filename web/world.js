import * as THREE from 'three'

const TAU = Math.PI * 2
const up = new THREE.Vector3(0, 1, 0)
const white = 0xeef4ff, steel = 0x293d56, orange = 0xff8319, amber = 0xffbc16

// Local random stream keeps scenery identical on every seek, independent of the match.
function sampler(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

// Bake seams, recessed bolts, paint and wear into a single texture. No network assets.
function deckTexture(size) {
  const step = size < 20 ? 96 : 64
  const n = size * step
  const bytes = new Uint8Array(n * n * 4)
  const random = sampler(784)
  const tones = Array.from({ length: size * size }, () => random() * 12 - 6)
  const paint = [242, 238, 222], band = [253, 191, 32], dark = [54, 60, 74]
  const base = [181, 177, 175], seam = [114, 104, 96]
  const ring = Math.min(2.45, size * .12)

  for (let j = 0; j < n; j++) {
    const y = j / step - size / 2
    const v = Math.min(j % step, step - 1 - j % step) / step
    for (let i = 0; i < n; i++) {
      const x = i / step - size / 2
      const u = Math.min(i % step, step - 1 - i % step) / step
      const edge = size / 2 - Math.max(Math.abs(x), Math.abs(y))
      const r = Math.sqrt(x * x + y * y) / ring
      const ax = Math.abs(x) / ring, ay = Math.abs(y) / ring
      const line = Math.min(u, v)
      let color = base
      let shade = tones[Math.floor(i / step) + Math.floor(j / step) * size]
      shade += 3 * Math.sin(x * 7 + Math.sin(y * 8)) * Math.sin(y * 6)
      shade += (random() - .5) * 16
      if ((r < 1 && r > .92) || (ay < .49 && (Math.abs(ax - .26) < .095 || (ax < .26 && ay < .09)))) color = paint
      if (edge < .21) color = Math.floor((x + y * .88) * 3) % 2 ? dark : band
      else if (edge < .25 || (edge > .95 && edge < 1 && Math.abs(x + y) % 1 < .55)) color = paint
      if (color !== base && random() < .035) color = base
      if (line === 0) color = seam
      else if (line < .023) shade += 15
      if (Math.abs(u - .066) < .016 && Math.abs(v - .066) < .016) shade -= 70
      const p = 4 * (i + j * n)
      for (let c = 0; c < 3; c++) bytes[p + c] = THREE.MathUtils.clamp(color[c] + shade, 0, 255)
      bytes[p + 3] = 255
    }
  }
  const texture = new THREE.DataTexture(bytes, n, n)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

// Group each repeated shape into one draw call, including its per-instance colors.
function builders(scene, shadows) {
  const groups = new Map()
  const scratch = new THREE.Object3D()
  const shapes = {
    box: new THREE.BoxGeometry(),
    pole: new THREE.CylinderGeometry(.5, .5, 1, 8),
    rock: new THREE.DodecahedronGeometry(1),
    crown: new THREE.CylinderGeometry(.34, .54, 1, 7),
    frond: new THREE.OctahedronGeometry(.65),
  }

  function add(kind, color, x, y, z, w, h, d, angle = 0) {
    scratch.position.set(x, y, z)
    scratch.scale.set(w, h, d)
    if (typeof angle === 'number') scratch.rotation.set(0, angle, 0)
    else scratch.quaternion.copy(angle)
    scratch.updateMatrix()
    if (!groups.has(kind)) groups.set(kind, [])
    groups.get(kind).push([scratch.matrix.clone(), new THREE.Color(color)])
  }

  function beam(color, start, end, width, kind = 'box', depth = width) {
    const mid = new THREE.Vector3(...start)
    const vec = new THREE.Vector3(...end).sub(mid)
    mid.addScaledVector(vec, .5)
    const length = vec.length()
    const q = new THREE.Quaternion().setFromUnitVectors(up, vec.normalize())
    add(kind, color, mid.x, mid.y, mid.z, width, length, depth, q)
  }

  function flush(emissive = 0) {
    const material = new THREE.MeshLambertMaterial({ emissive })
    for (const [kind, instances] of groups) {
      const obj = new THREE.InstancedMesh(shapes[kind], material, instances.length)
      instances.forEach(([matrix, color], i) => {
        obj.setMatrixAt(i, matrix)
        obj.setColorAt(i, color)
      })
      obj.castShadow = obj.receiveShadow = shadows
      scene.add(obj)
    }
    groups.clear()
  }
  return { add, box: add.bind(null, 'box'), beam, flush }
}

function portCrane({ box, beam, add }, x, z) {
  const girder = 0xef660f
  for (const side of [-1, 1]) {
    const foot = x + side * .93
    box(steel, foot, .15, z, .8, .4, 1.65)
    for (const s of [-1, 1]) {
      beam(girder, [foot, .3, z + s * .58], [x + side * .35, 5, z + s * .3], .26)
      const pad = [foot, .55, z + s * .58]
      box(amber, ...pad, .53, .56, .55)
      box(steel, foot, .58, pad[2], .54, .12, .56)
    }
    beam(orange, [foot, 2.3, z], [x, 4, z], .21)
  }
  box(girder, x, 2.3, z, 1.7, .22, 1.3)
  box(steel, x - .15, 3.7, z, 2.9, .18, 1.46)
  box(orange, x - 1.05, 4.27, z, .93, 1, 1.12)
  box(0x1d526b, x - 1.10, 4.34, z, .94, .64, 1.16)
  box(0x76d4e6, x - 1.12, 4.55, z, .95, .13, 1.17)
  box(orange, x - 1.05, 4.8, z, 1.12, .12, 1.29)
  for (let k = 0; k < 14; k++) box(amber, x + 1.12, .28 + k * .24, z + .59, .34, .05, .05)
  for (const dx of [.96, 1.28]) box(amber, x + dx, 1.84, z + .59, .055, 3.66, .055)
  box(orange, x - 1.7, 5.2, z, 7.8, .42, .93)
  box(0x9a4b2b, x + 1.75, 4.69, z, 1, .68, 1.24)
  for (const side of [-1, 1]) {
    const p = [x, 6.9, z + side * .22]
    beam(orange, [x - .6, 5.37, z + side * .36], p, .17)
    beam(orange, [x + .6, 5.37, z + side * .36], p, .17)
    beam(steel, [x - 5.36, 5.42, z + side * .29], p, .038)
    beam(steel, [x + 2, 5.4, z + side * .29], p, .038)
    box(steel, x - 4.51 + side * .13, 4, z, .041, 2.2, .041)
    for (let i = 0; i < 10; i++) box(amber, x - 5.36 + i * .8, 5.6, z + side * .43, .038, .42, .038)
    box(amber, x - 1.76, 5.8, z + side * .43, 7.28, .045, .045)
  }
  box(steel, x - 4.51, 5, z, .75, .24, 1)
  box(amber, x - 4.51, 2.94, z, .62, .62, .46)
  for (let i = -1; i <= 1; i++) {
    const a = x - 4.51 + i * .30
    beam(steel, [a - .12, 2.74, z + .232], [a + .12, 3.14, z + .232], .118, 'box', .015)
  }
  add('pole', steel, x - 4.51, 2.48, z, .085, .38, .085)
  const hook = new THREE.Mesh(new THREE.TorusGeometry(.162, .049, 6, 14, 4.7), new THREE.MeshLambertMaterial({ color: steel }))
  hook.position.set(x - 4.51, 2.18, z)
  hook.rotation.z = 1.54
  return hook
}

function cargo({ box }, x, y, z, color) {
  box(color, x, y + .47, z, 2.28, .94, 1)
  for (let i = 0; i < 14; i++) box(color, x - 1.07 + i * .165, y + .47, z, .067, .84, 1.07)
  for (const dir of [-1, 1]) {
    box(color, x, y + .47 + dir * .43, z, 2.39, .085, 1.14)
    for (const dz of [-.26, .26]) box(0x9fb3c4, x + dir * 1.15, y + .47, z + dz, .042, .8, .04)
  }
  box(white, x - .79, y + .67, z + .54, .4, .14, .025)
  box(steel, x - .8, y + .69, z + .555, .29, .042, .01)
}

function palm({ add, beam }, x, z, h, angle) {
  const tx = x + Math.cos(angle) * h * .18
  const tz = z + Math.sin(angle) * h * .18
  for (let i = 0; i < 7; i++) {
    const point = t => [x + (tx-x)*t, h*t, z + (tz-z)*t]
    beam(i % 2 ? 0x885037 : 0xae7142, point(i/7), point((i + 1.05)/7), h * (.075 - i * .004), 'pole')
  }
  for (let i = 0; i < 10; i++) {
    const a = angle + i * TAU / 10
    const dx = Math.cos(a), dz = Math.sin(a)
    const length = h * (i % 2 ? .52 : .39)
    const point = (t, v) => [tx + length * t * dx, h + v * h, tz + length * t * dz]
    const top = point(.55, i % 2 ? .11 : .20)
    const tip = point(1, i % 2 ? -.12 : .07)
    const color = [0x569716, 0xb4d822, 0x76b921, 0x8cb916][i%4]
    beam(color, point(0, 0), top, h * .135, 'frond')
    beam(color, top, tip, h * .115, 'frond')
  }
  add('rock', 0x754734, tx, h - .09, tz, .19, .18, .18)
}

function dock(scene, size) {
  const p = builders(scene, true)
  const { box, add } = p
  const h = size / 2
  const slab = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshLambertMaterial({ map: deckTexture(size) }))
  slab.rotation.x = -Math.PI / 2
  slab.receiveShadow = true
  scene.add(slab)
  box(0x44576a, 0, -.53, 0, size, .94, size)
  for (const s of [-1, 1]) {
    for (let k = 0; k < size; k++) {
      const a = k + .5 - h
      box(0x989ea4, a, -.23, s*h, .984, .45, .08)
      box(0x989ea4, s*h, -.23, a, .08, .45, .984)
      if (k % 3 === 0) {
        box(steel, a, -.66, s*h, .46, 1.2, .34)
        box(steel, s*h, -.66, a, .34, 1.2, .46)
        box(orange, a, -.31, s*h, .35, .47, .4)
        box(orange, s*h, -.31, a, .4, .47, .35)
      }
    }
  }
  for (const side of [-1,1]) {
    const x = side * (h - 1.5)
    box(0x748792, x, -.71, -h - 2.02, 6.8, 1.38, 4)
    // Pier facings, edge lights and yellow railings fall outside playable cells.
    for (const dir of [-1,1]) {
      const ex = x + dir * 3.38
      box(steel, ex, -.42, -h - 2.02, .17, .6, 4.1)
      box(orange, ex, -.24, -h - 2.02, .19, .11, 4.1)
      for (let j = 0; j < 6; j++) {
        box(amber, ex, .22, -h - .12 - .76 * j, .052, .46, .052)
      }
      box(amber, ex, .44, -h - 2.02, .053, .06, 3.84)
    }
    for (let j = 0; j < 3; j++) {
      const px = x - side * 2.55
      const py = .08 + j * .17
      for (const n of [-1,0,1]) box(0x97532d, px + .29*n, py, -h - .68, .09, .116, .63)
      for (const n of [-2,-1,0,1,2]) box(0xc18b54, px, py + .078, -h - .68 + n*.135, .74, .055, .107)
    }
    cargo(p, x + side * .8, 0, -h - 1, side === 1 ? 0x2468b1 : 0xde4039)
    cargo(p, x - side * 1.6, 0, -h - 1, side === 1 ? 0xe55234 : 0x2278b8)
    cargo(p, x + side * .6, .94, -h - 1, side === 1 ? 0x348dd7 : 0x39a4ab)
    palm(p, x + side * 2.72, -h - 1.4, 4.1, -1.6 - side * .7)
    for (let i = 0; i < 3; i++) {
      const a = x - side * (1 + i * .46)
      add('pole', i === 1 ? 0xb8462a : 0x13678b, a, .27, -h - .23, .39, .55, .39)
      add('pole', white, a, .28, -h - .23, .40, .18, .40)
    }
  }
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * (h - 5.28) / 2
    box(steel, x, -.16, -h - .09, .66, .47, .32)
    box(amber, x, .082, -h - .09, .59, .068, .29)
    box(steel, x, .082, -h - .09, .12, .071, .295)
  }
  scene.add(portCrane(p, h - .81, -h - 2.69))
  box(0x707f86, -h - 1.5, -.71, -h * .42, 3, 1.38, 5.6)
  palm(p, -h - .89, -h * .42 - 1.55, 3.5, 4.2)
  palm(p, -h - 2.23, -h * .42, 2.75, 2.2)
  cargo(p, -h - 1.51, 0, -h * .42 + 1, 0x236fb5)
  cargo(p, -h - 1.51, 0, -h * .42 + 1.98, 0xf06241)
  p.flush()
}

// A shallow ring of cliffs leaves an unobstructed playfield in every camera shot.
function archipelago(scene, size) {
  const p = builders(scene, false)
  const random = sampler(71)
  for (let i = 0; i < 11; i++) {
    const a = i * TAU / 11 + .05
    const dist = size + 17 + random() * 24
    const cx = Math.cos(a) * dist
    const cz = Math.sin(a) * dist
    const height = 4 + 7 * random()
    p.add('rock', 0xffe0a1, cx, -1.14, cz, 7, .92, 6)
    for (let j = 0; j < 20; j++) {
      const t = j * 2.4
      const r = Math.sqrt(j / 20)
      const x = cx + Math.cos(t) * r * 5
      const z = cz + Math.sin(t) * r * 4
      const y = height * (1 - r) * (.7 + .3 * random())
      const w = 2 + random() * 2.3
      const c = [0x556489, 0x6b7493, 0x676c81][j % 3]
      p.add('crown', c, x, y*.5-.5, z, w, y+1, w, t)
      p.add('rock', [0x73b039, 0x43a454, 0x1a925c][j % 3], x, y-.07, z, w*.39, .51, w*.38)
    }
  }
  p.flush()
  for (let i = 0; i < 25; i++) {
    const a = i * TAU / 25
    const y = 6 + random() * 17
    for (let k = -2; k <= 2; k++) {
      const r = k * 1.76
      p.add('rock', 0xffffff, Math.sin(a)*70 + Math.cos(a)*r, y, Math.cos(a)*70 - Math.sin(a)*r, 2.78, .63 + (2-Math.abs(k)) * .65, 2.58)
    }
  }
  p.flush(0x8a8b98)
}

function ocean(scene, size) {
  const material = new THREE.ShaderMaterial({
    uniforms: { clock: { value: 0 }, rim: { value: size/2 } },
    vertexShader: `
      varying vec3 world;
      void main(){
        world = (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
      }`,
    fragmentShader: `
      uniform float clock, rim;
      varying vec3 world;
      float noise(vec2 p){
        vec2 s = floor(p);
        vec2 f = fract(p);
        vec4 d = vec4(0., 1., 41., 42.) + dot(s,vec2(1.,41.));
        vec4 v = fract(sin(d) * 431.36);
        return mix(mix(v.x, v.y, f.x), mix(v.z, v.w, f.x), f.y);
      }
      void main(){
        vec2 p = world.xz;
        float depth = length(p-cameraPosition.xz);
        float t = clock*.36;
        float n = noise(p*vec2(2.,4.7)+vec2(t,0.))*.55
                + noise(p*vec2(4.,9.)+vec2(-t,t))*.25
                + noise(p*.7-t)*.20;
        float d = max(abs(p.x),abs(p.y))-rim;
        vec3 sea = mix(vec3(.004,.225,.33),vec3(.004,.79,.77), n);
        float foam = .85*smoothstep(.7,.77,n) + smoothstep(.48,.65,n)*exp(-max(0.,d)*1.2);
        foam += .78*(1.-smoothstep(.1,.19,abs(d-n*.59)));
        sea = mix(sea, vec3(.8,.98,1.), clamp(foam,0.,1.));
        sea = mix(sea, vec3(.034,.34,.62), smoothstep(8.,39.,depth));
        sea = mix(sea, vec3(.65,.87,1.), smoothstep(42.,125.,depth));
        gl_FragColor = vec4(sea,1.);
        #include <colorspace_fragment>
      }`,
  })
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(260,260),material)
  sea.rotation.x = -Math.PI / 2
  sea.position.y = -1.01
  scene.add(sea)
  return time => { material.uniforms.clock.value = time }
}

export function buildWorld(scene, size) {
  scene.background = new THREE.Color(0xb3edff)
  scene.fog = new THREE.Fog(0xbaddff, 29, 100)
  const sky = new THREE.SphereGeometry(145, 32, 48)
  const positions = sky.attributes.position
  const colors = []
  const zenith = new THREE.Color(0x0084ef)
  for (let i = 0; i < positions.count; i++) {
    const t = Math.max(0, Math.min(1, positions.getY(i)/65))
    colors.push(...new THREE.Color(0xcbedff).lerp(zenith, Math.sqrt(t)))
  }
  sky.setAttribute('color',new THREE.Float32BufferAttribute(colors,3))
  scene.add(new THREE.Mesh(sky,new THREE.MeshBasicMaterial({ vertexColors:true, side: THREE.BackSide, fog:false })))
  const sun = new THREE.DirectionalLight(0xfff1db, 2.15)
  sun.position.set(-12,20,8)
  sun.castShadow = true
  const extent = size*.77+2
  Object.assign(sun.shadow.camera, { left:-extent, right:extent, bottom:-extent, top:extent, near:.1, far:60 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.mapSize.set(1024,1024)
  sun.shadow.normalBias = .018
  sun.shadow.bias = -.00024
  scene.add(sun, new THREE.HemisphereLight(0xe5f6ff,0xffdec9,1.8))
  dock(scene, size)
  archipelago(scene, size)
  return ocean(scene, size)
}
