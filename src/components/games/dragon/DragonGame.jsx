// ── DragonGame ────────────────────────────────────────────────────────────────
// PROOF OF CONCEPT — "Dragon Breath": a big paced breath in, then a long,
// forceful breath out "like a dragon breathing fire" to light a string of
// lanterns, one per breath. Ends with five glowing lanterns.
//
// Phase manager + DOM chrome only. The engine (layout, baked bg, loop, rig,
// particles, lanterns) is dragonScene.js; the dragon itself is drawn from
// shapes in dragonRig.js; breath strength comes from breathInput.js (mic
// loudness, or a press-and-hold fallback); synthesized audio is fireSound.js.
//
// Replaces the earlier Rive spike (which only proved a .riv loads). The rig's
// inputs (puff / exhale / glow / blep / aim) are the contract a Rive state
// machine would take if the art moves to Rive later.
//
// Layers: bg canvas (baked) + game canvas + DOM chrome (exit, cue text, hold
// button, start card). No CSS filters, no blend-mode divs.

import { useEffect, useRef, useState } from 'react'
import { createDragonScene, LANTERN_COUNT } from './dragonScene'
import { createBreathInput } from './breathInput'
import { createFireSound } from './fireSound'
import CompletionScreen from '../square/CompletionScreen'
import { getSharedAudioContext, unlockSharedAudioContext } from '../../../sound/sharedContext'
import { useMutePref } from '../../../hooks/useMutePref'

const CUES = {
  inhale: 'Breathe in big…',
  exhale: 'Now breathe out like a dragon!',
  blep:   '',
  rest:   '',
  finale: 'All the lanterns are glowing',
}
const HINT_MIC  = 'Blow toward the phone, or hold the flame button'
const HINT_HOLD = 'Hold the flame button while you breathe out'

export default function DragonGame({ onExit }) {
  const [phase, setPhase]   = useState('start')   // 'start' | 'game' | 'completion'
  const [cue, setCue]       = useState('')
  const [mode, setMode]     = useState(null)      // 'mic' | 'hold'
  const [note, setNote]     = useState('')
  const [holding, setHolding] = useState(false)
  const [lit, setLit]       = useState(0)
  const [completionSeconds, setCompletionSeconds] = useState(0)
  const [muted] = useMutePref()

  const bgRef      = useRef(null)
  const canvasRef  = useRef(null)
  const sceneRef   = useRef(null)
  const inputRef   = useRef(null)
  const soundRef   = useRef(null)
  const startRef   = useRef(null)
  const modeRef    = useRef(null)
  const mutedRef   = useRef(muted)
  mutedRef.current = muted

  // Scene lives for the whole mount; it idles (gentle breathing) until start().
  useEffect(() => {
    const input = createBreathInput(getSharedAudioContext)
    inputRef.current = input
    // Sound is created lazily on the start tap (needs an unlocked context);
    // the scene talks to it through this stable proxy.
    const soundProxy = {
      inhale: (v) => soundRef.current?.inhale(v),
      fire:   (v) => soundRef.current?.fire(v),
      chime:  (i) => soundRef.current?.chime(i),
    }
    const scene = createDragonScene({
      canvas: canvasRef.current,
      bgCanvas: bgRef.current,
      getStrength: (dtMs) => input.sample(dtMs),
      sound: soundProxy,
      onPhase: (p) => {
        if (p === 'hint') setCue(modeRef.current === 'mic' ? HINT_MIC : HINT_HOLD)
        else setCue(CUES[p] ?? '')
      },
      onLanternLit: (i) => setLit(i + 1),
      onFinished: () => finish(),
    })
    sceneRef.current = scene
    return () => {
      scene.destroy()
      input.stopMic()
      soundRef.current?.destroy()
      soundRef.current = null
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { soundRef.current?.setMuted(muted) }, [muted])

  async function begin(wantMic) {
    // Must run synchronously inside the tap: unlock audio before any await.
    const ctx = unlockSharedAudioContext()
    if (!soundRef.current) {
      soundRef.current = createFireSound(ctx)
      soundRef.current.setMuted(mutedRef.current)
    }
    let m = 'hold'
    if (wantMic) {
      const ok = await inputRef.current.startMic()
      if (ok) m = 'mic'
      else setNote("We couldn't use the microphone, so let's use the flame button.")
    }
    modeRef.current = m
    setMode(m)
    setPhase('game')
    startRef.current = Date.now()
    sceneRef.current?.start()
  }

  function finish() {
    const dur = Math.round((Date.now() - (startRef.current ?? Date.now())) / 1000)
    setCompletionSeconds(dur)
    soundRef.current?.fadeOut(2)
    inputRef.current?.stopMic()
    setPhase('completion')
  }

  function handleExit() {
    if (phase === 'completion') { onExit?.(completionSeconds); return }
    if (phase === 'start') { onExit?.(0); return }
    finish()
  }

  function hold(on) {
    setHolding(on)
    inputRef.current?.setHold(on)
  }

  return (
    <div className="absolute inset-0 overflow-hidden select-none bg-bg-eucalyptus" style={{ touchAction: 'none' }}>
      <canvas ref={bgRef} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute', inset: 0, width: '100%', height: '100%',
          opacity: phase === 'completion' ? 0.35 : 1,
          transition: phase === 'completion' ? 'opacity 1800ms ease' : undefined,
        }}
      />

      {/* exit */}
      <button
        onClick={handleExit}
        className="absolute top-4 left-4 z-20 w-11 h-11 flex items-center justify-center rounded-2xl bg-white/20 text-white hover:bg-white/30 active:bg-white/40 transition-colors"
        aria-label="Exit game"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5">
          <path d="M19 12H5M12 5l-7 7 7 7" />
        </svg>
      </button>

      {/* cue text */}
      {phase === 'game' && (
        <div className="absolute top-16 inset-x-0 z-10 flex flex-col items-center px-6 pointer-events-none" aria-live="polite">
          <p
            className="font-body font-semibold text-2xl md:text-3xl text-white text-center"
            style={{ textShadow: '0 1px 8px rgba(62,94,82,0.45)', opacity: cue ? 1 : 0, transition: 'opacity 500ms ease' }}
          >
            {cue}
          </p>
          <p className="mt-2 font-body text-sm text-white/80" style={{ textShadow: '0 1px 6px rgba(62,94,82,0.4)' }}>
            {lit} of {LANTERN_COUNT} lanterns
          </p>
        </div>
      )}

      {/* hold-to-breathe-fire button: the main control in hold mode, a fallback in mic mode */}
      {phase === 'game' && (
        <button
          onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); hold(true) }}
          onPointerUp={() => hold(false)}
          onPointerCancel={() => hold(false)}
          onLostPointerCapture={() => hold(false)}
          onContextMenu={(e) => e.preventDefault()}
          aria-label="Hold to breathe fire"
          className="absolute z-20 bottom-8 right-6 rounded-full flex items-center justify-center shadow-lg transition-transform"
          style={{
            width:  mode === 'hold' ? 92 : 64,
            height: mode === 'hold' ? 92 : 64,
            background: holding ? '#E9B66A' : '#D4A056',
            transform: holding ? 'scale(0.94)' : 'scale(1)',
            opacity: mode === 'hold' ? 1 : 0.75,
            WebkitTouchCallout: 'none',
          }}
        >
          <svg viewBox="0 0 24 24" className={mode === 'hold' ? 'w-10 h-10' : 'w-7 h-7'} fill="#FFF6E4">
            <path d="M12 2c1 3.2 4.5 5.4 4.5 9.6A4.5 4.5 0 0 1 12 16a4.5 4.5 0 0 1-4.5-4.4c0-1.8.9-3 1.9-4 .2 1.5.9 2.4 1.8 2.8C11 8 10.6 5 12 2zm-6 12.5C6 18.6 8.7 22 12 22s6-3.4 6-7.5c0-.5 0-1-.1-1.4-.6 2.9-3 5-5.9 5s-5.3-2.1-5.9-5c-.1.4-.1.9-.1 1.4z" />
          </svg>
        </button>
      )}

      {/* start card */}
      {phase === 'start' && (
        <div className="absolute inset-0 z-30 flex items-end sm:items-center justify-center p-6">
          <div className="bg-bg-cream rounded-3xl shadow-xl px-8 py-8 max-w-sm w-full text-center">
            <h1 className="font-display text-3xl font-semibold text-text-forest">Dragon Breath</h1>
            <p className="mt-3 font-body text-text-sage text-lg">
              Breathe in big, then breathe out like a dragon to light the lanterns.
            </p>
            <button
              onClick={() => begin(true)}
              className="mt-6 w-full bg-primary text-white rounded-2xl py-3.5 font-body font-semibold text-lg hover:bg-primary/90 active:bg-primary/80 transition-colors"
            >
              Breathe into the microphone
            </button>
            <button
              onClick={() => begin(false)}
              className="mt-3 w-full bg-white/70 text-text-forest rounded-2xl py-3.5 font-body font-semibold text-lg hover:bg-white active:bg-white/80 transition-colors"
            >
              Use the flame button
            </button>
          </div>
        </div>
      )}

      {/* mic fallback note */}
      {phase === 'game' && note && (
        <p className="absolute bottom-8 left-6 right-32 z-10 font-body text-sm text-white/90" style={{ textShadow: '0 1px 6px rgba(62,94,82,0.5)' }}>
          {note}
        </p>
      )}

      {phase === 'completion' && (
        <CompletionScreen
          durationSeconds={completionSeconds}
          onDismiss={() => onExit?.(completionSeconds)}
          showTime={false}
          message={lit >= LANTERN_COUNT ? 'You lit every lantern!' : `You lit ${lit} lantern${lit === 1 ? '' : 's'}`}
        />
      )}
    </div>
  )
}
