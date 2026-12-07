import { isSupportHost } from './support-location.js'

export function createAdminSupport(adminApi) {
  const get = id => document.getElementById(id)
  const panel = get('admin-support')
  const list = get('admin-support-tickets')
  const filter = get('admin-support-filter')
  if (!isSupportHost(window.location.origin)) {
    filter.closest('.admin-row').hidden = true
    get('admin-support-more').hidden = true
    get('admin-support-empty').hidden = true
    const explain = () => {
      list.replaceChildren()
      get('admin-support-status').textContent = 'Обращения этого проекта хранятся в центральной поддержке Megapolis Media. Для просмотра и ответов откройте панель поддержки и войдите под учётной записью сотрудника.'
    }
    return { activate: explain, reset: () => { list.replaceChildren(); get('admin-support-status').textContent = '' } }
  }
  const labels = { NEW: 'Новое', IN_PROGRESS: 'В работе', CLOSED: 'Закрыто' }
  const dates = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' })
  let timer, before = null, version = 0, pending = false
  function visible() { return !panel.hidden && !get('admin-content').hidden && !document.hidden }
  function status(text = '', error = false) {
    get('admin-support-status').textContent = text
    get('admin-support-status').dataset.error = String(error)
  }
  function render(ticket, portal) {
    const item = document.createElement('li')
    const title = document.createElement('strong')
    title.textContent = ticket.subject
    const details = document.createElement('p')
    details.textContent = `${ticket.ticketId} · ${ticket.visitorName} · ${labels[ticket.status]} · ${dates.format(new Date(ticket.createdAt))} мск`
    const link = document.createElement('a')
    link.href = portal + '#tickets&ticket=' + ticket.id
    link.target = '_blank'
    link.rel = 'noopener'
    link.textContent = 'Открыть в поддержке'
    item.append(title, details, link)
    return item
  }
  async function load(older = false) {
    if (pending) return
    pending = true
    const active = version
    const query = new URLSearchParams()
    if (filter.value) query.set('status', filter.value)
    if (older && before) query.set('before', before)
    try {
      const state = await (await adminApi('support/central?' + query)).json()
      if (active !== version) return
      if (!older) list.replaceChildren()
      list.append(...state.tickets.map(ticket => render(ticket, state.portalUrl)))
      before = state.hasMore ? state.nextCursor : null
      get('admin-support-more').hidden = before === null
      get('admin-support-empty').hidden = list.children.length > 0
      get('admin-support-open').href = state.portalUrl
      status()
    } catch (error) {
      if (active !== version || error.name === 'AbortError') return
      status((list.children.length ? 'Показаны последние полученные данные. ' : '') + error.message, true)
    } finally { if (active === version) pending = false }
  }
  function schedule() {
    clearTimeout(timer)
    if (!visible()) return
    timer = setTimeout(async () => { if (visible()) await load(); schedule() }, 15000)
  }
  async function activate() { await load(); schedule() }
  function reset() {
    version++
    pending = false
    clearTimeout(timer)
    before = null
    list.replaceChildren()
    filter.value = ''
    status()
    get('admin-support-more').hidden = true
    get('admin-support-empty').hidden = true
  }
  filter.addEventListener('change', () => { version++; pending = false; load() })
  get('admin-support-refresh').addEventListener('click', () => load())
  get('admin-support-more').addEventListener('click', () => load(true))
  document.addEventListener('visibilitychange', () => { clearTimeout(timer); if (visible()) activate() })
  return { activate, reset }
}
