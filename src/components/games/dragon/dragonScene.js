// ── dragonScene ───────────────────────────────────────────────────────────────
// Dragon Breath game engine: plain Canvas 2D, no React. DragonGame.jsx (and the
// standalone prototype) own the DOM; this owns layout, the baked background,
// the per-frame loop, the round state machine, fire particles and lanterns.
//
// Round loop (5 lanterns):
//   ready ─(start)→ inhale (paced, INHALE_MS) → exhale (waits for breath; fire
//   follows the breath-strength signal) → blep → rest → inhale … → finale
//
// Each exhale pours heat into the current lantern. Heat carries over between
// breaths, so a short breath still counts; a full breath lights one lantern.
// At most one lantern lights per breath, so the rhythm stays one-breath-one-light.
//
// Layers (POLISH layering rules): one baked bg canvas (sky, hills, posts,
// stars) redrawn only on resize, one game canvas drawn per frame. Fire uses
// 3 pre-baked radial sprites drawn with drawImage under 'lighter'; lanterns use
// pre-baked glow sprites. No per-frame allocation in the particle loop.
// Estimated per-frame cost: dragon ~30 path ops, ≤220 sprite draws, 5 lanterns
// — roughly 1–2ms JS on an iPhone 12 (estimate; needs an on-device check).

import { drawDragon, mouthPoint, DRAGON_W, DRAGON_H } from './dragonRig'

export const LANTERN_COUNT = 5
const INHALE_MS        = 4000
const BLEP_MS          = 1500
const REST_MS          = 1400
const FINALE_MS        = 5200
const LANTERN_HEAT     = 1.0    // strength·seconds to light one lantern (≈2s of a medium breath)
const EXHALE_ON        = 0.18   // strength that counts as "breathing fire"
const EXHALE_OFF       = 0.07
const EXHALE_END_MS    = 380    // quiet this long after fire → breath is over
const EXHALE_MIN_MS    = 350    // ignore blips shorter than this
const EXHALE_MAX_MS    = 7000   // fire auto-ends after this long
const HINT_AFTER_MS    = 5000   // nudge if no breath arrives
const MAX_PARTICLES    = 220
const LIGHT_UP_MS      = 900

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
const easeInOut = (x) => 0.5 - 0.5 * Math.cos(Math.PI * clamp01(x))

function makeSprite(size, stops) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  for (const [o, col] of stops) grad.addColorStop(o, col)
  g.fillStyle = grad
  g.fillRect(0, 0, size, size)
  return c
}

// Seeded PRNG so the baked stars don't reshuffle on every resize.
function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)
}

// ── Layout ─────────────────────────────────────────────────────────────────
function computeLayout(w, h) {
  const portrait = h > w * 1.1
  const ds = Math.min((w * (portrait ? 0.56 : 0.42)) / DRAGON_W, (h * 0.40) / DRAGON_H)
  const groundY = h * (portrait ? 0.84 : 0.86)
  const dragonX = Math.max(160 * ds, w * (portrait ? 0.34 : 0.24))
  const mouthY = groundY - 140 * ds
  const lanternR = Math.max(16, Math.min(34, Math.min(w, h) * 0.05))
  // Portrait: the string runs in from off-screen left (no left post — it would
  // spear the dragon) and the lanterns hang only on the part of it in front of
  // the dragon's face, so the fire always goes forward-and-up.
  let x0, x1, y0, y1, sag, u0, u1, leftPost
  if (portrait) {
    x0 = -w * 0.1; x1 = w * 0.94
    y0 = h * 0.16; y1 = h * 0.30
    sag = h * 0.06
    u0 = 0.46; u1 = 0.94; leftPost = false
  } else {
    x0 = Math.max(dragonX + 120 * ds, w * 0.46); x1 = w * 0.95
    y0 = Math.max(h * 0.16, mouthY - h * 0.34); y1 = y0 - h * 0.04
    sag = h * 0.08
    u0 = 1 / (LANTERN_COUNT + 1); u1 = 1 - u0; leftPost = true
  }
  const lanterns = []
  for (let i = 0; i < LANTERN_COUNT; i++) {
    const u = u0 + (u1 - u0) * i / (LANTERN_COUNT - 1)
    // quadratic string: ends (x0,y0)-(x1,y1), control pulled down by 2·sag
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2 + sag * 2
    const sx = (1 - u) * (1 - u) * x0 + 2 * u * (1 - u) * cx + u * u * x1
    const sy = (1 - u) * (1 - u) * y0 + 2 * u * (1 - u) * cy + u * u * y1
    lanterns.push({ sx, sy, drop: lanternR * (1.1 + 0.5 * ((i * 7) % 3) / 2) })
  }
  return { w, h, portrait, ds, groundY, dragonX, lanternR, string: { x0, y0, x1, y1, sag, leftPost }, lanterns }
}

// ── Background bake ────────────────────────────────────────────────────────
// Dusk sky (lavender → powder blue → warm cream at the horizon), faint stars,
// two hill bands in eucalyptus/sage, and the two posts the lantern string
// hangs from. Drawn once per resize.
function bakeBackground(bg, L, dpr) {
  const { w, h, groundY } = L
  bg.width = Math.round(w * dpr)
  bg.height = Math.round(h * dpr)
  const g = bg.getContext('2d')
  g.setTransform(dpr, 0, 0, dpr, 0, 0)

  const sky = g.createLinearGradient(0, 0, 0, groundY)
  sky.addColorStop(0, '#8C85B8')
  sky.addColorStop(0.45, '#A9B6D6')
  sky.addColorStop(0.85, '#E7D9C4')
  sky.addColorStop(1, '#F1E3C6')
  g.fillStyle = sky
  g.fillRect(0, 0, w, h)

  const r = rng(7)
  for (let i = 0; i < 40; i++) {
    const x = r() * w, y = r() * groundY * 0.55
    g.fillStyle = `rgba(255,250,235,${0.25 + r() * 0.45})`
    g.beginPath(); g.arc(x, y, 0.6 + r() * 1.3, 0, Math.PI * 2); g.fill()
  }

  // far hills
  g.fillStyle = '#9FBFB4'
  g.beginPath()
  g.moveTo(0, groundY - h * 0.12)
  for (let x = 0; x <= w; x += w / 8) g.lineTo(x, groundY - h * (0.10 + 0.05 * Math.sin(x / w * 5.1 + 1)))
  g.lineTo(w, h); g.lineTo(0, h); g.closePath(); g.fill()

  // posts for the lantern string
  const { x0, y0, x1, y1 } = L.string
  g.strokeStyle = '#6E5A4A'
  g.lineCap = 'round'
  g.lineWidth = Math.max(4, L.lanternR * 0.28)
  const posts = L.string.leftPost ? [[x0, y0], [x1, y1]] : [[x1, y1]]
  for (const [px, py] of posts) {
    g.beginPath(); g.moveTo(px, groundY + 6); g.lineTo(px, py - 6); g.stroke()
    g.fillStyle = '#D4A056'
    g.beginPath(); g.arc(px, py - 8, g.lineWidth * 0.9, 0, Math.PI * 2); g.fill()
  }

  // near ground
  const grd = g.createLinearGradient(0, groundY - 20, 0, h)
  grd.addColorStop(0, '#6D9B8A')
  grd.addColorStop(1, '#4A7F6D')
  g.fillStyle = grd
  g.beginPath()
  g.moveTo(0, groundY - 8)
  g.quadraticCurveTo(w * 0.3, groundY - 26, w * 0.6, groundY - 4)
  g.quadraticCurveTo(w * 0.85, groundY + 10, w, groundY - 10)
  g.lineTo(w, h); g.lineTo(0, h); g.closePath(); g.fill()

  // a few grass tufts
  g.strokeStyle = 'rgba(62,94,82,0.55)'
  g.lineWidth = 2
  const r2 = rng(3)
  for (let i = 0; i < 26; i++) {
    const x = r2() * w, y = groundY + 6 + r2() * (h - groundY) * 0.8
    g.beginPath(); g.moveTo(x, y); g.lineTo(x - 3, y - 7); g.moveTo(x, y); g.lineTo(x + 3, y - 8); g.stroke()
  }
}

// ── Scene ──────────────────────────────────────────────────────────────────
export function createDragonScene({ canvas, bgCanvas, getStrength, onPhase, onLanternLit, onFinished, sound }) {
  const ctx = canvas.getContext('2d')
  let L = null
  let dpr = 1
  let raf = 0
  let last = 0
  let clock = 0

  // sprites (CSS-px sized at draw time)
  const S_CORE  = makeSprite(64, [[0, 'rgba(255,240,205,0.9)'], [0.4, 'rgba(252,214,150,0.6)'], [1, 'rgba(250,200,140,0)']])
  const S_FLAME = makeSprite(64, [[0, 'rgba(250,196,110,0.95)'], [0.5, 'rgba(236,160,80,0.55)'], [1, 'rgba(230,140,70,0)']])
  const S_EMBER = makeSprite(64, [[0, 'rgba(236,150,110,0.45)'], [0.5, 'rgba(210,130,120,0.18)'], [1, 'rgba(180,100,130,0)']])
  const S_GLOW  = makeSprite(128, [[0, 'rgba(255,214,140,0.55)'], [0.35, 'rgba(244,184,110,0.25)'], [1, 'rgba(240,170,100,0)']])

  // particle pool — struct-of-arrays, no per-frame allocation
  const px = new Float32Array(MAX_PARTICLES), py = new Float32Array(MAX_PARTICLES)
  const pvx = new Float32Array(MAX_PARTICLES), pvy = new Float32Array(MAX_PARTICLES)
  const plife = new Float32Array(MAX_PARTICLES), pmax = new Float32Array(MAX_PARTICLES)
  const psize = new Float32Array(MAX_PARTICLES)
  let emitAcc = 0

  // sparkles when a lantern lights (gentle, few, slow)
  const SPARKS = 36
  const sx = new Float32Array(SPARKS), sy = new Float32Array(SPARKS)
  const svx = new Float32Array(SPARKS), svy = new Float32Array(SPARKS), slife = new Float32Array(SPARKS)

  const lanterns = Array.from({ length: LANTERN_COUNT }, () => ({ heat: 0, lit: 0, litAt: -1 }))
  let target = 0

  const rig = { puff: 0, exhale: 0, glow: 0, blep: 0, blink: 0, aim: -0.3, t: 0 }
  let blinkAt = 2.5

  let phase = 'ready'
  let phaseT = 0           // ms in phase
  let fireT = 0            // ms of fire this breath
  let quietT = 0
  let breathStarted = false
  let litThisBreath = false
  let hinted = false
  let strength = 0

  function setPhase(p) {
    phase = p
    phaseT = 0
    onPhase?.(p, { target, lit: lanterns.filter((l) => l.lit > 0).length })
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    dpr = Math.min(window.devicePixelRatio || 1, 3)
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    L = computeLayout(w, h)
    if (bgCanvas) bakeBackground(bgCanvas, L, dpr)
  }

  function lanternPos(i, t) {
    const ln = L.lanterns[i]
    const swing = Math.sin(t * 1.1 + i * 1.7) * 0.05 + (i === target && phase === 'exhale' ? strength * 0.08 * Math.sin(t * 7) : 0)
    return {
      x: ln.sx + Math.sin(swing) * ln.drop,
      y: ln.sy + Math.cos(swing) * ln.drop,
      swing,
    }
  }

  function emit(n, mx, my, tx, ty, s) {
    const dx = tx - mx, dy = ty - my
    const dist = Math.hypot(dx, dy) || 1
    const ang = Math.atan2(dy, dx)
    for (let k = 0; k < n; k++) {
      let slot = -1
      for (let i = 0; i < MAX_PARTICLES; i++) if (plife[i] <= 0) { slot = i; break }
      if (slot < 0) return
      const life = 0.55 + Math.random() * 0.35
      // weak breath falls short of the lantern, strong breath reaches it
      const reach = dist * (0.45 + 0.75 * s)
      const speed = reach / (life * 0.75)
      const a = ang + (Math.random() - 0.5) * (0.32 - 0.12 * s)
      px[slot] = mx; py[slot] = my
      pvx[slot] = Math.cos(a) * speed; pvy[slot] = Math.sin(a) * speed
      plife[slot] = life; pmax[slot] = life
      psize[slot] = L.ds * (16 + 18 * s) * (0.7 + Math.random() * 0.6)
    }
  }

  function sparkle(x, y) {
    for (let i = 0; i < SPARKS; i++) {
      const a = Math.random() * Math.PI * 2, v = 10 + Math.random() * 30
      sx[i] = x; sy[i] = y; svx[i] = Math.cos(a) * v; svy[i] = Math.sin(a) * v - 18
      slife[i] = 1.2 + Math.random() * 1.2
    }
  }

  // ── State machine ──
  function step(dt) {
    const dtMs = dt * 1000
    phaseT += dtMs
    strength = getStrength(dtMs)
    const t = clock

    // blink
    if (t > blinkAt) { rig.blink = 1; if (t > blinkAt + 0.14) { rig.blink = 0; blinkAt = t + 2.5 + Math.random() * 3 } }

    switch (phase) {
      case 'ready':
        rig.puff = 0.06 + 0.06 * Math.sin(t * 1.6)
        rig.glow = 0.1
        rig.exhale += (0 - rig.exhale) * 0.2
        break

      case 'inhale': {
        const u = phaseT / INHALE_MS
        rig.puff = easeInOut(u)
        rig.glow = 0.15 + 0.85 * rig.puff
        rig.exhale += (0 - rig.exhale) * 0.2
        sound?.inhale(u < 1 ? Math.sin(Math.PI * clamp01(u)) : 0)
        if (u >= 1) {
          sound?.inhale(0)
          breathStarted = false; litThisBreath = false; hinted = false
          fireT = 0; quietT = 0
          setPhase('exhale')
        }
        break
      }

      case 'exhale': {
        const s = strength
        rig.exhale += (s - rig.exhale) * 0.35
        sound?.fire(s)
        if (s > EXHALE_ON) breathStarted = true
        if (breathStarted) {
          fireT += dtMs
          // the dragon deflates as the fire goes out
          rig.puff = Math.max(0, rig.puff - s * dt / 2.4)
          rig.glow = Math.max(rig.puff, s)
          const ln = lanterns[target]
          if (ln && !litThisBreath) {
            ln.heat += s * dt
            if (ln.heat >= LANTERN_HEAT) {
              ln.heat = LANTERN_HEAT
              ln.litAt = clock
              litThisBreath = true
              const p = lanternPos(target, clock)
              sparkle(p.x, p.y + L.lanternR * 0.4)
              sound?.chime(target)
              onLanternLit?.(target)
            }
          }
          quietT = s < EXHALE_OFF ? quietT + dtMs : 0
          if ((quietT > EXHALE_END_MS && fireT > EXHALE_MIN_MS) || fireT > EXHALE_MAX_MS) {
            sound?.fire(0)
            setPhase('blep')
          }
        } else if (!hinted && phaseT > HINT_AFTER_MS) {
          hinted = true
          onPhase?.('hint', {})
        }
        break
      }

      case 'blep': {
        const u = phaseT / BLEP_MS
        rig.exhale += (0 - rig.exhale) * 0.25
        rig.puff += (0 - rig.puff) * 0.08
        rig.glow += (0.1 - rig.glow) * 0.05
        rig.blep = u < 0.2 ? easeInOut(u / 0.2) : u > 0.8 ? 1 - easeInOut((u - 0.8) / 0.2) : 1
        if (u >= 1) {
          rig.blep = 0
          if (litThisBreath) target++
          if (target >= LANTERN_COUNT) setPhase('finale')
          else setPhase('rest')
        }
        break
      }

      case 'rest':
        rig.puff += (0.05 - rig.puff) * 0.06
        if (phaseT >= REST_MS) setPhase('inhale')
        break

      case 'finale': {
        const u = phaseT / FINALE_MS
        rig.puff = 0.08 + 0.05 * Math.sin(t * 1.4)
        rig.glow += (0.35 - rig.glow) * 0.03
        rig.blep = u > 0.35 && u < 0.6 ? 1 : rig.blep * 0.9
        if (phaseT >= FINALE_MS && phaseT - dtMs < FINALE_MS) onFinished?.()
        break
      }
    }

    // lanterns light up smoothly
    for (const ln of lanterns) {
      if (ln.litAt >= 0) ln.lit = clamp01((clock - ln.litAt) / (LIGHT_UP_MS / 1000))
    }

    // aim toward the current lantern
    if (L) {
      const ti = Math.min(target, LANTERN_COUNT - 1)
      const tp = lanternPos(ti, t)
      const m = mouthPoint(rig)
      const mx = L.dragonX + m.x * L.ds, my = L.groundY + m.y * L.ds
      const want = Math.max(-0.75, Math.min(0.25, Math.atan2(tp.y - my, tp.x - mx)))
      rig.aim += (want - rig.aim) * 0.1

      // fire
      if (phase === 'exhale' && strength > 0.04) {
        emitAcc += dt * (40 + 170 * strength)
        const n = emitAcc | 0
        emitAcc -= n
        if (n) emit(n, mx, my, tp.x, tp.y + L.lanternR * 0.3, strength)
      } else emitAcc = 0
    }
    rig.t = t
  }

  // ── Drawing ──
  function drawLantern(i, t) {
    const ln = lanterns[i]
    const { x, y, swing } = lanternPos(i, t)
    const R = L.lanternR
    const anchor = L.lanterns[i]
    const lit = ln.lit
    const warm = Math.max(lit, (ln.heat / LANTERN_HEAT) * 0.45)
    const flick = 0.92 + 0.08 * Math.sin(t * 8 + i) * Math.sin(t * 5.1 + i * 2)

    // cord
    ctx.strokeStyle = 'rgba(80,64,60,0.8)'
    ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.moveTo(anchor.sx, anchor.sy); ctx.lineTo(x, y - R * 0.95); ctx.stroke()

    // halo
    if (warm > 0.02) {
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = warm * flick
      const hr = R * (3.2 + 0.6 * lit)
      ctx.drawImage(S_GLOW, x - hr, y - hr, hr * 2, hr * 2)
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
    }

    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(-swing)
    // caps
    ctx.fillStyle = '#6E5A4A'
    ctx.beginPath(); ctx.roundRect(-R * 0.45, -R * 1.02, R * 0.9, R * 0.22, 3); ctx.fill()
    ctx.beginPath(); ctx.roundRect(-R * 0.4, R * 0.82, R * 0.8, R * 0.2, 3); ctx.fill()
    // paper body: blend muted lavender-cream → warm glowing amber
    const r0 = 214 + (255 - 214) * warm, g0 = 206 + (214 - 206) * warm, b0 = 222 + (150 - 222) * warm
    ctx.fillStyle = `rgb(${r0 | 0},${g0 | 0},${b0 | 0})`
    ctx.beginPath(); ctx.ellipse(0, 0, R * 0.82, R * 0.9, 0, 0, Math.PI * 2); ctx.fill()
    if (warm > 0.02) {
      ctx.globalAlpha = warm * flick
      ctx.drawImage(S_CORE, -R * 0.7, -R * 0.7, R * 1.4, R * 1.4)
      ctx.globalAlpha = 1
    }
    // ribs
    ctx.strokeStyle = `rgba(110,90,74,${0.35 + 0.2 * (1 - warm)})`
    ctx.lineWidth = 1.4
    for (const k of [-0.45, 0, 0.45]) {
      ctx.beginPath(); ctx.ellipse(0, 0, R * 0.82 * Math.abs(k) + 0.1, R * 0.9, 0, 0, Math.PI * 2); ctx.stroke()
    }
    // tassel
    ctx.strokeStyle = '#D4A056'
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(0, R * 1.02); ctx.lineTo(Math.sin(t * 2 + i) * 2, R * 1.45); ctx.stroke()
    ctx.restore()
  }

  function draw() {
    const { w, h } = L
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const t = clock

    // lantern string
    const { x0, y0, x1, y1, sag } = L.string
    ctx.strokeStyle = 'rgba(80,64,60,0.75)'
    ctx.lineWidth = 1.6
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + sag * 2, x1, y1); ctx.stroke()
    for (let i = 0; i < LANTERN_COUNT; i++) drawLantern(i, t)

    // dragon
    ctx.save()
    ctx.translate(L.dragonX, L.groundY)
    ctx.scale(L.ds, L.ds)
    // soft ground shadow
    ctx.fillStyle = 'rgba(40,70,60,0.22)'
    ctx.beginPath(); ctx.ellipse(10, 2, 110 * (1 + 0.1 * rig.puff), 12, 0, 0, Math.PI * 2); ctx.fill()
    drawDragon(ctx, rig)
    ctx.restore()

    // fire (additive)
    ctx.globalCompositeOperation = 'lighter'
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (plife[i] <= 0) continue
      const age = 1 - plife[i] / pmax[i]
      const spr = age < 0.22 ? S_CORE : age < 0.6 ? S_FLAME : S_EMBER
      const s = psize[i] * (0.55 + 1.4 * age)
      ctx.globalAlpha = Math.pow(1 - age, 1.3) * 0.5
      ctx.drawImage(spr, px[i] - s, py[i] - s, s * 2, s * 2)
    }
    // sparkles
    for (let i = 0; i < SPARKS; i++) {
      if (slife[i] <= 0) continue
      ctx.globalAlpha = Math.min(1, slife[i]) * 0.9
      const s = 3 + 3 * Math.min(1, slife[i])
      ctx.drawImage(S_CORE, sx[i] - s, sy[i] - s, s * 2, s * 2)
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
  }

  function integrate(dt) {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (plife[i] <= 0) continue
      plife[i] -= dt
      pvx[i] *= 1 - 0.9 * dt
      pvy[i] = pvy[i] * (1 - 0.9 * dt) - 90 * dt   // buoyancy: flames curl upward
      px[i] += pvx[i] * dt
      py[i] += pvy[i] * dt
    }
    for (let i = 0; i < SPARKS; i++) {
      if (slife[i] <= 0) continue
      slife[i] -= dt
      svx[i] *= 1 - 1.5 * dt; svy[i] = svy[i] * (1 - 1.5 * dt) - 6 * dt
      sx[i] += svx[i] * dt; sy[i] += svy[i] * dt
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame)
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016)
    last = now
    clock += dt
    if (!L) resize()
    if (!L) return
    step(dt)
    integrate(dt)
    draw()
  }

  const ro = new ResizeObserver(resize)
  ro.observe(canvas)
  resize()
  raf = requestAnimationFrame(frame)

  return {
    start() { if (phase === 'ready') setPhase('inhale') },
    get phase() { return phase },
    // test hook: snapshot the rig/lantern state
    debug: () => ({ phase, target, rig: { ...rig }, heat: lanterns.map((l) => l.heat) }),
    destroy() { cancelAnimationFrame(raf); ro.disconnect() },
  }
}

// exported for the offline render check
export { computeLayout, bakeBackground }
