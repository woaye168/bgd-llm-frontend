/** @param {HTMLCanvasElement} canvas @param {boolean} ambient */
export function startWave(canvas, ambient) {
  const ctx = canvas.getContext('2d', { alpha: true })
  if (!ctx) return null
  const reduced = matchMedia('(prefers-reduced-motion: reduce)'),
    tau = Math.PI * 2
  const dark = document.body.classList.contains('dark')
  const control = new AbortController(),
    options = { passive: true, signal: control.signal }
  const pointer = { x: 0, y: 0, active: false, power: 0 }
  let w = 0,
    h = 0,
    scale = 1,
    dots = [],
    ink,
    shine,
    stage = 0,
    raf = 0,
    previous = 0,
    inView = true,
    disposed = false
  const clamp = (x) => Math.max(0, Math.min(1, x))
  const smooth = (x) => {
    x = clamp(x)
    return x * x * (3 - 2 * x)
  }
  function gradient(tints) {
    const g = ctx.createLinearGradient(0, 0, w, 0)
    tints.forEach(([x, color]) => g.addColorStop(x, color))
    return g
  }
  function resize() {
    if (disposed) return
    const box = canvas.getBoundingClientRect()
    w = box.width
    h = box.height
    if (!w || !h) return
    const density = Math.min(devicePixelRatio || 1, 2, Math.sqrt(1700000 / (w * h)))
    canvas.width = Math.round(w * density)
    canvas.height = Math.round(h * density)
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0)
    scale = Math.max(0.64, Math.min(1.14, w / 775))
    ink = gradient(
      dark
        ? [
            [0, '#877aff00'],
            [0.15, '#b6aaff'],
            [0.44, '#9585ff'],
            [0.68, '#778aff'],
            [0.88, '#75dfff'],
            [1, '#72beff00'],
          ]
        : [
            [0, '#a598ff00'],
            [0.16, '#7764ff'],
            [0.4, '#4b30ed'],
            [0.63, '#4333ed'],
            [0.82, '#3669fa'],
            [0.91, '#339fea'],
            [1, '#56baff00'],
          ],
    )
    shine = gradient([
      [0, '#a478ff00'],
      [0.26, dark ? '#f2deff' : '#8d4df7'],
      [0.57, dark ? '#e3ebff' : '#4a5cfe'],
      [0.85, dark ? '#b4ffff' : '#00badd'],
      [1, '#76deff00'],
    ])
    // Stable per-particle variation.
    let seed = 153
    const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
    dots = []
    const rows = ambient ? 35 : Math.min(56, Math.round(53 * scale)),
      cols = Math.min(204, Math.round(w / (4.45 * scale)))
    for (let j = 0; j < rows; j++) {
      const v = Math.sin(((j / (rows - 1)) * 2 - 1) * 1.28) / Math.sin(1.28),
        shift = random()
      for (let i = 0; i < cols; i++) {
        const hot = random() < 0.036
        dots.push({
          u: (i + shift + random() * 0.24) / cols,
          v,
          phase: random() * tau,
          fuzz: (random() - 0.5) * 1.5,
          sz: (0.71 + random() * 0.55) * (hot ? 1.48 : 1),
          hot,
          loose: false,
          ox: 0,
          oy: 0,
        })
      }
    }
    for (let i = 0; i < cols * 5; i++)
      dots.push({
        u: random(),
        v: random() * 2 - 1,
        phase: random() * tau,
        fuzz: (random() - 0.5) * 112,
        sz: random() * 1.35 + 0.4,
        hot: random() < 0.25,
        loose: true,
        ox: 0,
        oy: 0,
      })
    pointer.active = false
    pointer.power = 0
    paint(0)
    schedule()
  }
  function paint(dt) {
    if (!w || !h) return
    const t = stage,
      radius = Math.min(132, Math.max(70, w * 0.163)),
      r2 = radius * radius
    const response = 1 - Math.exp(-dt * 13),
      relax = 1 - Math.exp(-dt * 6.6)
    pointer.power += ((pointer.active ? 1 : 0) - pointer.power) * (pointer.active ? response : relax)
    ctx.clearRect(0, 0, w, h)
    // Layer by depth, then render each group with one gradient fill.
    const layers = Array.from({ length: 8 }, () => [])
    for (const p of dots) {
      const v = p.v,
        u = (p.u + t * (p.loose ? 0.021 : 0.028 + v * 0.003)) % 1
      const wave = u * 7.52 - 1.28 + Math.sin(t * 0.56) * 0.45 + 0.15 * Math.sin(5 * u - t * 0.75)
      const fold = Math.sin(wave),
        z = Math.cos(wave) * v
      const axis =
        0.5 +
        0.11 * Math.cos(8.35 * u + 0.17 + 0.58 * Math.sin(t * 0.5)) +
        0.038 * Math.cos(5 * u + 0.05 + t * 0.48)
      const width = (0.096 + 0.242 * u) * (0.98 + 0.06 * Math.cos(t * 0.9 + u * 5))
      const twist = width * (v * fold + 0.11 * Math.sin(v * 2.8 + wave * 1.8 + t * 0.45) * (1 - v * v))
      const drift = p.loose
        ? Math.cos(t * 0.8 + p.phase) * 13
        : 1.55 * Math.sin(29 * u + 3 * v - t * 1.2)
      const x = u * w + (p.loose ? Math.sin(t * 0.6 + p.phase) * 7 : 0) * scale
      const y = (axis + twist) * h + (p.fuzz + drift) * scale
      // Use the resting position, never the canvas transform, for hit testing.
      const dx = x - pointer.x,
        dy = y - pointer.y,
        d2 = dx * dx + dy * dy
      let hit = 0
      if (pointer.power > 0.002 && d2 < r2) {
        const d = Math.sqrt(d2) + 0.001
        hit = pointer.power * smooth(1 - d / radius)
        const scatter =
          radius * hit * (0.26 + 0.16 * Math.sin(p.phase + t * 2) + 0.1 * Math.cos(d * 0.1 - t * 4))
        const spin = 0.19 * radius * hit * Math.sin(p.phase * 0.7 + t * 1.7)
        p.ox += ((dx * scatter - dy * spin) / d - p.ox) * response
        p.oy += ((dy * scatter + dx * spin) / d - p.oy) * response
        p.originX = pointer.x
        p.originY = pointer.y
      } else if (
        Math.abs(p.ox) + Math.abs(p.oy) < 0.01 ||
        (x - p.originX) ** 2 + (y - p.originY) ** 2 > r2 * 1.44
      ) {
        p.ox = p.oy = 0
      } else {
        p.ox *= 1 - relax
        p.oy *= 1 - relax
      }
      const near = hit > 0.015 && hit > 0.52 * (0.5 + 0.5 * Math.sin(p.phase * 3))
      const front = Math.max(0, Math.cos(u * 12.5 + v * 1.8 - t * 2.2)) ** 16
      const layer = near
        ? 7
        : p.loose
          ? p.hot
            ? 2
            : 0
          : p.hot || front > 0.88
            ? 6
            : 1 +
              Math.floor(
                4 *
                  clamp(0.49 + 0.27 * z + 0.18 * Math.sin(p.phase) + 0.14 * Math.cos(11 * u - t * 1.8)),
              )
      const size =
        scale * p.sz * (1 + 0.2 * z + 0.11 * Math.sin(p.phase + t * 1.4) + 0.65 * hit + 0.21 * front)
      layers[layer].push(x + p.ox, y + p.oy, size)
    }
    let pulse
    if (layers[7].length) {
      pulse = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, radius)
      pulse.addColorStop(0, dark ? '#edffff' : '#00badd')
      pulse.addColorStop(0.47, dark ? '#76e9ff' : '#138bfa')
      pulse.addColorStop(1, dark ? '#aa99ff' : '#5038ef')
    }
    const alpha = [0.23, 0.39, 0.55, 0.7, 0.86, 0.96, 0.98, 0.93]
    layers.forEach((points, idx) => {
      ctx.globalAlpha = alpha[idx]
      ctx.fillStyle = idx === 6 ? shine : idx === 7 ? pulse || ink : ink
      ctx.beginPath()
      for (let i = 0; i < points.length; i += 3) {
        const x = points[i],
          y = points[i + 1],
          r = points[i + 2]
        if (r < 1.15) ctx.rect(x - r * 0.89, y - r * 0.89, r * 1.78, r * 1.78)
        else {
          ctx.moveTo(x + r, y)
          ctx.arc(x, y, r, 0, tau)
        }
      }
      ctx.fill()
    })
    ctx.globalAlpha = 1
  }
  function schedule() {
    if (!disposed && !raf && !document.hidden && inView && !reduced.matches)
      raf = requestAnimationFrame(frame)
  }
  function frame(ts) {
    raf = 0
    if (disposed || document.hidden || !inView || reduced.matches) return
    const diff = ts - previous
    if (!previous || diff >= (ambient ? 39 : 15)) {
      const dt = previous ? Math.min(0.06, diff / 1000) : 1 / 60
      previous = ts
      stage += dt
      paint(dt)
    }
    schedule()
  }
  function stop() {
    cancelAnimationFrame(raf)
    raf = previous = 0
    pointer.active = false
  }
  function refresh() {
    stop()
    if (reduced.matches) {
      pointer.power = 0
      for (const p of dots) p.ox = p.oy = 0
      paint(0)
    } else schedule()
  }
  function touch(e) {
    if (reduced.matches) return
    const box = canvas.getBoundingClientRect()
    pointer.x = e.clientX - box.left
    pointer.y = e.clientY - box.top
    pointer.active = true
  }
  if (!ambient) {
    for (const type of ['pointerenter', 'pointermove', 'pointerdown'])
      canvas.addEventListener(type, touch, options)
    for (const type of ['pointerleave', 'pointercancel', 'pointerup'])
      canvas.addEventListener(
        type,
        (e) => {
          if (type !== 'pointerup' || e.pointerType !== 'mouse') pointer.active = false
        },
        options,
      )
    window.addEventListener('blur', () => (pointer.active = false), options)
  }
  const ro = new ResizeObserver(resize),
    io = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting
      if (inView) schedule()
      else stop()
    })
  ro.observe(canvas)
  io.observe(canvas)
  document.addEventListener('visibilitychange', refresh, options)
  reduced.addEventListener('change', refresh, options)
  return () => {
    disposed = true
    stop()
    control.abort()
    ro.disconnect()
    io.disconnect()
  }
}
