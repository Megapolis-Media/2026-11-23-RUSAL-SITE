import test from 'node:test'
import assert from 'node:assert/strict'
import { initHeroIntro } from '../public/hero-intro.js'

function fixture(t) {
  const previous = globalThis.IntersectionObserver
  let visibility
  let disconnected = false
  globalThis.IntersectionObserver = class {
    constructor(callback) { visibility = callback }
    observe() {}
    disconnect() { disconnected = true }
  }
  t.after(() => { globalThis.IntersectionObserver = previous })
  const motion = Object.assign(new EventTarget(), {
    paused: true, currentTime: 0, error: null, starts: 0, reloads: 0,
    play() {
      this.starts++
      if (this.refused) return Promise.reject(Error('Autoplay refused'))
      this.paused = false
      this.dispatchEvent(new Event('playing'))
      return Promise.resolve()
    },
    pause() { this.paused = true },
    load() { this.reloads++; this.error = null },
  })
  const playButton = Object.assign(new EventTarget(), { hidden: true, textContent: '' })
  const still = { setAttribute() {}, removeAttribute() {} }
  let transitions = 0
  const controller = initHeroIntro({ motion, still, playButton, scenery: {}, onFinish: () => { transitions++ } })
  return {
    motion, playButton, controller,
    visible: isIntersecting => visibility([{ isIntersecting }]),
    get transitions() { return transitions },
    get disconnected() { return disconnected },
  }
}

test('Facecast is reached once only after the actual end of the cartoon', t => {
  const f = fixture(t)
  f.visible(true)
  assert.equal(f.motion.muted, true)
  assert.equal(f.motion.playsInline, true)
  assert.equal(f.motion.paused, false)
  assert.equal(f.transitions, 0)
  f.motion.dispatchEvent(new Event('waiting'))
  assert.equal(f.transitions, 0)
  f.motion.dispatchEvent(new Event('ended'))
  f.motion.dispatchEvent(new Event('ended'))
  assert.equal(f.transitions, 1)
  assert.equal(f.disconnected, true)
})

test('blocked autoplay offers a manual start instead of skipping the cartoon', async t => {
  const f = fixture(t)
  f.motion.refused = true
  f.visible(true)
  await Promise.resolve()
  assert.equal(f.transitions, 0)
  assert.equal(f.playButton.hidden, false)
  f.motion.refused = false
  f.playButton.dispatchEvent(new Event('click'))
  assert.equal(f.motion.paused, false)
  assert.equal(f.playButton.hidden, true)
  assert.equal(f.transitions, 0)
})

test('a media error allows retry and does not reveal Facecast', t => {
  const f = fixture(t)
  f.visible(true)
  f.motion.error = { code: 2 }
  f.motion.dispatchEvent(new Event('error'))
  assert.equal(f.transitions, 0)
  assert.equal(f.motion.paused, true)
  assert.equal(f.playButton.hidden, false)
  f.playButton.dispatchEvent(new Event('click'))
  assert.equal(f.motion.reloads, 1)
  assert.equal(f.motion.paused, false)
  assert.equal(f.transitions, 0)
})

test('scrolling away pauses the cartoon and scrolling back resumes the same position', t => {
  const f = fixture(t)
  f.visible(true)
  f.motion.currentTime = 4.5
  f.visible(false)
  assert.equal(f.motion.paused, true)
  assert.equal(f.transitions, 0)
  f.visible(true)
  assert.equal(f.motion.paused, false)
  assert.equal(f.motion.currentTime, 4.5)
  assert.equal(f.transitions, 0)
})

test('an explicit switch to the broadcast stops retries and late playback events', async t => {
  const f = fixture(t)
  f.motion.refused = true
  f.visible(true)
  f.controller.stop()
  await Promise.resolve()
  f.motion.dispatchEvent(new Event('playing'))
  f.motion.dispatchEvent(new Event('error'))
  f.motion.dispatchEvent(new Event('ended'))
  f.playButton.dispatchEvent(new Event('click'))
  assert.equal(f.transitions, 0)
  assert.equal(f.playButton.hidden, true)
  assert.equal(f.motion.paused, true)
  assert.equal(f.motion.starts, 1)
  assert.equal(f.disconnected, true)
})
