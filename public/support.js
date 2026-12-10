import { SupportClient } from './support-client.js'
import { supportLink } from './support-location.js'

const statusLabels = { NEW: 'Ожидает ответа', IN_PROGRESS: 'В работе', CLOSED: 'Завершено' }
const expiryFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

export function initSupport() {
  const links = [...document.querySelectorAll('[data-support-open]')]
  const destination = supportLink(window.location.href)
  for (const link of links) {
    link.href = destination
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }
  const get = id => document.getElementById(id)
  const dialog = get('support-dialog')
  function configure({ supportEnabled, supportWidgetOrigin }) {
    if (typeof supportEnabled !== 'boolean') return
    embedded = supportEnabled && supportWidgetOrigin === window.location.origin && Boolean(dialog?.showModal)
    for (const link of links) {
      link.hidden = !supportEnabled
      if (embedded) link.setAttribute('aria-haspopup', 'dialog')
      else link.removeAttribute('aria-haspopup')
      link.setAttribute('aria-label', embedded ? 'Техническая поддержка' : 'Техническая поддержка — откроется в новой вкладке')
    }
    if (!embedded && dialog?.open) dialog.close()
  }
  let embedded = false
  if (!dialog) return { configure }

  const starter = get('support-start')
  const restore = get('support-restore')
  const conversation = get('support-conversation')
  const loading = get('support-loading')
  const composer = get('support-composer')
  const log = get('support-log')
  const choices = get('support-tickets')
  const topic = get('support-topic')
  const ticketStatus = get('support-ticket-status')
  const codeCard = get('support-recovery')
  const codeInput = get('support-code')
  const showCode = get('support-show-code')
  const retry = get('support-retry')
  const portal = get('support-portal')
  const feedback = get('support-feedback')
  portal.href = destination

  let client, opener, visitor, ticket, stopPolling, pendingTicket, pendingMessage
  let tickets = [], before, after = 0, busy = false
  const report = (message = '') => { if (feedback.textContent !== message) feedback.textContent = message }
  const errorText = error => error.status ? error.message : 'Не удалось связаться с поддержкой. Попробуйте ещё раз.'
  const current = api => client === api && dialog.open

  function view(active) {
    for (const panel of [starter, restore, conversation, loading]) panel.hidden = panel !== active
    topic.hidden = ticketStatus.hidden = active !== conversation
  }

  function showStarter(fill = false) {
    stopPolling?.()
    if (fill && visitor) {
      starter.elements.name.value = visitor.name
      starter.elements.email.value = visitor.email || ''
    }
    get('support-back-chat').hidden = !ticket
    view(starter)
  }

  function updateTicket(updated) {
    ticket = updated
    const index = tickets.findIndex(item => item.id === updated.id)
    if (index >= 0) tickets[index] = updated
    const status = statusLabels[ticket.status]
    if (topic.textContent !== ticket.subject) topic.textContent = ticket.subject
    if (ticketStatus.textContent !== status) {
      ticketStatus.textContent = status
      const choice = [...choices.options].find(option => option.value === String(ticket.id))
      if (choice) choice.textContent = ticket.subject + ' · ' + status
    }
    composer.hidden = ticket.status === 'CLOSED'
    get('support-closed').hidden = !composer.hidden
  }

  function renderChoices() {
    choices.replaceChildren(...tickets.map(item => {
      const option = document.createElement('option')
      option.value = item.id
      option.textContent = item.subject + ' · ' + statusLabels[item.status]
      option.selected = item.id === ticket?.id
      return option
    }))
    get('support-history').hidden = tickets.length < 2 && !before
    get('support-more-tickets').hidden = !before
  }

  function poll(api) {
    stopPolling?.()
    const ticketId = ticket.id
    stopPolling = api.watchMessages(ticketId, (items, page) => {
      if (!current(api) || ticket?.id !== ticketId || conversation.hidden) return
      const closeToBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 48
      for (const item of items) {
        if (item.id <= after) continue
        const bubble = document.createElement('article')
        bubble.className = 'support-message'
        bubble.dataset.author = item.authorType === 'visitor' ? 'guest' : item.authorType === 'system' ? 'system' : 'support'
        const body = document.createElement('p')
        body.textContent = item.body
        if (bubble.dataset.author !== 'system') {
          const author = document.createElement('strong')
          author.textContent = bubble.dataset.author === 'guest' ? item.authorName : 'Поддержка'
          bubble.append(author)
        }
        bubble.append(body)
        log.append(bubble)
        after = item.id
      }
      if (items.length && closeToBottom) log.scrollTop = log.scrollHeight
      updateTicket(page.ticket)
      if (feedback.textContent === 'Не удалось обновить переписку. Повторяем…') report()
    }, { after, onError(error) {
      if (!current(api)) return
      if (error.status === 401) {
        visitor = ticket = null
        tickets = []
        before = null
        showStarter()
        report(error.message)
      } else if (error.status === 404) report(error.message)
      else report('Не удалось обновить переписку. Повторяем…')
    } })
  }

  function openTicket(api, item) {
    stopPolling?.()
    if (ticket?.id !== item.id) {
      after = 0
      pendingMessage = null
      composer.reset()
      log.replaceChildren()
    }
    codeCard.hidden = true
    codeInput.value = ''
    showCode.hidden = false
    view(conversation)
    updateTicket(item)
    renderChoices()
    poll(api)
  }

  async function loadTickets(api) {
    const page = await api.listTickets()
    if (!current(api)) return
    tickets = page.tickets
    before = page.hasMore ? page.nextCursor : null
    if (tickets.length) openTicket(api, tickets[0])
    else showStarter(true)
  }

  async function load(api) {
    view(loading)
    retry.hidden = portal.hidden = true
    get('support-loading-text').textContent = 'Загружаем поддержку…'
    try {
      const result = await api.getSession()
      if (!current(api)) return
      visitor = result.visitor
      await loadTickets(api)
    } catch (error) {
      if (!current(api)) return
      if (error.status === 401) {
        visitor = ticket = null
        showStarter()
      } else {
        get('support-loading-text').textContent = errorText(error)
        retry.hidden = portal.hidden = false
      }
    }
  }

  async function operation(control, work) {
    if (!client || busy) return
    const api = client
    report()
    busy = control.disabled = true
    try { await work(api) }
    catch (error) {
      if (current(api)) {
        if (error.code === 'SESSION_INVALID') {
          visitor = ticket = null
          showStarter()
        }
        report(errorText(error))
      }
    } finally {
      control.disabled = false
      if (client === api) busy = false
    }
  }

  async function issueCode(api) {
    const data = await api.exportRecoveryCode()
    if (!current(api)) return
    const expiry = get('support-expiry')
    expiry.dateTime = data.expiresAt
    expiry.textContent = 'До ' + expiryFormat.format(new Date(data.expiresAt))
    codeInput.value = data.recoveryCode
    codeCard.hidden = false
    showCode.hidden = true
  }

  for (const link of links) link.addEventListener('click', event => {
    if (!embedded || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (dialog.open) return
    opener = link
    client = new SupportClient()
    dialog.showModal()
    load(client)
  })
  dialog.addEventListener('close', () => {
    if (dialog.open) return
    client?.dispose()
    client = visitor = ticket = null
    busy = false
    tickets = []
    before = null
    after = 0
    codeInput.value = ''
    log.replaceChildren()
    report()
    opener?.focus({ preventScroll: true })
  })

  retry.addEventListener('click', () => operation(retry, load))
  get('support-have-code').addEventListener('click', () => {
    if (busy) return
    report()
    view(restore)
    restore.elements.code.focus()
  })
  get('support-back-form').addEventListener('click', () => {
    if (busy) return
    report()
    showStarter()
    starter.elements.name.focus()
  })
  get('support-back-chat').addEventListener('click', () => { if (!busy && ticket) openTicket(client, ticket) })
  get('support-restart').addEventListener('click', () => {
    if (busy) return
    starter.reset()
    showStarter(true)
    starter.elements.subject.focus()
  })
  restore.addEventListener('submit', event => {
    event.preventDefault()
    operation(event.submitter, async api => {
      const { visitor: recovered } = await api.recover(restore.elements.code.value)
      if (!current(api)) return
      visitor = recovered
      pendingTicket = pendingMessage = null
      restore.reset()
      starter.reset()
      await loadTickets(api)
      if (current(api)) get('support-title').focus()
    })
  })

  starter.addEventListener('submit', event => {
    event.preventDefault()
    operation(event.submitter, async api => {
      const { name, email, subject, body } = Object.fromEntries(new FormData(starter))
      const signature = JSON.stringify([name, email, subject, body])
      if (pendingTicket?.signature !== signature) pendingTicket = { signature, id: crypto.randomUUID() }
      const { visitor: updated } = await api.createSession(name, email)
      if (!current(api)) return
      visitor = updated
      const { ticket: created } = await api.createTicket({ subject, body, clientRequestId: pendingTicket.id })
      if (!current(api)) return
      const first = !tickets.length
      pendingTicket = null
      starter.reset()
      tickets = [created, ...tickets.filter(item => item.id !== created.id)]
      openTicket(api, created)
      composer.elements.body.focus()
      if (first) await issueCode(api)
    })
  })
  composer.addEventListener('submit', event => {
    event.preventDefault()
    const input = composer.elements.body
    const body = input.value.trim()
    if (!ticket || !body) return
    operation(event.submitter, async api => {
      if (pendingMessage?.body !== body) pendingMessage = { body, id: crypto.randomUUID() }
      await api.sendMessage(ticket.id, body, pendingMessage.id)
      if (!current(api)) return
      if (input.value.trim() === body) composer.reset()
      pendingMessage = null
      poll(api)
      input.focus()
    })
  })
  choices.addEventListener('change', () => {
    const selected = tickets.find(item => item.id === Number(choices.value))
    if (busy || !selected) { choices.value = ticket.id; return }
    report()
    openTicket(client, selected)
  })
  const moreTickets = get('support-more-tickets')
  moreTickets.addEventListener('click', () => operation(moreTickets, async api => {
    const page = await api.listTickets({ before })
    if (!current(api)) return
    tickets.push(...page.tickets.filter(item => !tickets.some(known => known.id === item.id)))
    before = page.hasMore ? page.nextCursor : null
    renderChoices()
  }))

  showCode.addEventListener('click', () => operation(showCode, issueCode))
  get('support-hide-code').addEventListener('click', () => {
    codeInput.value = ''
    codeCard.hidden = true
    showCode.hidden = false
    showCode.focus()
  })
  get('support-copy').addEventListener('click', async () => {
    if (!codeInput.value) return
    try {
      await navigator.clipboard.writeText(codeInput.value)
      if (dialog.open) report('Код скопирован.')
    } catch {
      codeInput.focus()
      codeInput.select()
      report('Скопируйте выделенный код.')
    }
  })

  return { configure }
}
