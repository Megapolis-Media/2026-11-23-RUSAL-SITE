import { ChatHistory } from './chat-history.js'
import { predictions } from './predictions.js'
import { initCarriageMotion } from './carriage-motion.js'

const get = id => document.getElementById(id)
const broadcastControls = document.querySelector('.broadcast-controls')
const maxLink = 'https://max.ru/u/f9LHodD0cOJ6PumvLtqvR1lmCM2Ba7pXV1cQtBHAm0lz2LD5R1pPDvz66fA'
const maxDeadline = Date.parse('2026-12-19T00:00:00+03:00')
const defaultRadio = 'https://m5m128.hostingradio.ru:8074/m5m128.mp3'
const radio = get('radio')
const radioToggle = get('radio-toggle')
const radioVolume = get('radio-volume')
const maxContact = get('max-contact')
const maxSend = get('max-send')
const scenery = get('scenery')
const heroDoor = scenery.querySelector('.hero-doors .carriage-leaf--left')
const heroMotion = get('hero-motion')
const video = get('video')
const videoMessage = get('video-message')
const watchBroadcast = get('watch-broadcast')
const watchStatus = get('watch-status')
const fortune = get('fortune')
const chatForm = get('chat-form')
const chatClosed = 'Отправка сообщений временно закрыта.'
const chatDialog = get('chat-details')
const chatDialogClose = get('chat-details-close')
const chatContinue = get('chat-continue')
const musicForm = get('music-form')
let current = {}
let radioSource = defaultRadio
let radioState = 'idle'
let playAttempt = 0
let radioTimer
let videoTimer
let loadedVideo = ''
let introFinished = false
const chatScroll = get('chat-scroll')
const chatLatest = get('chat-latest')
const chatHistory = new ChatHistory(before => {
  const query = new URLSearchParams({ limit: '30' })
  if (before) query.set('before', before)
  return api('chat?' + query)
})
let feedBusy = false
let olderPending = false
let refreshPending = false
let feedAnchor = null
let feedRendered = false
let feedFollowing = true

for (const button of document.querySelectorAll('.table-hotspot')) {
  const dialog = get(button.getAttribute('aria-controls'))
  const object = button.closest('.table-object')
  button.addEventListener('click', () => {
    dialog.showModal()
    object.setAttribute('data-selected', '')
  })
  dialog.addEventListener('close', () => {
    object.removeAttribute('data-selected')
    button.focus({ preventScroll: true })
  })
}

function showStatus(id, message, error = false) {
  const node = get(id)
  node.textContent = message
  node.dataset.error = String(error)
}

async function api(path, options) {
  const response = await fetch('/api/' + path, { cache: 'no-store', ...options })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Error(data.error || 'Сервис временно недоступен. Попробуйте ещё раз.')
  return data
}

function setRadio(state, message = '') {
  radioState = state
  const active = state === 'playing' || state === 'loading'
  const labels = {idle:'Слушать радио', loading:'Подключение…', playing:'Остановить радио', error:'Повторить радио'}
  radioToggle.dataset.state = state
  radioToggle.setAttribute('aria-pressed', String(active))
  radioToggle.setAttribute('aria-label', state === 'loading' ? 'Отменить подключение к радио' : labels[state])
  radioToggle.querySelector('span').textContent = labels[state]
  const note = get('radio-status')
  note.textContent = message
  note.hidden = !message
}

function radioNote() {
  return current.videoUrl ? 'Видеоплеер остановлен на время прослушивания радио.' : ''
}

function stopRadio(state = 'idle', message = '') {
  ++playAttempt
  clearTimeout(radioTimer)
  radio.pause()
  radio.removeAttribute('src')
  radio.load()
  setRadio(state, message)
  updateVideo()
}

function startRadioTimer() {
  clearTimeout(radioTimer)
  radioTimer = setTimeout(() => stopRadio('error', 'Радиопоток не ответил. Попробуйте ещё раз.'), 15000)
}

try {
  const savedVolume = localStorage.getItem('rusal-radio-volume')
  if (savedVolume !== null) radioVolume.value = savedVolume
} catch {}
function applyRadioVolume() {
  radio.volume = radioVolume.valueAsNumber / 100
  radio.muted = radioVolume.valueAsNumber === 0
}
applyRadioVolume()
radioVolume.addEventListener('input', () => {
  applyRadioVolume()
  try { localStorage.setItem('rusal-radio-volume', radioVolume.value) } catch {}
})

radioToggle.addEventListener('click', async () => {
  watchStatus.hidden = true
  if (radioState === 'playing' || radioState === 'loading') {
    stopRadio()
    return
  }
  const attempt = ++playAttempt
  setRadio('loading', radioNote())
  updateVideo()
  radio.src = radioSource
  startRadioTimer()
  try {
    await radio.play()
  } catch {
    if (attempt === playAttempt) stopRadio('error', 'Не удалось подключиться к радиопотоку. Попробуйте ещё раз.')
  }
})

radio.addEventListener('playing', () => {
  if (!radio.hasAttribute('src')) return
  clearTimeout(radioTimer)
  setRadio('playing', radioNote())
})
radio.addEventListener('waiting', () => {
  if (radioState !== 'playing') return
  setRadio('loading', radioNote())
  startRadioTimer()
})
for (const name of ['error', 'ended']) {
  radio.addEventListener(name, () => {
    if (radio.hasAttribute('src')) stopRadio('error', 'Радиопоток недоступен. Попробуйте ещё раз.')
  })
}

function initHeroMotion() {
  const motion = heroMotion
  const still = get('hero-still')
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  let autoAttempted = false
  motion.muted = true
  motion.playsInline = true

  const skipIntro = () => {
    if (introFinished) return
    motion.pause()
    still.setAttribute('data-visible', '')
    finishIntro()
  }
  motion.addEventListener('ended', finishIntro)
  motion.addEventListener('error', skipIntro)
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) skipIntro()
  })
  new IntersectionObserver(([entry]) => {
    if (introFinished) return
    if (entry.boundingClientRect.bottom <= 0 || reducedMotion.matches) {
      skipIntro()
    } else if (entry.isIntersecting && !autoAttempted) {
      autoAttempted = true
      motion.play().catch(skipIntro)
    }
  }).observe(scenery)
  if (motion.error) skipIntro()
}

function finishIntro() {
  introFinished = true
  updateVideo()
}

function animateHeroDoors(state, animationName, onFinish) {
  scenery.dataset.facecast = state
  const animation = heroDoor.getAnimations().find(item => item.animationName === animationName)
  const finish = () => {
    if (scenery.dataset.facecast === state) onFinish()
  }
  if (animation) animation.finished.then(finish, finish)
  else finish()
}

function updateVideo() {
  const url = current.videoUrl
  const activeRadio = radioState === 'playing' || radioState === 'loading'
  if (!url || activeRadio) {
    clearTimeout(videoTimer)
    video.querySelector('iframe')?.remove()
    video.hidden = true
    loadedVideo = ''
    if (!url) delete scenery.dataset.facecast
    videoMessage.textContent = ''
    return
  }
  if (!introFinished || scenery.dataset.facecast === 'closing') return
  if (!scenery.hasAttribute('data-facecast')) {
    heroMotion.pause()
    video.inert = true
    animateHeroDoors('closing', 'hero-doors-close', () => {
      animateHeroDoors('opening', 'hero-doors-open', () => {
        scenery.dataset.facecast = 'open'
        video.inert = false
      })
      updateVideo()
    })
    return
  }
  video.hidden = false
  if (loadedVideo === url) return
  clearTimeout(videoTimer)
  videoMessage.textContent = ''
  loadedVideo = url
  video.querySelector('iframe')?.remove()
  const frame = document.createElement('iframe')
  frame.title = 'Видеоплеер Facecast'
  frame.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media'
  frame.allowFullscreen = true
  frame.referrerPolicy = 'strict-origin-when-cross-origin'
  frame.addEventListener('load', () => {
    if (frame.parentElement !== video) return
    clearTimeout(videoTimer)
  }, { once: true })
  const loadFailed = () => {
    if (frame.parentElement !== video) return
    clearTimeout(videoTimer)
    frame.remove()
    videoMessage.textContent = 'Не удалось загрузить видео.'
  }
  frame.addEventListener('error', loadFailed, { once: true })
  frame.src = url
  video.append(frame)
  videoTimer = setTimeout(loadFailed, 12000)
}
watchBroadcast.addEventListener('click', () => {
  if (!current.videoUrl) {
    watchStatus.textContent = current.phase === 'replay' ? 'Видео пока недоступно.'
      : current.phase === 'live' ? 'Видеотрансляция пока недоступна.'
        : 'Видеотрансляция начнётся 23 декабря в 8:00 мск.'
    watchStatus.hidden = false
    return
  }
  watchStatus.hidden = true
  if (radioState === 'playing' || radioState === 'loading') stopRadio()
  if (!video.querySelector('iframe')) loadedVideo = ''
  finishIntro()
  scenery.scrollIntoView({ block: 'center' })
  if (scenery.dataset.facecast === 'open') video.querySelector('iframe')?.focus({ preventScroll: true })
})

function setForm(form, enabled) {
  for (const field of form.querySelectorAll('input, textarea, button')) {
    if (field === chatDialogClose) continue
    field.disabled = !enabled || (field.matches('button') && form.dataset.busy === 'true')
  }
}

setForm(chatForm, current.chatOpen)
chatContinue.addEventListener('click', () => {
  if (!chatForm.elements.message.reportValidity()) return
  if (!chatForm.elements.message.value.trim()) {
    showStatus('chat-status', 'Введите сообщение.', true)
    return
  }
  showStatus('chat-status', '')
  showStatus('chat-dialog-status', '')
  chatDialog.showModal()
})
chatDialogClose.addEventListener('click', () => chatDialog.close())

function updateGreetings(data) {
  const maxUrl = data.maxUrl ?? maxLink
  for (const link of [maxContact, maxSend]) {
    if (maxUrl) link.href = maxUrl
    else link.removeAttribute('href')
  }
  const accepting = Boolean(data.maxOpen && maxUrl)
  maxContact.hidden = !maxUrl
  maxSend.hidden = !accepting
  get('max-closed').hidden = accepting
}

function applyConfig(data) {
  if (current.phase !== data.phase || current.videoUrl !== data.videoUrl) watchStatus.hidden = true
  if (current.consentVersion && current.consentVersion !== data.consentVersion && chatForm.elements.consent.checked) {
    chatForm.elements.consent.checked = false
    if (chatDialog.open) showStatus('chat-dialog-status', 'Политика обновилась. Проверьте её и подтвердите согласие ещё раз.')
  }
  current = data
  updateGreetings(data)
  watchBroadcast.textContent = data.phase === 'replay' ? 'Смотреть видео' : 'Смотреть эфир'
  for (const section of document.querySelectorAll('[data-promo]')) section.hidden = data.phase === 'replay'
  const newRadio = data.radioUrl ?? defaultRadio
  if (newRadio !== radioSource && radioState !== 'idle') stopRadio()
  radioSource = newRadio
  radioToggle.hidden = !radioSource
  radioVolume.closest('label').hidden = !radioSource
  broadcastControls.toggleAttribute('data-radio-hidden', !radioSource)
  setForm(chatForm, data.chatOpen)
  const chatStatus = get('chat-status')
  if (!data.chatOpen && chatStatus.textContent !== chatClosed) showStatus('chat-status', chatClosed)
  else if (data.chatOpen && chatStatus.textContent === chatClosed) showStatus('chat-status', '')
  setForm(musicForm, data.musicOpen)
  if (!data.musicOpen && data.phase !== 'replay') showStatus('music-status', 'Приём заявок временно закрыт.')
  else if (get('music-status').textContent === 'Приём заявок временно закрыт.') showStatus('music-status', '')
  updateVideo()
}

async function refreshConfig() {
  try {
    applyConfig(await api('config'))
  } catch {
    if (!current.phase) {
      const now = Date.now()
      const phase = now >= Date.parse('2026-12-23T12:00:00+03:00') ? 'replay'
        : now >= Date.parse('2026-12-23T08:00:00+03:00') ? 'live' : 'before'
      applyConfig({ phase, maxOpen: now < maxDeadline })
    }
  }
}

function initPredictionTrain() {
  const train = get('prediction-train')
  const trigger = get('prediction-trigger')
  const wagon = new Image(600, 188)
  wagon.src = '/assets/prediction-wagon.png'
  wagon.alt = ''
  wagon.draggable = false
  const consist = document.createElement('div')
  consist.className = 'prediction-consist'
  for (let index = 0; index < 10; index++) consist.append(wagon.cloneNode())
  train.append(consist, consist.cloneNode(true))

  const openFortune = () => {
    const [title, text] = predictions[Math.floor(Math.random() * predictions.length)]
    get('fortune-title').textContent = title
    get('fortune-text').textContent = text
    fortune.showModal()
  }
  train.addEventListener('click', openFortune)
  trigger.addEventListener('click', openFortune)
}
fortune.addEventListener('click', event => {
  if (event.target !== fortune) return
  const box = fortune.getBoundingClientRect()
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) fortune.close()
})

function messageItem(message) {
  const item = document.createElement('li')
  item.dataset.messageId = message.id
  const author = document.createElement('strong')
  const text = document.createElement('p')
  author.textContent = [message.first, message.last].filter(Boolean).join(' ')
  text.textContent = message.message
  item.append(author)
  if (message.company) {
    const company = document.createElement('small')
    company.textContent = message.company
    item.append(company)
  }
  item.append(text)
  if (message.photo) {
    const image = document.createElement('img')
    image.src = '/api/photo/' + encodeURIComponent(message.id)
    image.alt = 'Фото к сообщению'
    image.loading = 'lazy'
    item.append(image)
  }
  return item
}

function renderMessages(messages) {
  const container = get('messages')
  const ids = messages.map(message => message.id).join(',')
  if (container.dataset.ids === ids) return
  const previous = new Map(Array.from(container.children, item => [item.dataset.messageId, item]))
  container.replaceChildren(...messages.map(message => previous.get(message.id) || messageItem(message)))
  container.dataset.ids = ids
}

function updateLatestButton() {
  const distance = chatScroll.scrollHeight - chatScroll.clientHeight - chatScroll.scrollTop
  feedFollowing = distance < 48
  chatLatest.hidden = feedFollowing
}

function rememberFeedAnchor() {
  const top = chatScroll.getBoundingClientRect().top
  const item = [...get('messages').children].find(node => node.getBoundingClientRect().bottom > top)
  feedAnchor = item ? { id: item.dataset.messageId, offset: item.getBoundingClientRect().top - top } : null
}

function restoreFeedAnchor() {
  if (!feedAnchor) return
  const item = [...get('messages').children].find(node => node.dataset.messageId === feedAnchor.id)
  if (item) chatScroll.scrollTop += item.getBoundingClientRect().top - chatScroll.getBoundingClientRect().top - feedAnchor.offset
}

function renderChatHistory() {
  const follow = !feedRendered || feedFollowing
  rememberFeedAnchor()
  renderMessages(chatHistory.messages)
  if (follow) chatScroll.scrollTop = chatScroll.scrollHeight
  else restoreFeedAnchor()
  feedRendered = true
  updateLatestButton()
  rememberFeedAnchor()
}

async function refreshMessages(older = false) {
  if (feedBusy) {
    if (older) olderPending = true
    else refreshPending = true
    return
  }
  feedBusy = true
  let succeeded = false
  if (older) get('chat-history-status').textContent = 'Загружаем историю…'
  try {
    await (older ? chatHistory.loadOlder() : chatHistory.refresh())
    renderChatHistory()
    get('chat-history-status').textContent = ''
    get('chat-feed-status').textContent = chatHistory.messages.length ? '' : 'Здесь пока нет сообщений.'
    succeeded = true
  } catch {
    const status = older ? 'chat-history-status' : 'chat-feed-status'
    get(status).textContent = 'Не удалось обновить чат. Попробуем снова.'
  } finally {
    feedBusy = false
    if (refreshPending) {
      refreshPending = false
      refreshMessages()
    } else if (olderPending || (succeeded && chatHistory.hasOlder && chatScroll.scrollHeight <= chatScroll.clientHeight)) {
      olderPending = false
      if (chatHistory.hasOlder) requestAnimationFrame(() => refreshMessages(true))
    }
  }
}
chatScroll.addEventListener('scroll', () => {
  updateLatestButton()
  rememberFeedAnchor()
  if (chatScroll.scrollTop < 80 && chatHistory.hasOlder) refreshMessages(true)
}, { passive: true })
const feedResizeObserver = new ResizeObserver(() => {
  if (!feedRendered) return
  if (feedFollowing) chatScroll.scrollTop = chatScroll.scrollHeight
  else restoreFeedAnchor()
  updateLatestButton()
  rememberFeedAnchor()
})
feedResizeObserver.observe(get('messages'))
feedResizeObserver.observe(chatScroll)
chatLatest.addEventListener('click', () => {
  feedFollowing = true
  chatScroll.scrollTop = chatScroll.scrollHeight
  updateLatestButton()
  rememberFeedAnchor()
})

function handleForm(form, route, allowed, status, build, success) {
  let requestId
  form.addEventListener('input', () => {
    if (form.dataset.busy !== 'true') requestId = undefined
  })
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (!current[allowed] || form.dataset.busy === 'true') return
    requestId ||= crypto.randomUUID()
    form.dataset.busy = 'true'
    const feedback = () => form === chatForm && chatDialog.open ? 'chat-dialog-status' : status
    setForm(form, true)
    showStatus(feedback(), 'Отправляем…')
    try {
      await api(route, { method: 'POST', body: build(form, requestId) })
      requestId = undefined
      form.reset()
      if (form === chatForm && chatDialog.open) chatDialog.close()
      showStatus(status, success)
      if (route === 'chat') {
        feedFollowing = true
        await refreshMessages()
      }
    } catch (error) {
      showStatus(feedback(), error.message, true)
    } finally {
      form.dataset.busy = 'false'
      setForm(form, current[allowed])
    }
  })
}
handleForm(musicForm, 'music', 'musicOpen', 'music-status', (form, id) => {
  const song = form.elements.song.value.trim()
  if (!song) throw Error('Укажите песню и исполнителя.')
  return new URLSearchParams({ song, id })
}, 'Заявка отправлена.')

const chatPhoto = get('chat-photo')
function showChatPhoto(file) {
  get('chat-attached-file').hidden = !file
  get('chat-file-name').textContent = file?.name || ''
}
chatPhoto.addEventListener('change', () => showChatPhoto(chatPhoto.files[0]))
chatForm.addEventListener('reset', () => showChatPhoto())
get('chat-remove-photo').addEventListener('click', () => {
  chatPhoto.value = ''
  showChatPhoto()
  chatPhoto.dispatchEvent(new Event('input', { bubbles: true }))
  chatPhoto.focus()
})

handleForm(chatForm, 'chat', 'chatOpen', 'chat-status', (form, id) => {
  const data = new FormData(form)
  const fullName = String(data.get('fullName') ?? '').trim()
  const [first, ...rest] = fullName.split(/\s+/)
  const last = rest.join(' ')
  const company = String(data.get('company') ?? '').trim()
  if (!first || !last || !company || first.length > 70 || last.length > 70 || company.length > 150) {
    throw Error('Укажите имя, фамилию и предприятие.')
  }
  if (!String(data.get('message')).trim()) throw Error('Введите сообщение.')
  data.delete('fullName')
  data.set('first', first)
  data.set('last', last)
  data.set('company', company)
  data.set('consentVersion', current.consentVersion)
  const photo = data.get('photo')
  if (!photo.size) data.delete('photo')
  else {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type)) throw Error('Загрузите фото в формате JPG, PNG или WebP.')
    if (photo.size > 5 * 1024 * 1024) throw Error('Размер фото превышает 5 МБ.')
  }
  data.set('id', id)
  return data
}, '')

initHeroMotion()
initPredictionTrain()
function updateBroadcastSpace() {
  document.documentElement.style.setProperty('--broadcast-space', `${Math.ceil(broadcastControls.getBoundingClientRect().height + 8)}px`)
}
updateBroadcastSpace()
new ResizeObserver(updateBroadcastSpace).observe(broadcastControls)
document.documentElement.classList.add('has-carriage-motion')
for (const section of document.querySelectorAll('.carriage')) initCarriageMotion(section)
refreshConfig()
refreshMessages()
setInterval(() => {
  if (!document.hidden) {
    refreshConfig()
    refreshMessages()
  }
}, 6000)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    refreshConfig()
    refreshMessages()
  }
})
