export function initHeroIntro({ motion, still, playButton, scenery, onFinish }) {
  let finished = false
  let visible = false
  let blocked = false
  let attempt = 0
  motion.muted = true
  motion.playsInline = true

  function offerPlayback() {
    blocked = true
    playButton.textContent = motion.error ? 'Повторить мультфильм' : 'Воспроизвести мультфильм'
    playButton.hidden = false
  }

  async function play() {
    const pending = ++attempt
    try {
      await motion.play()
    } catch {
      if (!finished && visible && pending === attempt) offerPlayback()
    }
  }

  const observer = new IntersectionObserver(([entry]) => {
    if (finished) return
    visible = entry.isIntersecting
    if (!visible) {
      ++attempt
      motion.pause()
    } else if (!blocked) play()
  })

  function stop() {
    if (finished) return
    finished = true
    ++attempt
    observer.disconnect()
    motion.pause()
    playButton.hidden = true
  }

  motion.addEventListener('ended', () => {
    if (finished) return
    stop()
    onFinish()
  })
  motion.addEventListener('playing', () => {
    if (finished || !visible) {
      motion.pause()
      return
    }
    blocked = false
    playButton.hidden = true
    still.removeAttribute('data-visible')
  })
  motion.addEventListener('error', () => {
    if (finished) return
    ++attempt
    motion.pause()
    still.setAttribute('data-visible', '')
    offerPlayback()
  })
  playButton.addEventListener('click', () => {
    if (finished) return
    if (motion.error) motion.load()
    play()
  })
  observer.observe(scenery)
  if (motion.error) offerPlayback()
  return { stop }
}
