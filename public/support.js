import { isSupportHost } from './support-location.js'

export function setSupportEnabled(enabled) {
  for (const link of document.querySelectorAll('[data-support-open]')) link.hidden = !enabled
  if (!enabled) {
    const dialog = document.getElementById('support-dialog')
    if (dialog?.open) dialog.close()
  }
}

export function initSupport({ standalone = false } = {}) {
  // Copies of the site use ordinary links to the hosted portal, without API calls.
  if (!standalone && !isSupportHost(window.location.origin)) return
  const get = id => document.getElementById(id)
  const dialog = get('support-dialog')
  const views = ['support-start', 'support-home', 'support-create', 'support-thread']
  const labels = { NEW: 'Новое', IN_PROGRESS: 'В работе', CLOSED: 'Закрыто' }
  const dates = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Moscow' })
  let controller, timer, opener, visitor, selected, before = null, after = 0
  let busy = false, polling = false, delay = 5000
  let messages = new Map(), tickets = new Map()
  let ticketsLoaded = false, requests = Promise.resolve()

  function status(text = '', error = false) {
    get('support-status').textContent = text
    get('support-status').dataset.error = String(error)
    get('support-retry').hidden = !error
  }
  function show(view) { for (const id of views) get(id).hidden = id !== view }
  function failure(error) {
    if (error.name === 'AbortError') return
    if (['SESSION_INVALID', 'SUPPORT_SESSION_REQUIRED'].includes(error.code)) {
      visitor = null
      selected = null
      show('support-start')
      status(error.code === 'SESSION_INVALID' ? error.message : '')
      return
    }
    status(error.message, true)
  }
  function api(path, body) {
    const active = controller
    const perform = async () => {
    if (active.signal.aborted) throw active.signal.reason
    const response = await fetch('/support-api/' + path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
      cache: 'no-store', signal: active.signal, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    const data = await response.json()
    if (active.signal.aborted) throw active.signal.reason
    if (!response.ok) throw Object.assign(Error(data.error || 'Не удалось выполнить запрос. Попробуйте ещё раз.'), { code: data.code })
    return data
    }
    const result = requests.then(perform, perform)
    requests = result.catch(() => {})
    return result
  }
  async function run(control, action) {
    if (busy) return
    const active = controller
    busy = true
    if (control) control.disabled = true
    try { await action() }
    catch (error) { if (active === controller) failure(error) }
    finally {
      if (active === controller) busy = false
      if (control) control.disabled = control.closest('#support-message-form') !== null && selected?.status === 'CLOSED'
    }
  }
  function ticketButton(ticket) {
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'support-ticket'
    const title = document.createElement('strong')
    title.textContent = ticket.subject
    const note = document.createElement('span')
    note.textContent = ticket.ticketId + ' · ' + labels[ticket.status]
    button.append(title, note)
    button.addEventListener('click', () => run(button, () => openTicket(ticket)))
    item.append(button)
    return item
  }
  async function loadTickets(older = false) {
    const query = older && before ? '?before=' + before : ''
    const data = await api('tickets' + query)
    for (const item of data.tickets) tickets.set(item.id, item)
    if (older || !ticketsLoaded) before = data.hasMore ? data.nextCursor : null
    ticketsLoaded = true
    get('support-tickets').replaceChildren(...Array.from(tickets.values()).sort((a, b) => b.id - a.id).map(ticketButton))
    get('support-empty').hidden = tickets.size > 0
    get('support-more').hidden = before === null
  }
  function appendMessages(items) {
    const list = get('support-messages')
    const follow = list.scrollHeight - list.clientHeight - list.scrollTop < 50 || messages.size === 0
    for (const message of items) {
      if (messages.has(message.id)) continue
      messages.set(message.id, message)
      const item = document.createElement('li')
      const author = document.createElement('strong')
      author.textContent = message.authorName || (message.authorType === 'visitor' ? 'Вы' : 'Поддержка')
      const date = document.createElement('time')
      date.dateTime = message.createdAt
      date.textContent = dates.format(new Date(message.createdAt)) + ' мск'
      const body = document.createElement('p')
      body.textContent = message.body
      item.append(author, date, body)
      list.append(item)
    }
    if (follow) list.scrollTop = list.scrollHeight
  }
  async function loadMessages() {
    const id = selected?.id
    if (!id) return
    for (let page = 0; page < 20; page++) {
      const cursor = after
      const data = await api(`tickets/${id}/messages?after=${cursor}`)
      if (selected?.id !== id) return
      selected = data.ticket
      get('support-ticket-title').textContent = selected.subject
      get('support-ticket-state').textContent = selected.ticketId + ' · ' + labels[selected.status]
      for (const control of get('support-message-form').elements) control.disabled = selected.status === 'CLOSED'
      get('support-closed').hidden = selected.status !== 'CLOSED'
      appendMessages(data.messages)
      after = data.nextCursor
      if (!data.hasMore) break
      if (after <= cursor) throw Error('Не удалось дочитать переписку. Повторите загрузку.')
    }
  }
  async function openTicket(ticket) {
    selected = ticket
    after = 0
    messages = new Map()
    get('support-messages').replaceChildren()
    get('support-message-form').reset()
    delete get('support-message-form').dataset.requestId
    get('support-ticket-title').textContent = ticket.subject
    get('support-ticket-state').textContent = ticket.ticketId + ' · ' + labels[ticket.status]
    show('support-thread')
    status('Загружаем переписку…')
    await loadMessages()
    status()
  }
  async function initialise() {
    status('Подключаем поддержку…')
    const data = await api('session')
    if (visitor?.id !== data.visitor.id) { tickets = new Map(); ticketsLoaded = false; before = null }
    visitor = data.visitor
    get('support-visitor').textContent = visitor.name
    selected = null
    show('support-home')
    await loadTickets()
    status()
  }
  function schedule(milliseconds = delay) {
    clearTimeout(timer)
    if (dialog.open && !document.hidden) timer = setTimeout(poll, milliseconds)
  }
  async function poll() {
    if (!dialog.open || document.hidden) return
    if (busy || polling || !visitor || !get('support-create').hidden) { schedule(); return }
    polling = true
    try {
      if (selected) await loadMessages()
      else await loadTickets()
      delay = 5000
      status()
    } catch (error) { failure(error); delay = Math.min(delay * 2, 60000) }
    finally { polling = false; schedule() }
  }
  function open(button) {
    if (dialog.open) return
    opener = button
    controller = new AbortController()
    busy = false
    delay = 5000
    if (standalone) dialog.show()
    else dialog.showModal()
    run(null, initialise).finally(() => schedule())
  }
  for (const button of document.querySelectorAll('[data-support-open]')) {
    button.setAttribute('aria-haspopup', 'dialog')
    button.setAttribute('aria-controls', 'support-dialog')
    button.removeAttribute('aria-label')
    button.addEventListener('click', event => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      open(button)
    })
  }
  get('support-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', () => {
    controller?.abort()
    clearTimeout(timer)
    busy = false
    opener?.focus({ preventScroll: true })
  })
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer)
    if (!document.hidden && dialog.open) schedule(0)
  })
  get('support-start').addEventListener('submit', event => {
    event.preventDefault()
    const form = event.currentTarget
    run(form.querySelector('[type=submit]'), async () => {
      const data = await api('session', { name: form.elements.name.value.trim() })
      tickets = new Map(); ticketsLoaded = false; before = null
      visitor = data.visitor
      get('support-visitor').textContent = visitor.name
      show('support-home')
      await loadTickets()
      status()
      schedule()
    })
  })
  get('support-new').addEventListener('click', () => { selected = null; show('support-create'); status(); get('support-subject').focus() })
  async function home() {
    selected = null
    show('support-home')
    await loadTickets()
    status()
  }
  for (const id of ['support-back', 'support-cancel-create']) get(id).addEventListener('click', event => run(event.currentTarget, home))
  get('support-more').addEventListener('click', event => run(event.currentTarget, () => loadTickets(true)))
  get('support-retry').addEventListener('click', event => run(event.currentTarget, async () => {
    if (!visitor) await initialise()
    else if (selected) { await loadMessages(); status() }
    else { await loadTickets(); status() }
  }))
  get('support-logout').addEventListener('click', event => run(event.currentTarget, async () => {
    await api('session/logout', {})
    visitor = null
    selected = null
    show('support-start')
    status('Вы вышли из переписки на этом устройстве.')
  }))
  const createForm = get('support-create')
  createForm.addEventListener('input', () => { delete createForm.dataset.requestId })
  createForm.addEventListener('submit', event => {
    event.preventDefault()
    run(createForm.querySelector('[type=submit]'), async () => {
      createForm.dataset.requestId ||= crypto.randomUUID()
      const body = { subject: createForm.elements.subject.value.trim(), body: createForm.elements.body.value.trim(),
        clientRequestId: createForm.dataset.requestId }
      const email = createForm.elements.contactEmail.value.trim()
      if (email) body.contactEmail = email
      const data = await api('tickets', body)
      createForm.reset()
      delete createForm.dataset.requestId
      await openTicket(data.ticket)
    })
  })
  const messageForm = get('support-message-form')
  messageForm.addEventListener('input', () => { delete messageForm.dataset.requestId })
  messageForm.addEventListener('submit', event => {
    event.preventDefault()
    run(messageForm.querySelector('[type=submit]'), async () => {
      const id = selected.id
      messageForm.dataset.requestId ||= crypto.randomUUID()
      const data = await api(`tickets/${id}/messages`, { body: messageForm.elements.body.value.trim(), clientMessageId: messageForm.dataset.requestId })
      if (selected?.id !== id) return
      appendMessages([data.message])
      messageForm.reset()
      delete messageForm.dataset.requestId
      await loadMessages()
      status()
    })
  })
  if (standalone) open(null)
}
