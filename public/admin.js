import { initConsentEditor } from './chat-consent.js'

const get = id => document.getElementById(id)
const login = get('admin-login')
const chatSettings = get('admin-chat-settings')
const chatFilter = get('chat-filter')
const messages = get('admin-messages')
const broadcast = get('broadcast-form')
const greetings = get('greetings-form')
const greetingLinks = get('greetings-links')
const addGreeting = get('add-greeting-link')
const musicRows = get('admin-music-rows')
const photoDialog = get('admin-photo')
const photoImage = photoDialog.querySelector('img')
const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short',
})

let token = ''
let session
let chatCursor = null
let chatRequest = 0
let musicCursor = null
let photoRequest = 0

function status(message, error = false) {
  const output = get('admin-status')
  output.textContent = message
  output.dataset.error = String(error)
}

function report(error) {
  if (error.name !== 'AbortError') status(error.message, true)
}

async function adminApi(path, options) {
  const active = session
  const response = await fetch('/api/admin/' + path, {
    ...options, signal: active.signal, cache: 'no-store',
    headers: { ...options?.headers, Authorization: 'Bearer ' + token },
  })
  if (active.signal.aborted) throw active.signal.reason
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw Error(data.error || 'Операция не выполнена. Попробуйте снова.')
  }
  return response
}

function setupTabs(id, onSelect) {
  const group = get(id)
  const tabs = [...group.querySelectorAll('button')]
  function select(index, notify = true) {
    tabs.forEach((tab, position) => {
      const current = position === index
      tab.setAttribute('aria-selected', String(current))
      tab.tabIndex = current ? 0 : -1
      get(tab.getAttribute('aria-controls')).hidden = !current
    })
    if (notify) onSelect?.(tabs[index])
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(index))
    tab.addEventListener('keydown', event => {
      const destination = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      }[event.key]
      if (destination === undefined) return
      event.preventDefault()
      select(destination)
      tabs[destination].focus()
    })
  })
  return () => select(0, false)
}

function button(label, action) {
  const control = document.createElement('button')
  control.type = 'button'
  control.className = 'text-button'
  control.textContent = label
  control.addEventListener('click', () => withButton(control, action))
  return control
}

async function withButton(control, action) {
  if (control.disabled) return
  control.disabled = true
  try {
    await action()
  } catch (error) {
    report(error)
  } finally {
    control.disabled = false
  }
}

function releasePhoto() {
  const url = photoImage.getAttribute('src')
  if (url) URL.revokeObjectURL(url)
  photoImage.removeAttribute('src')
}

photoDialog.addEventListener('close', () => {
  if (!photoDialog.open) releasePhoto()
})

async function showPhoto(id) {
  const request = ++photoRequest
  const data = await (await adminApi('photo/' + id)).blob()
  if (request !== photoRequest) return
  releasePhoto()
  photoImage.src = URL.createObjectURL(data)
  if (!photoDialog.open) photoDialog.showModal()
}

function renderMessage(message, hidden) {
  const item = document.createElement('li')
  const author = document.createElement('strong')
  author.textContent = [message.first, message.last, '·', message.company].join(' ')
  const date = document.createElement('time')
  const timestamp = new Date(message.created)
  date.dateTime = timestamp.toISOString()
  date.textContent = dateFormat.format(timestamp)
  const text = document.createElement('p')
  text.textContent = message.message
  const actions = document.createElement('div')
  actions.className = 'admin-actions'
  const moderate = async (options, feedback) => {
    await adminApi('chat/' + message.id, options)
    await loadChat()
    get('refresh-chat').focus()
    status(feedback)
  }
  if (message.photo) actions.append(button('Смотреть фото', () => showPhoto(message.id)))
  actions.append(button(hidden ? 'Восстановить' : 'Скрыть', () => moderate({
    method: 'PATCH', body: new URLSearchParams({ visibility: hidden ? 'active' : 'hidden' }),
  }, hidden ? 'Сообщение возвращено в чат.' : 'Сообщение перемещено в скрытые.')))
  if (hidden) actions.append(button('Удалить навсегда', async () => {
    const question = message.photo ? 'Удалить сообщение с фотографией навсегда?' : 'Удалить сообщение навсегда?'
    if (window.confirm(question)) await moderate({ method: 'DELETE' }, 'Сообщение удалено.')
  }))
  item.append(author, date, text, actions)
  return item
}

function renderChat(state, hidden, append = false) {
  if (!append) messages.replaceChildren()
  messages.append(...state.messages.map(message => renderMessage(message, hidden)))
  chatCursor = state.next
  get('chat-config-note').hidden = state.chatReady
  get('empty-admin').hidden = !!messages.children.length
  get('empty-admin').textContent = hidden ? 'Скрытых сообщений нет.' : 'Сообщений пока нет.'
  get('admin-older').hidden = !chatCursor
}

async function loadChat(older = false) {
  const request = ++chatRequest
  const hidden = chatFilter.value === 'hidden'
  const query = new URLSearchParams({ hidden: hidden ? 'yes' : 'no' })
  if (older && chatCursor) query.set('before', chatCursor)
  const state = await (await adminApi('state?' + query)).json()
  if (request === chatRequest) renderChat(state, hidden, older)
}

function renderMusic({ items, next }, older) {
  if (!older) musicRows.replaceChildren()
  for (const { song, created } of items) {
    const row = musicRows.insertRow()
    row.insertCell().textContent = song
    row.insertCell().textContent = dateFormat.format(created)
  }
  musicCursor = next
  get('empty-music').hidden = !!musicRows.children.length
  get('music-older').hidden = !musicCursor
}

async function loadMusic(older = false) {
  const more = get('music-older')
  if (more.disabled) return
  const query = new URLSearchParams(older && musicCursor ? musicCursor : {})
  await withButton(more, async () => {
    renderMusic(await (await adminApi('music?' + query)).json(), older)
  })
}

function updateLinkButton() {
  addGreeting.disabled = greetingLinks.children.length >= 6
}

function addLink(link = { label: '', url: '' }, focus = false) {
  const row = get('greeting-link-template').content.firstElementChild.cloneNode(true)
  const name = row.querySelector('[name="linkLabel"]')
  name.value = link.label
  row.querySelector('[name="linkUrl"]').value = link.url
  row.querySelector('button').addEventListener('click', () => {
    row.remove()
    updateLinkButton()
    addGreeting.focus()
  })
  greetingLinks.append(row)
  updateLinkButton()
  if (focus) name.focus()
}

function loadForms(state) {
  chatSettings.elements.chat.value = state.chatEnabled ? 'open' : 'closed'
  broadcast.elements.phase.value = state.phase
  broadcast.elements.radioEnabled.checked = state.broadcast.radioEnabled !== false
  for (const name of ['liveUrl', 'replayUrl', 'radioUrl']) {
    broadcast.elements[name].value = state.broadcast[name] || ''
    broadcast.elements[name].placeholder = state.defaultSources[name]
  }
  greetings.elements.enabled.checked = state.greetings.enabled
  greetings.elements.maxUrl.value = state.greetings.maxUrl
  greetingLinks.replaceChildren()
  for (const link of state.greetings.links) addLink(link)
  updateLinkButton()
}

const resetTabs = setupTabs('admin-tabs', tab => {
  status('')
  if (tab.id === 'music-tab') loadMusic()
})
const resetChatTabs = setupTabs('chat-tabs', () => status(''))
const lockConsent = initConsentEditor({
  request: (code, options) => adminApi('chat-consent', {
    ...options, headers: { 'X-Chat-Policy-Code': 'Bearer ' + code },
  }),
  onSave: () => loadChat().catch(report),
})

login.addEventListener('submit', event => {
  event.preventDefault()
  withButton(login.querySelector('[type=submit]'), async () => {
    token = login.elements.token.value
    session = new AbortController()
    try {
      const state = await (await adminApi('state')).json()
      loadForms(state)
      renderChat(state, false)
      login.reset()
      login.hidden = true
      get('admin-content').hidden = false
      get('admin-exit').hidden = false
      get('chat-tab').focus()
      status('')
    } catch (error) {
      token = ''
      login.elements.token.focus()
      throw error
    }
  })
})

get('admin-exit').addEventListener('click', () => {
  session.abort()
  token = ''
  chatRequest += 1
  photoRequest += 1
  chatCursor = null
  musicCursor = null
  if (photoDialog.open) photoDialog.close()
  releasePhoto()
  lockConsent()
  resetTabs()
  resetChatTabs()
  chatFilter.value = 'active'
  for (const form of [chatSettings, broadcast, greetings]) form.reset()
  for (const list of [messages, musicRows, greetingLinks]) list.replaceChildren()
  get('admin-content').hidden = true
  get('admin-exit').hidden = true
  login.hidden = false
  login.elements.token.focus()
  status('Вы вышли из панели.')
})

function bindSettings(form, path, afterSave) {
  form.addEventListener('submit', event => {
    event.preventDefault()
    withButton(form.querySelector('[type=submit]'), async () => {
      const body = new URLSearchParams(new FormData(form))
      await adminApi(path, { method: 'POST', body })
      await afterSave?.()
      status('Настройки сохранены.')
    })
  })
}

bindSettings(chatSettings, 'chat-settings', loadChat)
bindSettings(broadcast, 'broadcast')
bindSettings(greetings, 'greetings')
chatFilter.addEventListener('change', () => {
  messages.replaceChildren()
  get('empty-admin').hidden = true
  get('admin-older').hidden = true
  loadChat().catch(report)
})
get('refresh-chat').addEventListener('click', event => withButton(event.currentTarget, loadChat))
get('admin-older').addEventListener('click', event => withButton(event.currentTarget, () => loadChat(true)))
get('music-older').addEventListener('click', () => loadMusic(true))
addGreeting.addEventListener('click', () => addLink(undefined, true))

get('download-music').addEventListener('click', event => withButton(event.currentTarget, async () => {
  const data = await (await adminApi('music.csv')).blob()
  const url = URL.createObjectURL(data)
  const download = document.createElement('a')
  download.href = url
  download.download = 'music-requests.csv'
  download.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}))
