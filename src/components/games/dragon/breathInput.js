// ── breathInput ───────────────────────────────────────────────────────────────
// One breath-strength signal (0..1) for Dragon Breath, from either source:
//
//   • MIC  — blowing on the mic is loud broadband noise, so plain RMS loudness
//            works. A slow-tracking noise floor is subtracted so a quiet room
//            reads 0; attack is fast and release slower so the fire doesn't
//            stutter between puffs of air.
//   • HOLD — press-and-hold fallback (mic denied, noisy room, or the child just
//            prefers it). Strength ramps up while held and eases off on release,
//            with a tiny wobble so held fire still looks alive.
//
// Both can be live at once; the stronger wins. No allocation per sample: the
// analyser buffer is preallocated.
//
// Mic constraints: echoCancellation ON so the fire whoosh coming out of the
// speaker isn't picked back up and fed into the fire (a self-sustaining loop
// on phone speakers). noiseSuppression OFF: breath IS noise, and suppression
// would eat it. autoGainControl OFF so loudness stays meaningful.

const ATTACK_TAU_MS  = 60     // rise time constant
const RELEASE_TAU_MS = 220    // fall time constant
const FLOOR_TAU_MS   = 2500   // how fast the noise floor adapts while quiet
const FLOOR_MULT     = 2.2    // level must clear floor × this to count
const MIC_RANGE      = 0.12   // RMS above the gate that reads as full strength
const HOLD_TARGET    = 0.72   // steady strength while holding
const HOLD_RAMP_MS   = 450

export function createBreathInput(getAudioContext) {
  let stream = null
  let source = null
  let analyser = null
  let buf = null
  let floor = 0.01
  let micLevel = 0
  let holding = false
  let holdLevel = 0
  let holdT = 0

  async function startMic() {
    if (analyser) return true
    if (!navigator.mediaDevices?.getUserMedia) return false
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
      })
    } catch (e) {
      return false
    }
    const ctx = getAudioContext()
    source = ctx.createMediaStreamSource(stream)
    analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    buf = new Float32Array(analyser.fftSize)
    source.connect(analyser)   // analyser only, never to destination
    return true
  }

  function stopMic() {
    try { source?.disconnect() } catch (e) { /* already gone */ }
    stream?.getTracks().forEach((t) => t.stop())
    stream = source = analyser = buf = null
    micLevel = 0
  }

  function setHold(on) { holding = on }

  // Advance by dtMs and return the combined strength 0..1.
  function sample(dtMs) {
    if (analyser) {
      analyser.getFloatTimeDomainData(buf)
      let sum = 0
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
      const rms = Math.sqrt(sum / buf.length)
      // Floor follows the room only while we're not being blown on.
      if (rms < floor * FLOOR_MULT) floor += (rms - floor) * (1 - Math.exp(-dtMs / FLOOR_TAU_MS))
      floor = Math.max(0.002, floor)
      const target = Math.min(1, Math.max(0, (rms - floor * FLOOR_MULT) / MIC_RANGE))
      const tau = target > micLevel ? ATTACK_TAU_MS : RELEASE_TAU_MS
      micLevel += (target - micLevel) * (1 - Math.exp(-dtMs / tau))
    }

    holdT += dtMs
    const holdTarget = holding ? HOLD_TARGET + 0.08 * Math.sin(holdT / 140) : 0
    const k = holding ? dtMs / HOLD_RAMP_MS : dtMs / RELEASE_TAU_MS
    holdLevel += (holdTarget - holdLevel) * Math.min(1, k)

    return Math.max(micLevel, holdLevel)
  }

  return {
    startMic,
    stopMic,
    setHold,
    sample,
    get hasMic() { return !!analyser },
  }
}
