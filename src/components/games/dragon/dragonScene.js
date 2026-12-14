// ── dragonScene ───────────────────────────────────────────────────────────────
// Dragon Breath game engine: plain Canvas 2D, no React. DragonGame.jsx (and the
// standalone prototype) own the DOM; this owns layout, the baked background,
// the per-frame loop, the round state machine, fire particles and the ice.
//
// Story: a friend dragon is asleep, frozen in a block of ice. Each breath of
// dragon fire melts the block a little more; after MELT_BREATHS breaths the
// ice is gone and the friend wakes up.
//
// Round loop:
//   ready ─(start)→ inhale (paced, INHALE_MS) → exhale (waits for breath; fire
//   follows the breath-strength signal) → settle → rest → inhale … → wake → finale
//
// Each exhale pours heat into the ice. Heat carries over between breaths, so a
// short breath still counts, but one breath melts at most one step, so the
// rhythm stays one breath, one step.
//
// Layers (POLISH layering rules): one baked bg canvas (sky, hills, ground)
// redrawn only on resize, one game canvas drawn per frame. Fire and steam are
// pre-baked radial sprites drawn with drawImage; no per-frame allocation in
// the particle loops. Estimated per-frame cost: two dragons ~60 path ops, ice
// ~20 path ops + 1 linear gradient, ≤220 fire + ≤40 steam + ≤24 drips —
// roughly 1.5–2.5ms JS on an iPhone 12 (estimate; needs an on-device check).

import { drawDragon, mouthPoint, DRAGON_W, DRAGON_H, FRIEND_PALETTE } from './dragonRig'

export const MELT_BREATHS = 5
const INHALE_MS        = 4000
const SETTLE_MS        = 1000
const REST_MS          = 1400
const WAKE_MS          = 3600   // ice falls away → friend wakes and hops
const FINALE_MS        = 3200
const STEP_HEAT        = 1.0    // strength·seconds per melt step (≈2s of a medium breath)
const EXHALE_ON        = 0.18   // strength that counts as "breathing fire"
const EXHALE_OFF       = 0.07
const EXHALE_END_MS    = 380    // quiet this long after fire → breath is over
const EXHALE_MIN_MS    = 350
const EXHALE_MAX_MS    = 7000
const HINT_AFTER_MS    = 5000
const MAX_PARTICLES    = 220
const STEAM            = 40
const DRIPS            = 24
const FRIEND_SCALE     = 0.52   // friend size relative to the player's dragon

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

function rng(seed) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)
}

// ── Layout ─────────────────────────────────────────────────────────────────
function computeLayout(w, h) {
  const portrait = h > w * 1.1
  // the two characters side by side need ~470 dragon-units of width
  const ds = portrait
    ? Math.min((w * 0.94) / 470, (h * 0.36) / DRAGON_H)
    : Math.min((w * 0.40) / DRAGON_W, (h * 0.38) / DRAGON_H)
  const groundY = h * (portrait ? 0.74 : 0.84)
  const dragonX = portrait ? 158 * ds + w * 0.02 : Math.max(155 * ds, w * 0.24)
  // Ice block on the right, sized to enclose the (smaller) friend, tail and all.
  const fs = ds * FRIEND_SCALE
  const iceW = 320 * fs, iceH = 250 * fs
  const iceX = portrait ? w - iceW * 0.5 - w * 0.03 : Math.min(w * 0.74, w - iceW * 0.6 - 24)
  return { w, h, portrait, ds, fs, groundY, dragonX, ice: { x: iceX, w: iceW, h: iceH } }
}

// ── Background bake ────────────────────────────────────────────────────────
// Cool dusk sky (lavender → powder blue → pale cream at the horizon), faint
// stars, far hills, sage near ground with snow patches. Drawn once per resize.
function bakeBackground(bg, L, dpr) {
  const { w, h, groundY } = L
  bg.width = Math.round(w * dpr)
  bg.height = Math.round(h * dpr)
  const g = bg.getContext('2d')
  g.setTransform(dpr, 0, 0, dpr, 0, 0)

  const sky = g.createLinearGradient(0, 0, 0, groundY)
  sky.addColorStop(0, '#8C85B8')
  sky.addColorStop(0.5, '#A9B9D8')
  sky.addColorStop(0.88, '#E3E2DA')
  sky.addColorStop(1, '#EDE6D6')
  g.fillStyle = sky
  g.fillRect(0, 0, w, h)

  const r = rng(7)
  for (let i = 0; i < 40; i++) {
    const x = r() * w, y = r() * groundY * 0.5
    g.fillStyle = `rgba(255,250,235,${0.25 + r() * 0.45})`
    g.beginPath(); g.arc(x, y, 0.6 + r() * 1.3, 0, Math.PI * 2); g.fill()
  }

  g.fillStyle = '#9FBFB4'
  g.beginPath()
  g.moveTo(0, groundY - h * 0.12)
  for (let x = 0; x <= w; x += w / 8) g.lineTo(x, groundY - h * (0.10 + 0.05 * Math.sin(x / w * 5.1 + 1)))
  g.lineTo(w, h); g.lineTo(0, h); g.closePath(); g.fill()

  const grd = g.createLinearGradient(0, groundY - 20, 0, h)
  grd.addColorStop(0, '#7FA898')
  grd.addColorStop(1, '#55877A')
  g.fillStyle = grd
  g.beginPath()
  g.moveTo(0, groundY - 8)
  g.quadraticCurveTo(w * 0.3, groundY - 24, w * 0.6, groundY - 2)
  g.quadraticCurveTo(w * 0.85, groundY + 8, w, groundY - 6)
  g.lineTo(w, h); g.lineTo(0, h); g.closePath(); g.fill()

  g.fillStyle = 'rgba(241,244,246,0.3)'
  const r2 = rng(3)
  for (let i = 0; i < 6; i++) {
    const x = r2() * w, y = groundY + 14 + r2() * (h - groundY) * 0.7
    g.beginPath(); g.ellipse(x, y, 18 + r2() * 30, 4 + r2() * 4, 0, 0, Math.PI * 2); g.fill()
  }
}

// ── Scene ──────────────────────────────────────────────────────────────────
export function createDragonScene({ canvas, bgCanvas, getStrength, onPhase, onMelt, onFinished, sound }) {
  const ctx = canvas.getContext('2d')
  let L = null
  let dpr = 1
  let raf = 0
  let last = 0
  let clock = 0

  const S_CORE  = makeSprite(64, [[0, 'rgba(255,240,205,0.9)'], [0.4, 'rgba(252,214,150,0.6)'], [1, 'rgba(250,200,140,0)']])
  const S_FLAME = makeSprite(64, [[0, 'rgba(250,196,110,0.95)'], [0.5, 'rgba(236,160,80,0.55)'], [1, 'rgba(230,140,70,0)']])
  const S_EMBER = makeSprite(64, [[0, 'rgba(236,150,110,0.45)'], [0.5, 'rgba(210,130,120,0.18)'], [1, 'rgba(180,100,130,0)']])
  const S_STEAM = makeSprite(64, [[0, 'rgba(250,252,255,0.55)'], [0.6, 'rgba(240,246,252,0.22)'], [1, 'rgba(235,242,250,0)']])
  const S_GLINT = makeSprite(32, [[0, 'rgba(255,255,255,0.95)'], [1, 'rgba(255,255,255,0)']])

  // fire pool
  const px = new Float32Array(MAX_PARTICLES), py = new Float32Array(MAX_PARTICLES)
  const pvx = new Float32Array(MAX_PARTICLES), pvy = new Float32Array(MAX_PARTICLES)
  const plife = new Float32Array(MAX_PARTICLES), pmax = new Float32Array(MAX_PARTICLES)
  const psize = new Float32Array(MAX_PARTICLES)
  let emitAcc = 0
  // steam pool (rises where the fire meets the ice)
  const stx = new Float32Array(STEAM), sty = new Float32Array(STEAM)
  const stvx = new Float32Array(STEAM), stvy = new Float32Array(STEAM), stl = new Float32Array(STEAM)
  let steamAcc = 0
  // drip pool (falls from the ice while it melts)
  const dx = new Float32Array(DRIPS), dy = new Float32Array(DRIPS), dvy = new Float32Array(DRIPS), dl = new Float32Array(DRIPS)
  let dripAcc = 0

  // ice state
  let heat = 0          // total heat poured in
  let stepsDone = 0     // melt steps completed
  let melt = 0          // displayed melt 0..1 (eases toward the heat poured in)
  let meltingFor = 0    // seconds of recent melting (drives drips + wet sheen)
  let iceGone = 0       // 0..1 final fall-away
  const cr = rng(11)
  const CRACKS = Array.from({ length: 5 }, () => ({ u: 0.2 + cr() * 0.6, v: 0.15 + cr() * 0.5, a: cr() * Math.PI, l: 0.18 + cr() * 0.18 }))

  const rig = { puff: 0, exhale: 0, glow: 0, happy: 0, sleep: 0, blink: 0, aim: 0, t: 0 }
  const friend = { puff: 0, exhale: 0, glow: 0, happy: 0, sleep: 1, blink: 0, aim: 0, t: 0 }
  let friendHop = 0
  let blinkAt = 2.5

  let phase = 'ready'
  let phaseT = 0
  let fireT = 0
  let quietT = 0
  let breathStarted = false
  let steppedThisBreath = false
  let hinted = false
  let strength = 0

  function setPhase(p) {
    phase = p
    phaseT = 0
    onPhase?.(p, { steps: stepsDone })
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

  // current ice rectangle (shrinks from the top and sides as it melts)
  function iceRect() {
    const m = melt
    const w = L.ice.w * (1 - 0.18 * m)
    const h = L.ice.h * (1 - 0.42 * m)
    return { x: L.ice.x - w / 2, y: L.groundY - h, w, h, r: 10 + 28 * m }
  }

  function firstFree(arr, n) { for (let i = 0; i < n; i++) if (arr[i] <= 0) return i; return -1 }

  function emitFire(n, mx, my, tx, ty, s) {
    const ddx = tx - mx, ddy = ty - my
    const dist = Math.hypot(ddx, ddy) || 1
    const ang = Math.atan2(ddy, ddx)
    for (let k = 0; k < n; k++) {
      const i = firstFree(plife, MAX_PARTICLES)
      if (i < 0) return
      const life = 0.55 + Math.random() * 0.35
      const reach = dist * (0.45 + 0.75 * s)   // weak breath falls short, strong reaches
      const speed = reach / (life * 0.75)
      const a = ang + (Math.random() - 0.5) * (0.32 - 0.12 * s)
      px[i] = mx; py[i] = my
      pvx[i] = Math.cos(a) * speed; pvy[i] = Math.sin(a) * speed
      plife[i] = pmax[i] = life
      psize[i] = L.ds * (16 + 18 * s) * (0.7 + Math.random() * 0.6)
    }
  }

  // ── State machine ──
  function step(dt) {
    const dtMs = dt * 1000
    phaseT += dtMs
    strength = getStrength(dtMs)
    const t = clock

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
          breathStarted = false; steppedThisBreath = false; hinted = false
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
          rig.puff = Math.max(0, rig.puff - s * dt / 2.4)
          rig.glow = Math.max(rig.puff, s)
          if (!steppedThisBreath) {
            // heat only counts toward the current step; one step per breath
            heat = Math.min(heat + s * dt, (stepsDone + 1) * STEP_HEAT)
            if (s > 0.1) meltingFor = 1.2
            if (heat >= (stepsDone + 1) * STEP_HEAT - 1e-6) {
              stepsDone++
              steppedThisBreath = true
              sound?.chime(stepsDone - 1)
              onMelt?.(stepsDone)
            }
          }
          quietT = s < EXHALE_OFF ? quietT + dtMs : 0
          if ((quietT > EXHALE_END_MS && fireT > EXHALE_MIN_MS) || fireT > EXHALE_MAX_MS) {
            sound?.fire(0)
            setPhase('settle')
          }
        } else if (!hinted && phaseT > HINT_AFTER_MS) {
          hinted = true
          onPhase?.('hint', {})
        }
        break
      }

      case 'settle':
        rig.exhale += (0 - rig.exhale) * 0.25
        rig.puff += (0.05 - rig.puff) * 0.06
        rig.glow += (0.1 - rig.glow) * 0.05
        if (phaseT >= SETTLE_MS) setPhase(stepsDone >= MELT_BREATHS ? 'wake' : 'rest')
        break

      case 'rest':
        rig.puff += (0.05 - rig.puff) * 0.06
        if (phaseT >= REST_MS) setPhase('inhale')
        break

      case 'wake': {
        // the last of the ice falls away, the friend stirs, stretches, opens its eyes, hops
        const u = phaseT / WAKE_MS
        iceGone = clamp01(u / 0.35)
        friend.sleep = u < 0.45 ? 1 : 0
        friend.puff = u > 0.3 && u < 0.5 ? 0.5 * Math.sin((u - 0.3) / 0.2 * Math.PI) : friend.puff * 0.95
        friendHop = u > 0.55 ? Math.abs(Math.sin((u - 0.55) / 0.45 * Math.PI * 2)) * (1 - (u - 0.55) / 0.45) : 0
        friend.happy = u > 0.6 ? 1 : 0
        rig.happy = u > 0.65 ? 1 : 0
        if (u >= 1) setPhase('finale')
        break
      }

      case 'finale':
        rig.puff = 0.08 + 0.05 * Math.sin(t * 1.4)
        friend.puff = 0.08 + 0.05 * Math.sin(t * 1.4 + 1)
        rig.glow += (0.25 - rig.glow) * 0.03
        if (phaseT >= FINALE_MS && phaseT - dtMs < FINALE_MS) onFinished?.()
        break
    }

    // displayed melt eases toward the heat poured in, so the ice melts while
    // the fire is on it rather than jumping
    const target = Math.min(1, heat / (MELT_BREATHS * STEP_HEAT))
    melt += (target - melt) * Math.min(1, dt * 2.5)
    meltingFor = Math.max(0, meltingFor - dt)

    // the friend stirs a little once the ice gets thin
    friend.t = t * 0.6
    if (phase !== 'wake' && phase !== 'finale') friend.puff = melt > 0.55 ? 0.04 * Math.sin(t * 1.2) : 0

    if (L) {
      const ir = iceRect()
      const tx = ir.x + ir.w * 0.3, ty = ir.y + ir.h * 0.45
      const m = mouthPoint(rig)
      const mx = L.dragonX + m.x * L.ds, my = L.groundY + m.y * L.ds
      const want = Math.max(-0.75, Math.min(0.3, Math.atan2(ty - my, tx - mx)))
      rig.aim += (want - rig.aim) * 0.1

      if (phase === 'exhale' && strength > 0.04) {
        emitAcc += dt * (40 + 170 * strength)
        const n = emitAcc | 0
        emitAcc -= n
        if (n) emitFire(n, mx, my, tx, ty, strength)
        steamAcc += dt * 18 * strength
        while (steamAcc >= 1) {
          steamAcc -= 1
          const i = firstFree(stl, STEAM)
          if (i < 0) break
          stx[i] = ir.x + ir.w * (0.05 + Math.random() * 0.4); sty[i] = ir.y + ir.h * (0.2 + Math.random() * 0.5)
          stvx[i] = (Math.random() - 0.3) * 12; stvy[i] = -20 - Math.random() * 20
          stl[i] = 1.6 + Math.random() * 1.2
        }
      }
      // drips while melting, and a last burst as the ice falls away
      const dripRate = meltingFor > 0 ? 6 : phase === 'wake' && iceGone < 1 ? 14 : 0
      dripAcc += dt * dripRate
      while (dripAcc >= 1) {
        dripAcc -= 1
        const i = firstFree(dl, DRIPS)
        if (i < 0) break
        dx[i] = Math.random() < 0.5 ? ir.x + 4 + Math.random() * 6 : ir.x + ir.w - 4 - Math.random() * 6
        if (Math.random() < 0.4) dx[i] = ir.x + Math.random() * ir.w
        dy[i] = ir.y + ir.h * (0.3 + Math.random() * 0.6)
        dvy[i] = 10 + Math.random() * 20
        dl[i] = 1
      }
    }
    rig.t = t
  }

  // ── Drawing ──
  function roundRectPath(x, y, w, h, rTop, rBot) {
    ctx.beginPath()
    ctx.moveTo(x + rTop, y)
    ctx.lineTo(x + w - rTop, y)
    ctx.quadraticCurveTo(x + w, y, x + w, y + rTop)
    ctx.lineTo(x + w, y + h - rBot)
    ctx.quadraticCurveTo(x + w, y + h, x + w - rBot, y + h)
    ctx.lineTo(x + rBot, y + h)
    ctx.quadraticCurveTo(x, y + h, x, y + h - rBot)
    ctx.lineTo(x, y + rTop)
    ctx.quadraticCurveTo(x, y, x + rTop, y)
    ctx.closePath()
  }

  function drawFriendAndIce(t) {
    const ir = iceRect()
    const fade = 1 - iceGone

    // puddle grows as the ice melts
    ctx.fillStyle = 'rgba(190,220,236,0.55)'
    ctx.beginPath()
    ctx.ellipse(L.ice.x, L.groundY + 3, L.ice.w * (0.45 + 0.45 * melt), 5 + 8 * melt, 0, 0, Math.PI * 2)
    ctx.fill()

    // the friend, mirrored to face the player's dragon
    ctx.save()
    ctx.translate(L.ice.x - 22 * L.fs, L.groundY - friendHop * 14 * L.ds)
    ctx.scale(-L.fs, L.fs)
    ctx.fillStyle = 'rgba(40,70,60,0.2)'
    ctx.beginPath(); ctx.ellipse(10, 2, 100, 10, 0, 0, Math.PI * 2); ctx.fill()
    drawDragon(ctx, friend, FRIEND_PALETTE)
    ctx.restore()

    if (fade <= 0.001) return
    ctx.globalAlpha = fade
    // ice body: translucent, frostier (more opaque) while thick
    const frost = 0.78 - 0.5 * melt
    const grad = ctx.createLinearGradient(ir.x, ir.y, ir.x + ir.w, ir.y + ir.h)
    grad.addColorStop(0, `rgba(226,242,250,${frost})`)
    grad.addColorStop(0.55, `rgba(196,226,242,${frost * 0.85})`)
    grad.addColorStop(1, `rgba(170,208,232,${frost})`)
    roundRectPath(ir.x, ir.y, ir.w, ir.h, ir.r, 8)
    ctx.fillStyle = grad
    ctx.fill()
    ctx.lineWidth = 2.5
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'
    ctx.stroke()

    ctx.save()
    ctx.clip()
    // shine streaks
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'
    ctx.lineWidth = Math.max(3, ir.w * 0.05)
    ctx.beginPath()
    ctx.moveTo(ir.x + ir.w * 0.12, ir.y + ir.h * 0.55); ctx.lineTo(ir.x + ir.w * 0.45, ir.y + ir.h * 0.08)
    ctx.moveTo(ir.x + ir.w * 0.2, ir.y + ir.h * 0.75); ctx.lineTo(ir.x + ir.w * 0.36, ir.y + ir.h * 0.5)
    ctx.stroke()
    // warm wet sheen where the fire is melting it
    if (meltingFor > 0) {
      ctx.fillStyle = `rgba(255,236,200,${0.18 * Math.min(1, meltingFor)})`
      ctx.beginPath(); ctx.ellipse(ir.x + ir.w * 0.2, ir.y + ir.h * 0.45, ir.w * 0.35, ir.h * 0.4, 0, 0, Math.PI * 2); ctx.fill()
    }
    // a crack appears with each breath
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'
    ctx.lineWidth = 1.6
    for (let i = 0; i < Math.min(stepsDone, CRACKS.length); i++) {
      const c = CRACKS[i]
      const cx0 = ir.x + ir.w * c.u, cy0 = ir.y + ir.h * c.v
      const len = ir.w * c.l
      ctx.beginPath()
      ctx.moveTo(cx0, cy0)
      ctx.lineTo(cx0 + Math.cos(c.a) * len * 0.5, cy0 + Math.sin(c.a) * len * 0.5)
      ctx.lineTo(cx0 + Math.cos(c.a + 0.6) * len, cy0 + Math.sin(c.a + 0.6) * len)
      ctx.stroke()
    }
    ctx.restore()

    // a slow glint sliding along the top edge
    const gx = ir.x + ((t * 0.12) % 1.4) * ir.w
    if (gx < ir.x + ir.w) {
      const s = 8 * L.ds
      ctx.drawImage(S_GLINT, gx - s, ir.y + 2 - s, s * 2, s * 2)
    }
    ctx.globalAlpha = 1
  }

  function draw() {
    const { w, h } = L
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const t = clock

    drawFriendAndIce(t)

    ctx.fillStyle = 'rgba(200,228,244,0.9)'
    for (let i = 0; i < DRIPS; i++) {
      if (dl[i] <= 0) continue
      ctx.globalAlpha = Math.min(1, dl[i] * 2)
      ctx.beginPath(); ctx.ellipse(dx[i], dy[i], 2.2, 3.4, 0, 0, Math.PI * 2); ctx.fill()
    }
    ctx.globalAlpha = 1

    // the player's dragon
    ctx.save()
    ctx.translate(L.dragonX, L.groundY)
    ctx.scale(L.ds, L.ds)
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
      ctx.globalAlpha = Math.pow(1 - age, 1.3) * 0.42
      ctx.drawImage(spr, px[i] - s, py[i] - s, s * 2, s * 2)
    }
    ctx.globalCompositeOperation = 'source-over'

    // steam (soft, normal blend)
    for (let i = 0; i < STEAM; i++) {
      if (stl[i] <= 0) continue
      const s = (10 + 22 * (1 - Math.min(1, stl[i] / 2))) * L.ds
      ctx.globalAlpha = Math.min(1, stl[i]) * 0.7
      ctx.drawImage(S_STEAM, stx[i] - s, sty[i] - s, s * 2, s * 2)
    }
    ctx.globalAlpha = 1
  }

  function integrate(dt) {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (plife[i] <= 0) continue
      plife[i] -= dt
      pvx[i] *= 1 - 0.9 * dt
      pvy[i] = pvy[i] * (1 - 0.9 * dt) - 90 * dt
      px[i] += pvx[i] * dt
      py[i] += pvy[i] * dt
    }
    for (let i = 0; i < STEAM; i++) {
      if (stl[i] <= 0) continue
      stl[i] -= dt
      stx[i] += stvx[i] * dt; sty[i] += stvy[i] * dt
    }
    for (let i = 0; i < DRIPS; i++) {
      if (dl[i] <= 0) continue
      dvy[i] += 260 * dt
      dy[i] += dvy[i] * dt
      if (L && dy[i] >= L.groundY) dl[i] = 0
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
    debug: () => ({ phase, stepsDone, melt, heat }),
    destroy() { cancelAnimationFrame(raf); ro.disconnect() },
  }
}

export { computeLayout, bakeBackground }
