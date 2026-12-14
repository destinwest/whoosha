// ── fireSound ─────────────────────────────────────────────────────────────────
// Synthesized, breath-coupled audio for Dragon Breath (samples are for
// atmospheric beds only — see the POLISH log 2026-06-02):
//
//   inhale(level)  soft airy rise while the dragon breathes in (bright pink noise)
//   fire(level)    warm rumbling whoosh that follows breath strength (brown noise)
//   chime(i)       a gentle two-partial bell each time the ice melts a step, rising
//                  through a pentatonic scale breath by breath
//
// One graph on the shared AudioContext; per-frame cost is two setTargetAtTime
// calls. Levels are kept low: the mic listens with echoCancellation on, but the
// whoosh should still never be loud enough to feed back into the fire.

import { createNoiseBuffers } from '../../../sound/noiseBuffer'

const CHIME_HZ = [523.25, 587.33, 659.25, 783.99, 880.0]   // C5 D5 E5 G5 A5

export function createFireSound(ctx) {
  const { pink, brown } = createNoiseBuffers(ctx)
  const master = ctx.createGain()
  master.gain.value = 1
  master.connect(ctx.destination)

  function loop(buffer) {
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.loop = true
    src.start()
    return src
  }

  // inhale: pink → highpass → gain
  const inSrc = loop(pink)
  const inHp = ctx.createBiquadFilter()
  inHp.type = 'bandpass'; inHp.frequency.value = 1800; inHp.Q.value = 0.6
  const inGain = ctx.createGain(); inGain.gain.value = 0
  inSrc.connect(inHp).connect(inGain).connect(master)

  // fire: brown → lowpass (opens with strength) → gain
  const fSrc = loop(brown)
  const fLp = ctx.createBiquadFilter()
  fLp.type = 'lowpass'; fLp.frequency.value = 300; fLp.Q.value = 0.7
  const fGain = ctx.createGain(); fGain.gain.value = 0
  fSrc.connect(fLp).connect(fGain).connect(master)

  let lastIn = -1, lastFire = -1

  return {
    inhale(level) {
      if (Math.abs(level - lastIn) < 0.01) return
      lastIn = level
      inGain.gain.setTargetAtTime(0.10 * level, ctx.currentTime, 0.08)
      inHp.frequency.setTargetAtTime(1400 + 900 * level, ctx.currentTime, 0.1)
    },
    fire(level) {
      if (Math.abs(level - lastFire) < 0.01) return
      lastFire = level
      fGain.gain.setTargetAtTime(0.35 * level, ctx.currentTime, 0.05)
      fLp.frequency.setTargetAtTime(260 + 1100 * level, ctx.currentTime, 0.06)
    },
    chime(i) {
      const f = CHIME_HZ[i % CHIME_HZ.length]
      const now = ctx.currentTime
      for (const [mult, amp, dur] of [[1, 0.12, 2.6], [2.01, 0.04, 1.4]]) {
        const o = ctx.createOscillator()
        const g = ctx.createGain()
        o.type = 'sine'
        o.frequency.value = f * mult
        g.gain.setValueAtTime(0, now)
        g.gain.linearRampToValueAtTime(amp, now + 0.02)
        g.gain.exponentialRampToValueAtTime(0.0001, now + dur)
        o.connect(g).connect(master)
        o.start(now)
        o.stop(now + dur + 0.05)
      }
    },
    setMuted(m) { master.gain.setTargetAtTime(m ? 0 : 1, ctx.currentTime, 0.05) },
    fadeOut(sec = 1) { master.gain.setTargetAtTime(0, ctx.currentTime, sec / 3) },
    destroy() {
      try { inSrc.stop(); fSrc.stop() } catch (e) { /* already stopped */ }
      master.disconnect()
    },
  }
}
