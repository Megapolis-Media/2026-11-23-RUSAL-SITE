const canvas = document.querySelector('.site-snow')
const context = canvas.getContext('2d')
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const mobile = matchMedia('(max-width: 660px)')
let flakes = []
let width = 0
let height = 0
let previous = 0
let frame = 0

function makeFlake() {
  const large = !mobile.matches && Math.random() < .20
  const size = large ? 2.4 + Math.random() * 1.35 : .6 + Math.random() * 1.2
  return {
    x: Math.random() * width,
    y: Math.random() * height,
    size,
    opacity: .25 + Math.random() * .45,
    speed: 12 + size * 12,
    phase: Math.random() * Math.PI * 2,
  }
}

function resize() {
  width = canvas.clientWidth
  height = canvas.clientHeight
  const ratio = Math.min(devicePixelRatio || 1, 2)
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  const limit = mobile.matches ? 76 : 258
  const areaPerFlake = mobile.matches ? 4050 : 2650
  const count = Math.min(limit, Math.round(width * height / areaPerFlake))
  flakes = Array.from({ length: count }, makeFlake)
}

function draw(time) {
  const elapsed = previous ? Math.min(.05, (time - previous) / 1000) : 0
  previous = time
  context.clearRect(0, 0, width, height)
  context.fillStyle = '#edf6ff'
  for (const flake of flakes) {
    flake.y += flake.speed * elapsed
    flake.x += Math.sin(time / 1200 + flake.phase) * 8 * elapsed
    if (flake.y > height + 3) {
      flake.y = -3
      flake.x = Math.random() * width
    }
    if (flake.x < -3) flake.x = width + 3
    if (flake.x > width + 3) flake.x = -3
    context.globalAlpha = flake.opacity
    context.beginPath()
    context.arc(flake.x, flake.y, flake.size, 0, Math.PI * 2)
    context.fill()
  }
  frame = requestAnimationFrame(draw)
}

function updateMotion() {
  cancelAnimationFrame(frame)
  previous = 0
  if (reducedMotion.matches || document.hidden) {
    context.clearRect(0, 0, width, height)
    return
  }
  frame = requestAnimationFrame(draw)
}

if (context) {
  new ResizeObserver(resize).observe(canvas)
  reducedMotion.addEventListener('change', updateMotion)
  document.addEventListener('visibilitychange', updateMotion)
  resize()
  updateMotion()
}
