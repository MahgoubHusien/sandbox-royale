import * as T from 'three'
import { buildWorld } from './world.js'
import { makeRobot, colorOf } from './robots.js'

const lerp = T.MathUtils.lerp,
  clamp = (x) => Math.min(1, Math.max(0, x))
const smooth = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x))
const vec = (x, y, z) => new T.Vector3(x, y, z)
function flat(color, opts = {}) {
  return new T.MeshBasicMaterial({ color, ...opts })
}
function mesh(g, m, parent) {
  const o = new T.Mesh(g, m)
  parent.add(o)
  return o
}
function makeStorm(scene) {
  const curtain = mesh(
    new T.CylinderGeometry(1, 1, 1.9, 128, 1, true),
    new T.ShaderMaterial({
      transparent: true,
      side: T.DoubleSide,
      depthWrite: false,
      uniforms: { time: { value: 0 } },
      vertexShader:
        'varying vec2 v;void main(){v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec2 v;uniform float time;
    void main(){
      float strip=pow(abs(cos(v.x*3.14159*96.)),380.);
      float flare=pow(abs(sin(v.x*3.14159*88.+time*.2)),60.)*pow(max(0.,1.-v.y),3.);
      float pulse=pow(max(0.,cos(v.y*7.-time*2.)),30.);
      float edge=pow(abs(2.*v.y-1.),75.);
      gl_FragColor=vec4(1.,.59+.32*edge,.08+.5*edge,.078+.32*strip+.75*flare+.03*pulse+edge);
    }`
    }),
    scene
  )
  const ring = mesh(new T.RingGeometry(0.993, 1.01, 128), flat(0xffba29), scene)
  ring.rotation.x = -Math.PI / 2
  return (zone, c, t) => {
    const r = Math.max(0.08, zone.radius)
    curtain.material.uniforms.time.value = t
    for (const el of [ring, curtain]) {
      el.position.set(zone.x - c, el === ring ? 0.038 : 0.95, zone.y - c)
      el.scale.set(r, el === ring ? r : 1, el === ring ? 1 : r)
    }
  }
}
function lootBox(scene, type) {
  const g = new T.Group()
  scene.add(g)
  const color = { weapon: 0xffb01c, armor: 0x578eff, medkit: 0x36e59d }[type]
  const paint = (w, h, d, y, col) => {
    const m = mesh(new T.BoxGeometry(w, h, d), flat(col), g)
    m.position.y = y
    return m
  }
  paint(0.37, 0.26, 0.33, 0.15, 0x243247)
  paint(0.39, 0.125, 0.35, 0.26, color)
  paint(0.095, 0.31, 0.36, 0.18, 0xfff4cd)
  paint(0.4, 0.046, 0.36, 0.175, 0x182435)
  if (type === 'medkit') paint(0.28, 0.015, 0.08, 0.337, 0xfff4cd)
  const halo = mesh(new T.RingGeometry(0.28, 0.31, 16), flat(color), g)
  halo.rotation.x = -Math.PI / 2
  halo.position.y = 0.03
  return g
}
function shotFX(scene, i) {
  const g = new T.Group()
  scene.add(g)
  const col = colorOf(i),
    glow = flat(col, { transparent: true, opacity: 0.6, depthWrite: false })
  const trail = mesh(new T.CylinderGeometry(0.062, 0.031, 1, 7), glow, g)
  const core = mesh(new T.CylinderGeometry(0.018, 0.01, 1, 7), flat(0xfffbea), g)
  const spark = mesh(new T.IcosahedronGeometry(1, 1), flat(0xffffbc), g)
  const sparks = Array.from({ length: 12 }, (_, j) =>
    mesh(new T.BoxGeometry(0.03, 0.18, 0.03), flat(j % 2 ? 0xffad16 : 0xfff3a0), g)
  )
  return (start, end, q, dead) => {
    g.visible = q >= 0.05 && q <= 1
    if (!g.visible) return
    const p = clamp((q - 0.05) / 0.45),
      a = start.clone().lerp(end, clamp((q - 0.27) / 0.43)),
      b = start.clone().lerp(end, p)
    const d = b.clone().sub(a)
    for (const obj of [core, trail]) {
      obj.position.lerpVectors(a, b, 0.5)
      obj.scale.y = d.length()
      if (d.length()) obj.quaternion.setFromUnitVectors(vec(0, 1, 0), d.clone().normalize())
    }
    const age = clamp((q - 0.47) * 2)
    spark.position.copy(b)
    spark.scale.setScalar(0.093 * (1 - age) + (dead ? 0.43 : 0.18) * Math.sin(Math.PI * age))
    sparks.forEach((s, j) => {
      const dir = vec(Math.cos(j * 2.4), 0.24 + Math.sin(j * 23) * 0.65, Math.sin(j * 2.4)).normalize()
      s.position.copy(end).addScaledVector(dir, (0.17 + age * (dead ? 1 : 0.54)) * (j % 2 ? 0.74 : 1))
      s.quaternion.setFromUnitVectors(vec(0, 1, 0), dir)
      s.scale.setScalar(Math.sin(Math.PI * age) * (dead ? 1.55 : 1))
    })
  }
}
export function createArena(canvas, replay, capture = false) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: capture })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(42, 1, 0.04, 320)
  const { size, frames, roster } = replay,
    c = (size - 1) / 2
  const world = buildWorld(scene, size),
    storm = makeStorm(scene)
  const models = roster.map((bot, i) => {
    const robot = makeRobot(i)
    scene.add(robot.root)
    return { ...robot, id: bot.id, fire: shotFX(scene, i) }
  })
  const focus = mesh(
    new T.RingGeometry(0.545, 0.575, 48),
    flat(0x00ffff, { side: T.DoubleSide }),
    scene
  )
  focus.rotation.x = -Math.PI / 2
  const pool = { weapon: [], armor: [], medkit: [] }
  const index = (id) => roster.findIndex((b) => b.id === id)
  const pos = (b) => vec(b.x - c, 0, b.y - c)
  const hits = frames.map((f) => f.events.filter((e) => e.type === 'hit'))
  // Each shot holds the same pair for a few turns. Derive framing from the log,
  // so a seek and continuous playback place the camera at the same coordinates.
  function story(k) {
    const end = frames.length - 1
    if (k === end && frames[end].events.some((e) => e.type === 'hit')) {
      const h = hits[k].find((e) => e.actor === replay.winner) || hits[k][0]
      return [h.actor, h.target]
    }
    const block = Math.floor((k - 1) / 4) * 4 + 1
    const actions = [...hits[k], ...hits.slice(block, block + 4).flat()]
    const hit = actions.find(
      (h) => frames[k - 1].bots[index(h.actor)].hp && frames[k - 1].bots[index(h.target)].hp
    )
    if (hit) return [hit.actor, hit.target]
    const active = frames[k - 1].bots.filter((b) => b.hp)
    return [active[0]?.id || roster[0].id]
  }
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6))
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  resize()
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  const ray = new T.Raycaster()
  function pick(x, y) {
    ray.setFromCamera(new T.Vector2((2 * x) / innerWidth - 1, 1 - (2 * y) / innerHeight), camera)
    const obj = ray.intersectObjects(
      models.filter((m) => m.root.visible).map((m) => m.root),
      true
    )[0]?.object
    if (obj) return models.find((m) => m.root.getObjectById(obj.id))?.id
  }
  function draw(u, mode, selected, poster = false) {
    const last = frames.length - 1,
      k = Math.min(last, Math.floor(u) + 1),
      q = clamp(u - k + 1),
      move = smooth((q - 0.1) / 0.76)
    const from = frames[k - 1],
      to = frames[k],
      f = q < 0.5 ? from : to
    const now = Math.min(u, last + 2)
    world(now)
    const zone = {}
    for (const key of ['x', 'y', 'radius']) zone[key] = lerp(from.zone[key], to.zone[key], move)
    storm(zone, c, now)
    const used = { weapon: 0, armor: 0, medkit: 0 }
    for (const item of f.loot) {
      const list = pool[item.type],
        i = used[item.type]++
      const g = (list[i] ??= lootBox(scene, item.type))
      g.position.copy(pos(item))
      g.rotation.y = 0.3
      g.visible = true
    }
    for (const [type, list] of Object.entries(pool))
      for (let i = used[type]; i < list.length; i++) list[i].visible = false
    const points = from.bots.map((b, i) => pos(b).lerp(pos(to.bots[i]), move))
    models.forEach((m, i) => {
      const a = from.bots[i],
        b = to.bots[i],
        hit = hits[k].find((h) => h.actor === b.id)
      const v = points[i],
        dir = pos(b).sub(pos(a))
      const rival = hit?.target || hits[k].find((h) => h.target === b.id)?.actor
      const target = rival ? points[index(rival)] : null
      const approaching = target
        ? target.clone().sub(v)
        : dir.lengthSq()
          ? dir
          : vec(zone.x - c, 0, zone.y - c).sub(v)
      m.root.visible = a.hp > 0 && (b.hp > 0 || q < 0.92)
      m.root.position.copy(v)
      m.root.rotation.y = Math.atan2(approaching.x, approaching.z)
      const dying = b.hp ? 0 : smooth((q - 0.49) * 2.4)
      m.root.scale.setScalar(1 - dying)
      m.root.rotation.z = dying * 1.45
      m.animate(now, dir.lengthSq() ? 1 : 0, hit ? Math.sin(q * Math.PI) : 0, a.weapon)
      if (hit)
        m.fire(
          m.gun.localToWorld(vec(0, 0, 0.27)),
          target.clone().add(vec(0, 0.43, 0)),
          q,
          !to.bots[index(hit.target)].hp
        )
      else m.fire(null, null, -1)
    })
    let [actor, other] = story(k)
    if (poster && hits[k].length) {
      const h = hits[k].find((e) => e.actor === 'S01') || hits[k][0]
      actor = h.actor
      other = h.target
    }
    if (u >= last && replay.winner) {
      actor = replay.winner
      other = null
    }
    if (selected) {
      actor = selected
      other = hits[k].find((h) => h.actor === actor)?.target
    }
    const i = index(actor),
      p = points[i],
      aim = other ? points[index(other)] : null
    focus.position.copy(p)
    focus.position.y = 0.04
    focus.visible = models[i].root.visible
    focus.material.color.set(colorOf(i)).lerp(new T.Color('#ffffff'), 0.48)
    const portrait = camera.aspect < 1,
      zoom = Math.max(1, 1.28 / camera.aspect)
    const wide =
      mode === 'wide' || (!poster && !selected && u < 2.6) || (!aim && !selected && u < last - 1)
    if (wide) {
      const scale = mode === 'wide' ? size : Math.min(size, Math.max(6, zone.radius * 2.4))
      const center = vec(zone.x - c, 0, zone.y - c)
      const az = mode === 'wide' ? 0 : 0.08 + now * 0.035
      camera.position
        .copy(center)
        .add(
          vec(Math.sin(az) * 0.72, mode === 'wide' ? 1.48 : 1.03, Math.cos(az) * 0.96).multiplyScalar(
            scale * zoom
          )
        )
      camera.lookAt(center)
    } else if (aim) {
      const axis = aim.clone().sub(p).normalize(),
        side = vec(-axis.z, 0, axis.x)

      const span = p.distanceTo(aim),
        d = Math.max(2.85, span * 1.03 + 1.02) * zoom
      const mid = p.clone().lerp(aim, 0.45)
      const rise = portrait ? 0.6 : 0.165
      camera.position
        .copy(mid)
        .addScaledVector(side, d * (0.82 + 0.035 * Math.cos(now)))
        .addScaledVector(axis, -0.46 * d)
      camera.position.y = 0.55 + d * rise
      camera.lookAt(mid.add(vec(0, 0.28, 0)))
    } else {
      const az = now * 0.37
      camera.position
        .copy(p)
        .add(vec(Math.sin(az) * 2.35, 1.19, Math.cos(az) * 2.35).multiplyScalar(zoom))
      camera.lookAt(p.clone().add(vec(0, u >= last ? 0.64 : 0.44, 0)))
    }
    renderer.render(scene, camera)
    const projected = points.map((p) =>
      p
        .clone()
        .add(vec(0, 1.01, 0))
        .project(camera)
    )
    return { frame: f, actor, other, projected, wide }
  }
  return {
    draw,
    pick,
    resize,
    dispose() {
      observer.disconnect()
      scene.traverse((o) => {
        o.geometry?.dispose()
        o.material?.dispose?.()
        o.shadow?.dispose()
      })
      renderer.dispose()
    }
  }
}
