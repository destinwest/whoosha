// ── dragonRig ─────────────────────────────────────────────────────────────────
// The dragon, drawn from simple shapes in Canvas 2D. No image assets.
//
// The whole character is driven by a small set of rig values — the same shape
// a Rive state machine / view model would take, so this drawing can later be
// swapped for a Rive artboard without touching the game logic:
//
//   puff    0..1  inhale fullness: body + cheeks swell, head tilts back, wings lift
//   exhale  0..1  fire strength: jaw opens, body leans in, squash
//   glow    0..1  chest embers
//   happy   0..1  happy ^ ^ squint
//   sleep   0..1  sleeping eyes (closed, lids curved down) — the frozen friend
//   blink   0..1  eyelid closure
//   aim     rad   where the head points while breathing fire (0 = straight right)
//   t       s     clock for idle motion (tail sway, ember flicker)
//
// Coordinate space: origin on the ground under the body, +x right (the dragon
// faces right), -y up. Nominal size ≈ 300 wide × 250 tall; the caller sets the
// transform (translate + uniform scale). Everything below is plain fills and
// strokes — ~30 path ops per frame, no gradients except the ember glow.

export const DRAGON_W = 300
export const DRAGON_H = 250

const BASE = {
  body:     '#5B9FAA',   // soft teal (palette: secondary)
  bodyDark: '#467F8A',
  line:     '#3F7682',   // soft outline, a shade of the body (not dark ink)
  belly:    '#8ED1BC',   // minty belly
  bellyLn:  '#74BBA6',
  freckle:  '#7DBDC6',
  wing:     '#9B8FC4',   // lavender
  wingDark: '#7E72A8',
  spike:    '#D4A056',   // warm amber
  crestLn:  '#B98A45',
  horn:     '#F1E3C6',
  eye:      '#FFF8EC',
  pupil:    '#2E3B45',
  cheek:    '#E89A9A',
  mouth:    '#5A3346',
  tongue:   '#EE8FA0',
  tongueLn: '#C76A7E',
  ember:    '242,182,90',
}

// Second character: the frozen friend. Same rig, soft lavender + pink crest.
export const FRIEND_PALETTE = {
  body: '#A99BD3', bodyDark: '#8C7FBA', line: '#7366A6',
  belly: '#F1E3C6', bellyLn: '#DCCBA8', freckle: '#BFB3E3',
  wing: '#8ED1BC', wingDark: '#6FB8A2', spike: '#EBA9B8', horn: '#F1E3C6',
  eye: '#FFF8EC', pupil: '#2E3B45', cheek: '#E89A9A', mouth: '#5A3346',
  tongue: '#EE8FA0', tongueLn: '#C76A7E', ember: '242,182,90',
}

// Active palette — swapped for the duration of one drawDragon call.
let C = BASE

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)

// Body proportions for a given rig — shared by the drawing and mouthPoint so
// the fire always leaves the actual mouth.
function bodyFrame(r) {
  const sx = 1 + 0.14 * r.puff - 0.05 * r.exhale
  const sy = 1 + 0.10 * r.puff - 0.04 * r.exhale
  const lean = 6 * r.exhale - 4 * r.puff   // lean in when breathing fire
  return { sx, sy, lean }
}

function headAngle(r) {
  const base = -0.04 - 0.22 * r.puff
  return base + (r.aim - base) * clamp01(r.exhale * 1.6)
}

function headPivot(r, f) {
  return { x: 34 * f.sx + f.lean, y: -132 * f.sy }
}

// Head-space → dragon-space.
function fromHead(px, py, pivot, a) {
  const c = Math.cos(a), s = Math.sin(a)
  return { x: pivot.x + px * c - py * s, y: pivot.y + px * s + py * c }
}

// Where fire comes out, in dragon space, plus the mouth's facing angle.
export function mouthPoint(r) {
  const f = bodyFrame(r)
  const a = headAngle(r)
  const jaw = clamp01(r.exhale) * 16
  const p = fromHead(94, 6 + jaw * 0.5, headPivot(r, f), a)
  return { x: p.x, y: p.y, angle: a }
}

function ellipse(ctx, x, y, rx, ry, rot = 0) {
  ctx.beginPath()
  ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot, 0, Math.PI * 2)
}

function fillStroke(ctx, fill, stroke = C.line, lw = 2.5) {
  ctx.fillStyle = fill
  ctx.fill()
  if (stroke) { ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke() }
}

export function drawDragon(ctx, r, palette = BASE) {
  C = palette
  try { drawBody(ctx, r) } finally { C = BASE }
}

function drawBody(ctx, r) {
  const f = bodyFrame(r)
  const { sx, sy, lean } = f
  const t = r.t
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  // ── Tail ── thick tapered curve sweeping left, spade tip, slow idle sway.
  const sway = Math.sin(t * 1.3) * 8 + r.exhale * 6
  ctx.beginPath()
  ctx.moveTo(-40 * sx, -26)
  ctx.bezierCurveTo(-110, -10, -150, -20 + sway * 0.4, -150, -58 + sway)
  ctx.lineWidth = 30
  ctx.strokeStyle = C.line
  ctx.stroke()
  ctx.lineWidth = 24
  ctx.strokeStyle = C.body
  ctx.stroke()
  // spade
  const tx = -150, ty = -58 + sway
  ctx.beginPath()
  ctx.moveTo(tx - 2, ty + 8)
  ctx.quadraticCurveTo(tx - 22, ty - 6, tx - 4, ty - 34)
  ctx.quadraticCurveTo(tx + 14, ty - 8, tx + 6, ty + 6)
  ctx.closePath()
  fillStroke(ctx, C.spike, C.line, 3)

  // ── Back wing ── lifts with the inhale.
  ctx.save()
  ctx.translate(-30 * sx + lean, -118 * sy)
  ctx.rotate(-0.25 - 0.35 * r.puff + 0.08 * Math.sin(t * 2))
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.quadraticCurveTo(-30, -70, -62, -64)
  ctx.quadraticCurveTo(-58, -44, -70, -34)
  ctx.quadraticCurveTo(-50, -26, -56, -10)
  ctx.quadraticCurveTo(-34, -10, -30, 6)
  ctx.closePath()
  fillStroke(ctx, C.wing, C.line, 3)
  ctx.beginPath()
  ctx.moveTo(-4, -4); ctx.lineTo(-56, -58)
  ctx.moveTo(-6, 0);  ctx.lineTo(-60, -30)
  ctx.lineWidth = 2; ctx.strokeStyle = C.wingDark; ctx.stroke()
  ctx.restore()

  // ── Back crest ── big soft amber spikes from the back of the head down the
  // spine (the most recognisable part of the silhouette). Rounded tips.
  const crest = [
    // angle on the body ellipse, length
    [1.02, 26], [1.12, 32], [1.22, 36], [1.33, 34], [1.44, 30],
  ]
  for (const [k, len] of crest) {
    const ang = Math.PI * k
    const nx = Math.cos(ang), ny = Math.sin(ang)
    const bx = nx * 64 * sx + lean * 0.5
    const by = -74 * sy + ny * 68 * sy
    const tx = bx + nx * len - ny * 6, ty = by + ny * len + nx * 6
    ctx.beginPath()
    ctx.moveTo(bx - ny * 11, by + nx * 11)
    ctx.quadraticCurveTo(bx + nx * len * 0.6 - ny * 8, by + ny * len * 0.6 + nx * 8, tx, ty)
    ctx.quadraticCurveTo(bx + nx * len * 0.4 + ny * 6, by + ny * len * 0.4 - nx * 6, bx + ny * 11, by - nx * 11)
    ctx.closePath()
    fillStroke(ctx, C.spike, C.crestLn || C.line, 2)
  }

  // ── Feet (back) ──
  ellipse(ctx, -34, -8, 26, 13)
  fillStroke(ctx, C.bodyDark)

  // ── Body ── a soft pear that stays planted on the ground as it swells.
  ellipse(ctx, lean * 0.6, -74 * sy, 72 * sx, 74 * sy)
  fillStroke(ctx, C.body)

  // ── Belly ── cream with soft plate lines.
  ellipse(ctx, 22 * sx + lean, -66 * sy, 44 * sx, 54 * sy, 0.08)
  fillStroke(ctx, C.belly, C.bellyLn, 2.5)
  ctx.strokeStyle = C.bellyLn
  ctx.lineWidth = 2
  for (let i = 0; i < 3; i++) {
    const yy = (-96 + i * 22) * sy
    ctx.beginPath()
    ctx.moveTo(-6 * sx + lean, yy)
    ctx.quadraticCurveTo(22 * sx + lean, yy + 8, 52 * sx + lean, yy - 2)
    ctx.stroke()
  }

  // ── Chest embers ── warm glow that fills as the dragon breathes in.
  const g = clamp01(r.glow)
  if (g > 0.01) {
    const ex = 24 * sx + lean, ey = -82 * sy
    const flick = 0.9 + 0.1 * Math.sin(t * 9) * Math.sin(t * 5.3)
    const rad = 52 * sx * (0.6 + 0.4 * g)
    const grad = ctx.createRadialGradient(ex, ey, 0, ex, ey, rad)
    grad.addColorStop(0,   `rgba(255,226,170,${0.95 * g * flick})`)
    grad.addColorStop(0.45, `rgba(${C.ember},${0.7 * g * flick})`)
    grad.addColorStop(1,   `rgba(${C.ember},0)`)
    ctx.fillStyle = grad
    ellipse(ctx, ex, ey, rad, rad * 1.05)
    ctx.fill()
    // a few ember specks
    ctx.fillStyle = `rgba(255,214,150,${0.9 * g})`
    for (let i = 0; i < 5; i++) {
      const a = t * (0.8 + i * 0.13) + i * 1.7
      ellipse(ctx, ex + Math.cos(a) * 22 * sx, ey + Math.sin(a * 1.3) * 26 * sy, 2.6, 2.6)
      ctx.fill()
    }
  }

  // ── Front foot + little arm ──
  ellipse(ctx, 40 + lean * 0.5, -8, 28, 14)
  fillStroke(ctx, C.body)
  ctx.fillStyle = C.belly
  for (let i = 0; i < 3; i++) { ellipse(ctx, 54 + lean * 0.5 + i * 7 - 7, -4, 3.2, 3); ctx.fill() }
  ellipse(ctx, 52 * sx + lean, -70 * sy - 10 * r.puff, 12, 20, -0.5 - 0.5 * r.puff)
  fillStroke(ctx, C.body)

  // ── Head ── rotates about the neck.
  const pivot = headPivot(r, f)
  const a = headAngle(r)
  ctx.save()
  ctx.translate(pivot.x, pivot.y)
  ctx.rotate(a)

  // neck bridge (drawn in head space so it follows the tilt)
  ellipse(ctx, -12, 14, 30, 32)
  fillStroke(ctx, C.body, null)

  // horns (behind head)
  for (const [hx, rot] of [[-30, -0.55], [-8, -0.2]]) {
    ctx.save()
    ctx.translate(hx, -62)
    ctx.rotate(rot)
    ctx.beginPath()
    ctx.moveTo(-8, 6)
    ctx.quadraticCurveTo(-4, -26, 2, -30)
    ctx.quadraticCurveTo(8, -22, 9, 6)
    ctx.closePath()
    fillStroke(ctx, C.spike, C.crestLn || C.line, 2)
    ctx.restore()
  }

  // skull + snout as one silhouette
  const jaw = clamp01(r.exhale) * 16
  ctx.beginPath()
  ctx.arc(-6, -24, 48, Math.PI * 0.62, Math.PI * 2.02)
  ctx.bezierCurveTo(56, -44, 98, -40, 102, -14)     // top of snout
  ctx.bezierCurveTo(104, -4, 100, 2 - jaw * 0.2, 92, 4 - jaw * 0.2)
  ctx.bezierCurveTo(70, 8, 40, 20, -10, 22)          // lower snout back to chin
  ctx.closePath()
  fillStroke(ctx, C.body)

  // freckles on the crown and snout
  ctx.fillStyle = C.freckle
  for (const [fx, fy, fr] of [[-30, -52, 3], [-20, -60, 2.4], [-36, -38, 2.2], [-10, -64, 2], [62, -30, 2.4], [70, -36, 2], [56, -38, 1.8]]) {
    ellipse(ctx, fx, fy, fr, fr); ctx.fill()
  }

  // open mouth / lower jaw
  if (jaw > 0.5) {
    ctx.beginPath()
    ctx.moveTo(48, 10)
    ctx.quadraticCurveTo(80, 6, 98, 2)
    ctx.quadraticCurveTo(96, 6 + jaw, 82, 10 + jaw)
    ctx.quadraticCurveTo(60, 16 + jaw * 0.6, 48, 10)
    ctx.closePath()
    fillStroke(ctx, C.mouth, C.line, 2.5)
    // lower jaw
    ctx.beginPath()
    ctx.moveTo(40, 14)
    ctx.quadraticCurveTo(70, 16 + jaw, 96, 6 + jaw)
    ctx.quadraticCurveTo(92, 16 + jaw, 74, 20 + jaw)
    ctx.quadraticCurveTo(50, 26 + jaw * 0.5, 30, 20)
    ctx.closePath()
    fillStroke(ctx, C.body)
  } else {
    // closed smile
    ctx.beginPath()
    ctx.moveTo(58, 8)
    ctx.quadraticCurveTo(76, 12, 92, 2)
    ctx.lineWidth = 2.5; ctx.strokeStyle = C.line; ctx.stroke()
  }

  // nostrils — flare on the inhale
  const nf = 1 + 0.6 * r.puff
  ctx.fillStyle = C.line
  ellipse(ctx, 90, -24, 3 * nf, 2.2 * nf, -0.4); ctx.fill()
  ellipse(ctx, 80, -28, 2.6 * nf, 2 * nf, -0.4); ctx.fill()

  // cheek — puffs on the inhale
  ctx.fillStyle = 'rgba(244,150,160,0.7)'
  ellipse(ctx, 26, -6, 11 + 5 * r.puff, 8 + 4 * r.puff); ctx.fill()

  // eye — big and round; blinks; happy squint; sleeping lids
  const ex = 10, ey = -40
  const squint = Math.max(clamp01(r.blink), clamp01(r.happy || 0) * 0.95)
  if ((r.sleep || 0) > 0.5) {
    // sleeping: lid line curved down, two little lashes
    ctx.beginPath()
    ctx.moveTo(ex - 12, ey - 2)
    ctx.quadraticCurveTo(ex, ey + 9, ex + 12, ey - 2)
    ctx.moveTo(ex - 6, ey + 4); ctx.lineTo(ex - 8, ey + 9)
    ctx.moveTo(ex + 4, ey + 5); ctx.lineTo(ex + 5, ey + 10)
    ctx.lineWidth = 3; ctx.strokeStyle = C.line; ctx.stroke()
  } else if (squint < 0.85) {
    const open = 1 - squint
    ellipse(ctx, ex, ey, 15, 17 * open)
    fillStroke(ctx, C.eye, C.line, 2.5)
    ctx.fillStyle = C.pupil
    ellipse(ctx, ex + 4, ey + 1, 9, 11 * open); ctx.fill()
    ctx.fillStyle = '#FFFFFF'
    ellipse(ctx, ex + 7, ey - 4 * open, 3.4, 3.4 * open); ctx.fill()
  } else {
    // ^ shaped closed eye
    ctx.beginPath()
    ctx.moveTo(ex - 12, ey + 4)
    ctx.quadraticCurveTo(ex, ey - 10, ex + 12, ey + 4)
    ctx.lineWidth = 3.5; ctx.strokeStyle = C.line; ctx.stroke()
  }
  // brow — lifts on the inhale (a bit of drama)
  ctx.beginPath()
  ctx.moveTo(ex - 12, ey - 24 - 5 * r.puff)
  ctx.quadraticCurveTo(ex + 2, ey - 30 - 6 * r.puff, ex + 14, ey - 22 - 3 * r.puff)
  ctx.lineWidth = 3; ctx.strokeStyle = C.line; ctx.stroke()

  ctx.restore()
}
