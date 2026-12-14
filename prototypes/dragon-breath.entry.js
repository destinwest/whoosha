// Standalone preview of Dragon Breath — no login, no router, no React.
// Bundled into prototypes/dragon-breath.html by:
//   npx esbuild prototypes/dragon-breath.entry.js --bundle --format=iife --minify --outfile=/tmp/db.js
//   node prototypes/dragon-breath.inline.mjs /tmp/db.js
// The game itself lives in src/components/games/dragon/ — this only mirrors
// DragonGame.jsx's chrome (start card, cue text, flame button) in plain DOM.
import { createDragonScene, LANTERN_COUNT } from '../src/components/games/dragon/dragonScene'
import { createBreathInput } from '../src/components/games/dragon/breathInput'
import { createFireSound } from '../src/components/games/dragon/fireSound'
import { getSharedAudioContext, unlockSharedAudioContext } from '../src/sound/sharedContext'

const $ = (id) => document.getElementById(id)
const CUES = { inhale: 'Breathe in big…', exhale: 'Now breathe out like a dragon!', finale: 'All the lanterns are glowing' }
let mode = null, sound = null, lit = 0

const input = createBreathInput(getSharedAudioContext)
const scene = createDragonScene({
  canvas: $('game'),
  bgCanvas: $('bg'),
  getStrength: (dt) => input.sample(dt),
  sound: { inhale: (v) => sound?.inhale(v), fire: (v) => sound?.fire(v), chime: (i) => sound?.chime(i) },
  onPhase: (p) => {
    $('cue').textContent = p === 'hint'
      ? (mode === 'mic' ? 'Blow toward the phone, or hold the flame button' : 'Hold the flame button while you breathe out')
      : (CUES[p] ?? '')
  },
  onLanternLit: (i) => { lit = i + 1; $('count').textContent = `${lit} of ${LANTERN_COUNT} lanterns` },
  onFinished: () => { $('done').style.display = 'flex'; sound?.fadeOut(2); input.stopMic() },
})

async function begin(wantMic) {
  const ctx = unlockSharedAudioContext()
  sound = sound || createFireSound(ctx)
  mode = 'hold'
  if (wantMic) {
    if (await input.startMic()) mode = 'mic'
    else $('note').textContent = "Couldn't use the microphone here, so use the flame button."
  }
  document.body.dataset.mode = mode
  $('start').style.display = 'none'
  $('hud').style.display = 'flex'
  scene.start()
}
$('use-mic').onclick = () => begin(true)
$('use-hold').onclick = () => begin(false)
const btn = $('flame')
btn.addEventListener('pointerdown', (e) => { btn.setPointerCapture?.(e.pointerId); btn.classList.add('on'); input.setHold(true) })
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(ev, () => { btn.classList.remove('on'); input.setHold(false) })
btn.addEventListener('contextmenu', (e) => e.preventDefault())
$('again').onclick = () => location.reload()
