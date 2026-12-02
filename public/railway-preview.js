import { createTrain } from './railway-model.js'

const layer = document.querySelector('.railway-layer')
const rail = document.querySelector('.railway-track')
const model = layer.querySelector('canvas')
const train = createTrain(model)
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const mobileLayout = matchMedia('(max-width: 660px)')
const localPreview = location.port === '3039' && ['localhost', '127.0.0.1'].includes(location.hostname)
const headerLogo = document.querySelector('#top .brand')
const player = document.querySelector('.broadcast-controls')
const hero = document.querySelector('#scenery')
const footer = document.querySelector('.footer-inner')
const logo = document.querySelector('.footer-rusal')
const sections = [...document.querySelectorAll('.carriage')]
const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value))
let route
let animationFrame = 0
let trainPosition
let previousFrameTime = 0
let paintedGeometry = ''
let lastDraw

function layout() {
  const width = layer.clientWidth
  const mobile = mobileLayout.matches
  // At 110% the local mobile preview paints an extra strip to the right of the page.
  const previewOffset = localPreview && mobile && Math.abs(devicePixelRatio - 1.1) < .001 ? width * .05 : 0
  if (localPreview) {
    document.body.style.setProperty('--preview-center-offset', `${previewOffset}px`)
    document.body.toggleAttribute('data-preview-center-offset', previewOffset > 0)
  }
  const height = innerHeight
  const scale = mobile ? clamp(width / 950, .32, .60) : clamp(width / 1250, .68, 1.06)
  const bounds = hero.getBoundingClientRect()
  const gutter = bounds.left - previewOffset
  const turnGap = Math.min(gutter * .53, gutter - 19 * scale)
  const pageBounds = element => {
    const rect = element.getBoundingClientRect()
    return { left: rect.left - previewOffset, right: rect.right - previewOffset, top: rect.top + scrollY, center: rect.top + scrollY + rect.height / 2 }
  }
  const video = pageBounds(hero)
  const left = Math.min(gutter * .52, 102)
  const logoBounds = logo.getBoundingClientRect()
  const logoTop = logoBounds.top + scrollY
  const page = document.scrollingElement
  const pageBottom = page.scrollHeight
  const playerEdge = player.getBoundingClientRect().left - previewOffset
  const finishX = clamp(playerEdge * .47, 16 * scale, 28 * scale)
  const footerEdge = mobile ? footer.getBoundingClientRect().left - previewOffset : logoBounds.left
  const videoStopY = mobile ? video.center : clamp(video.center, video.top + 45 * scale, height * .55)
  const positions = [
    { x: left, y: videoStopY },
    ...sections.filter(section => !section.hidden).map((section, index) => {
      const box = pageBounds(section)
      return { x: index % 2 ? box.left - turnGap : box.right + turnGap, y: box.center }
    }),
  ]
  const footerBend = {
    x: Math.max(finishX, footerEdge - 42 * scale - 12),
    y: Math.max(positions.at(-1).y + 1, logoTop - 42 * scale),
  }
  const points = []
  const stops = []
  const add = (x, y) => {
    const previous = points.at(-1)
    const distance = previous ? previous.distance + Math.hypot(x - previous.x, y - previous.y) : 0
    points.push({ x, y, distance })
  }
  function connect(a, b, startRadius, endRadius) {
    const height = b.y - a.y
    const width = Math.abs(b.x - a.x)
    const direction = Math.sign(b.x - a.x)
    const radiusSum = startRadius + endRadius
    let low = 0
    let high = Math.PI / 2
    for (let i = 0; i < 24; i++) {
      const angle = (low + high) / 2
      const straight = (height - radiusSum * Math.sin(angle)) / Math.cos(angle)
      const reach = radiusSum * (1 - Math.cos(angle)) + straight * Math.sin(angle)
      if (reach < width) low = angle
      else high = angle
    }
    const turn = (low + high) / 2
    const steps = Math.max(4, Math.ceil(Math.max(startRadius, endRadius) * turn / 2))
    for (let step = 1; step <= steps; step++) {
      const angle = turn * step / steps
      add(a.x + direction * startRadius * (1 - Math.cos(angle)), a.y + startRadius * Math.sin(angle))
    }
    const start = {
      x: a.x + direction * startRadius * (1 - Math.cos(turn)),
      y: a.y + startRadius * Math.sin(turn),
    }
    const end = {
      x: b.x - direction * endRadius * (1 - Math.cos(turn)),
      y: b.y - endRadius * Math.sin(turn),
    }
    const intervals = Math.max(1, Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / 4))
    for (let step = 1; step <= intervals; step++) {
      const t = step / intervals
      add(start.x + (end.x - start.x) * t, start.y + (end.y - start.y) * t)
    }
    for (let step = steps - 1; step >= 0; step--) {
      const angle = turn * step / steps
      add(b.x - direction * endRadius * (1 - Math.cos(angle)), b.y - endRadius * Math.sin(angle))
    }
  }
  const entrance = {
    x: clamp(headerLogo.getBoundingClientRect().left - previewOffset - 26 * scale, 16 * scale, left - 4 * scale),
    y: -2 * scale,
  }
  const anchors = [entrance, ...positions, footerBend]
  const radii = anchors.map((point, index) => {
    const above = index ? point.y - anchors[index - 1].y : Infinity
    const below = index < anchors.length - 1 ? anchors[index + 1].y - point.y : Infinity
    return .43 * Math.min(above, below)
  })
  // Use the chat turn's radius at every frame, reducing it together when space is tight.
  const frameRadius = Math.min(...radii.slice(2, -1))
  const radiusAt = index => index >= 2 && index < anchors.length - 1 ? frameRadius : radii[index]
  add(entrance.x, entrance.y)
  for (let index = 1; index < anchors.length; index++) {
    connect(anchors[index - 1], anchors[index], radiusAt(index - 1), radiusAt(index))
    if (index < anchors.length - 1) {
      const centerOffset = index === 1 ? 0 : 106 * scale
      stops.push(points.at(-1).distance + centerOffset)
    }
  }
  // Finish with one continuous curve that reaches the lower-left edge.
  const descent = pageBottom - footerBend.y
  const steps = Math.max(1, Math.ceil(Math.hypot(finishX - footerBend.x, descent) / 3))
  for (let step = 1; step <= steps; step++) {
    const t = step / steps
    const turn = (1 - Math.cos(Math.PI * t)) / 2
    add(footerBend.x + (finishX - footerBend.x) * turn, footerBend.y + descent * t)
  }
  // Reserve room for the locomotive's nose on the rails at the page edge.
  stops.push(points.at(-1).distance - 45 * scale)
  const maxScroll = pageBottom - page.clientHeight
  const viewportCenter = innerHeight / 2
  const scrollStops = [0, ...positions.slice(1).map(position => clamp(position.y - viewportCenter, 0, maxScroll)), maxScroll]
  route = { width, scale, mobile, pageBottom, points, stops, scrollStops }
  const geometry = [width, pageBottom, scale, ...anchors.flatMap(p => [p.x, p.y])]
    .map(value => value.toFixed(3)).join(',')
  if (geometry !== paintedGeometry) {
    paintRail(width, pageBottom, scale)
    paintedGeometry = geometry
    lastDraw = undefined
  }
  schedule()
}

function sample(distance) {
  const { points } = route
  let low = 0
  let high = points.length - 1
  while (high - low > 1) {
    const middle = (high + low) >> 1
    if (points[middle].distance <= distance) low = middle
    else high = middle
  }
  const a = points[low]
  const b = points[high]
  const span = b.distance - a.distance
  const t = span ? (distance - a.distance) / span : 0
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(b.x - a.x, b.y - a.y) }
}

function paintRail(width, height, scale) {
  // Keep the rail artwork in document coordinates, independent of scrolling.
  const length = route.points.at(-1).distance
  const gauge = 9.8 * scale
  const paths = []
  rail.setAttribute('viewBox', `0 0 ${width} ${height}`)
  rail.setAttribute('preserveAspectRatio', 'none')

  function addPath(segments, color, thickness) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', segments.join(' '))
    path.setAttribute('fill', 'none')
    path.setAttribute('stroke', color)
    path.setAttribute('stroke-width', thickness * scale)
    path.setAttribute('stroke-linejoin', 'round')
    paths.push(path)
  }
  function coordinate(x, y) {
    return `${x.toFixed(2)} ${y.toFixed(2)}`
  }
  for (const [offset, thickness, color] of [[3, 6, '#292630'], [.4, 4.8, '#75604e'], [-1.6, .8, '#9a826a']]) {
    const sleepers = []
    for (let distance = 0; distance < length; distance += 12 * scale) {
      const { x, y, angle } = sample(distance)
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      const dx = gauge * 1.68 * cos
      const dy = gauge * 1.68 * sin
      const cx = x + offset * scale * sin
      const cy = y + offset * scale * cos
      sleepers.push(`M${coordinate(cx - dx, cy + dy)} L${coordinate(cx + dx, cy - dy)}`)
    }
    addPath(sleepers, color, thickness)
  }
  const count = Math.ceil(length / (4 * scale))
  for (const side of [-1, 1]) {
    for (const [offset, thickness, color] of [[1.5, 4.9, '#3c424d'], [0, 3.8, '#818c9a'], [-.5, 1.6, '#bec6cf']]) {
      const line = []
      const normal = side * gauge + offset * scale
      for (let i = 0; i <= count; i++) {
        const { x, y, angle } = sample(length * i / count)
        line.push(`${i ? 'L' : 'M'}${coordinate(x + normal * Math.cos(angle), y - normal * Math.sin(angle))}`)
      }
      addPath(line, color, thickness)
    }
  }
  rail.replaceChildren(...paths)
}

function draw(time) {
  animationFrame = 0
  const { width, scale, mobile, pageBottom, stops, scrollStops } = route
  const top = scrollY
  const end = scrollStops.findIndex(position => position > top)
  let front = stops.at(-1)
  if (end > 0) {
    const start = scrollStops[end - 1]
    const finish = scrollStops[end]
    const hold = mobile ? Math.min(30, (finish - start) * .08) : Math.min(52, (finish - start) * .16)
    const arrivalHold = end === scrollStops.length - 1 ? 0 : hold
    const travel = finish - start - hold - arrivalHold
    const t = clamp((top - start - hold) / travel, 0, 1)
    const progress = reducedMotion.matches ? Math.round(t) : t * t * (3 - 2 * t)
    front = stops[end - 1] + (stops[end] - stops[end - 1]) * progress
  }
  if (!reducedMotion.matches) {
    const elapsed = previousFrameTime ? clamp(time - previousFrameTime, 0, 32) : 16
    trainPosition ??= front
    const delta = front - trainPosition
    const easing = mobile ? 155 : 75
    const speed = mobile ? .46 : 1.65
    const step = Math.min(Math.abs(delta) * (1 - Math.exp(-elapsed / easing)), elapsed * speed)
    trainPosition = Math.abs(delta) < .35 ? front : trainPosition + Math.sign(delta) * step
    if (trainPosition !== front) schedule()
    previousFrameTime = trainPosition !== front ? time : 0
    front = trainPosition
  } else {
    trainPosition = undefined
  }
  // Page scrolling and train motion share document coordinates.
  if (front === lastDraw) return
  lastDraw = front
  const tile = mobile ? 128 : 224
  const drawHeight = Math.min(tile * 3, pageBottom)
  const drawTop = clamp(Math.floor(sample(front).y / tile) * tile - tile * 1.5, 0, pageBottom - drawHeight)
  layer.style.height = `${drawHeight}px`
  layer.style.transform = `translateY(${drawTop}px)`
  const poses = [0, 69, 136, 223].map(offset => {
    const distance = front - offset * scale
    const pose = sample(distance)
    const before = sample(distance - 4 * scale)
    const after = sample(distance + 4 * scale)
    return { x: pose.x, y: pose.y - drawTop, angle: Math.atan2(after.x - before.x, after.y - before.y) }
  })
  train.draw(poses, width, drawHeight, scale)
}

function schedule() {
  if (!animationFrame) animationFrame = requestAnimationFrame(draw)
}

const observer = new ResizeObserver(layout)
for (const element of [document.body, headerLogo, hero, footer, player, ...sections]) observer.observe(element)
window.addEventListener('resize', layout)
window.addEventListener('scroll', schedule, { passive: true })
reducedMotion.addEventListener('change', schedule)
layout()
