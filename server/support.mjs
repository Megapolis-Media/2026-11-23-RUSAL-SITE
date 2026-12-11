// Same-origin adapter for the Websites product of Megapolis Support.
// Credentials and the canonical site origin come only from server configuration.
export function createSupportBridge(upstreamFetch = globalThis.fetch) {
  const cookieName = '__Host-rusal-support'
  const tokenPattern = /^[A-Za-z0-9_-]{20,512}$/
  const recoveryPattern = /^[A-HJ-NP-Z2-9]{4}$/
  const publicOrigin = 'https://rusal.knzteam.ru'
  const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
  const statuses = new Set(['NEW', 'IN_PROGRESS', 'CLOSED'])
  const subjects = new Set(['Технический вопрос', 'Общий вопрос'])
  const encoder = new TextEncoder()

  class SupportError extends Error {
    constructor(status, message, code = '') { super(message); this.status = status; this.code = code }
  }
  const invalid = () => { throw new SupportError(502, 'Поддержка вернула неполный ответ. Попробуйте ещё раз.') }
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  const text = (value, min, max) => typeof value === 'string' && value.length >= min && value.length <= max
  const integer = (value, min = 1) => Number.isSafeInteger(value) && value >= min
  const timestamp = value => text(value, 1, 80) && Number.isFinite(Date.parse(value))
  function json(data, status = 200) {
    return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })
  }
  function failure(error) {
    const known = error instanceof SupportError
    const response = json({ error: known ? error.message : 'Не удалось связаться с поддержкой. Попробуйте позже.',
      ...(known && error.code ? { code: error.code } : {}) }, known ? error.status : 502)
    if (known && error.status === 429) response.headers.set('Retry-After', '60')
    return known && error.code === 'SESSION_INVALID' ? setCookie(response, '', true) : response
  }
  function configuration(env) {
    const key = env.RUSAL_SUPPORT_API_KEY?.trim() || ''
    try {
      const base = new URL(env.RUSAL_SUPPORT_API_URL || 'https://help.megapolis.media/websites/api/v1')
      const site = new URL(env.RUSAL_SUPPORT_SITE_ORIGIN || env.PUBLIC_ORIGIN || '')
      if (!tokenPattern.test(key) || !/\/api\/v1\/?$/.test(base.pathname) || site.pathname !== '/') throw Error()
      for (const url of [base, site]) {
        const local = env.RUSAL_SUPPORT_LOCAL_TEST === '1' && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        if ((!local && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) throw Error()
      }
      return { key, base: base.href.replace(/\/$/, ''), origin: site.origin }
    } catch { throw new SupportError(503, 'Поддержка пока не подключена. Попробуйте позже.') }
  }
  function widgetOrigin(request, env) {
    if (!env.DB) return null
    try {
      const { origin } = configuration(env)
      const site = new URL(origin)
      const localTest = env.RUSAL_SUPPORT_LOCAL_TEST === '1' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname)
      return origin === new URL(request.url).origin && (origin === publicOrigin || localTest) ? origin : null
    } catch { return null }
  }
  async function boundedJson(source, maximum) {
    if (Number(source.headers.get('Content-Length')) > maximum) throw new RangeError()
    const reader = source.body?.getReader()
    if (!reader) throw new SyntaxError()
    const decoder = new TextDecoder()
    let length = 0, content = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return JSON.parse(content + decoder.decode())
        length += value.byteLength
        if (length > maximum) { await reader.cancel(); throw new RangeError() }
        content += decoder.decode(value, { stream: true })
      }
    } finally { reader.releaseLock() }
  }
  async function input(request, allowed) {
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      throw new SupportError(415, 'Ожидается запрос JSON.')
    }
    let data
    try { data = await boundedJson(request, 24_000) }
    catch (error) { throw new SupportError(error instanceof RangeError ? 413 : 400, 'Проверьте размер и данные обращения.') }
    if (!object(data) || Object.keys(data).some(key => !allowed.includes(key))) throw new SupportError(400, 'Проверьте данные обращения.')
    return data
  }
  function requiredText(value, maximum) {
    if (typeof value !== 'string' || !text(value.trim(), 1, maximum)) throw new SupportError(400, 'Заполните поля обращения в пределах указанных размеров.')
    return value.trim()
  }
  function requestId(value) {
    if (typeof value !== 'string' || !uuidPattern.test(value)) throw new SupportError(400, 'Некорректный идентификатор запроса.')
    return value
  }
  function cursor(url, name, minimum = 1) {
    const value = url.searchParams.get(name)
    if (value !== null && (!/^\d{1,15}$/.test(value) || !integer(Number(value), minimum))) throw new SupportError(400, 'Некорректная страница переписки.')
    return value
  }
  function visitor(value) {
    if (!object(value) || !integer(value.id) || value.kind !== 'guest' || !text(value.name, 1, 120)) return invalid()
    return { id: value.id, kind: 'guest', name: value.name, email: text(value.email, 3, 254) ? value.email : null }
  }
  function contactEmail(value) {
    const email = requiredText(value, 254)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new SupportError(400, 'Проверьте email для связи.')
    return email
  }
  function session(value) {
    if (!object(value) || typeof value.visitorToken !== 'string' || !tokenPattern.test(value.visitorToken)) return invalid()
    return { token: value.visitorToken, visitor: visitor(value.visitor) }
  }
  function ticket(value) {
    if (!object(value) || !integer(value.id) || !text(value.ticketId, 1, 80) || !text(value.subject, 1, 300) || !statuses.has(value.status) ||
        !timestamp(value.createdAt) || (value.closedAt != null && !timestamp(value.closedAt))) return invalid()
    return { id: value.id, ticketId: value.ticketId, subject: value.subject, status: value.status, createdAt: value.createdAt, closedAt: value.closedAt ?? null }
  }
  function message(value) {
    if (!object(value) || !integer(value.id) || value.thread !== 'client' || !text(value.authorType, 1, 40) ||
        !text(value.authorName, 0, 120) || !text(value.body, 1, 12000) || !timestamp(value.createdAt)) return invalid()
    return { id: value.id, thread: 'client', authorType: value.authorType, authorName: value.authorName, body: value.body, createdAt: value.createdAt }
  }
  function page(value, messages = false) {
    if (!object(value) || typeof value.hasMore !== 'boolean') return invalid()
    if (messages) {
      if (!Array.isArray(value.messages) || value.messages.length > 100 || !integer(value.nextCursor, 0)) return invalid()
      return { ticket: ticket(value.ticket), messages: value.messages.map(message), nextCursor: value.nextCursor, hasMore: value.hasMore }
    }
    if (!Array.isArray(value.tickets) || value.tickets.length > 100 || !(value.nextCursor === null || integer(value.nextCursor))) return invalid()
    return { tickets: value.tickets.map(ticket), nextCursor: value.nextCursor, hasMore: value.hasMore }
  }
  async function platform(settings, path, token, body) {
    let response, data
    try {
      response = await upstreamFetch(settings.base + path, { method: body === undefined ? 'GET' : 'POST', redirect: 'error',
        signal: AbortSignal.timeout(10_000), headers: { Authorization: 'Bearer ' + settings.key, 'X-Support-Origin': settings.origin,
          Accept: 'application/json', ...(token ? { 'X-Support-Session': token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      if (response.status >= 300 && response.status < 400) throw Error()
      data = await boundedJson(response, 1024 * 1024)
    } catch { throw new SupportError(502, 'Не удалось связаться с поддержкой. Попробуйте ещё раз.') }
    if (!response.ok) {
      const code = object(data) && typeof data.code === 'string' ? data.code : ''
      if (code === 'INTEGRATION_UNAUTHORIZED') throw new SupportError(502, 'Настройки подключения поддержки требуют проверки.', code)
      if (response.status === 401 && code === 'SESSION_INVALID') throw new SupportError(401, 'Сессия поддержки завершена. Откройте её по коду или начните новое обращение.', code)
      if (response.status === 401 && code === 'RECOVERY_INVALID') throw new SupportError(401, 'Проверьте код. Код действует семь дней.', code)
      if (response.status === 429) throw new SupportError(429, 'Слишком много запросов. Попробуйте через минуту.')
      if (response.status === 404) throw new SupportError(404, 'Обращение не найдено или недоступно.')
      if (response.status === 409) throw new SupportError(409, 'Обращение закрыто или уже изменилось. Обновите переписку.')
      throw new SupportError(502, 'Поддержка временно недоступна. Попробуйте позже.')
    }
    return data
  }
  function readCookie(request) {
    const value = request.headers.get('Cookie')?.split(/;\s*/).find(item => item.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
    return value && tokenPattern.test(value) ? value : null
  }
  function setCookie(response, token, clear = false) {
    response.headers.set('Set-Cookie', `${cookieName}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax${clear ? '; Max-Age=0' : ''}`)
    return response
  }
  async function limit(env, settings, category, principal, maximum) {
    if (!env.DB) throw new SupportError(503, 'Поддержка временно недоступна.')
    const key = await crypto.subtle.importKey('raw', encoder.encode(settings.key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const hash = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode('rusal-support:' + category + ':' + principal)))
    const client = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
    const now = Date.now()
    const [, result] = await env.DB.batch([
      env.DB.prepare('DELETE FROM support_bridge_rate WHERE expires <= ?').bind(now),
      env.DB.prepare(`INSERT INTO support_bridge_rate (client, attempts, expires) VALUES (?, 1, ?)
        ON CONFLICT(client) DO UPDATE SET attempts = attempts + 1 WHERE attempts < ?`).bind(client, now + 60_000, maximum),
    ])
    if (!result.meta.changes) throw new SupportError(429, 'Слишком много запросов. Попробуйте через минуту.')
  }
  async function current(request, settings) {
    const token = readCookie(request)
    if (!token) throw new SupportError(401, 'Укажите имя, чтобы обратиться в поддержку.', 'SUPPORT_SESSION_REQUIRED')
    return session(await platform(settings, '/sessions/resume', undefined, { token }))
  }
  async function proof(request, env) {
    try {
      const settings = configuration(env)
      const challenge = new URL(request.url).searchParams.get('challenge') || ''
      if (!/^[A-Za-z0-9_-]{8,128}$/.test(challenge)) throw new SupportError(400, 'Некорректный challenge.')
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(settings.key)))
      const signingKey = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
      const key = await crypto.subtle.importKey('raw', encoder.encode(signingKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
      const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(challenge + '\n' + settings.origin)))
      return json({ protocol: 'support-websites', version: '1.0', origin: settings.origin, challenge,
        capabilities: ['identity', 'tickets', 'messages', 'polling', 'guest-recovery'], proof: Array.from(signature, byte => byte.toString(16).padStart(2, '0')).join('') })
    } catch (error) { return failure(error) }
  }
  async function handle(request, env) {
    try {
      const url = new URL(request.url)
      const action = url.pathname.slice('/support-api/'.length)
      const write = request.method === 'POST'
      if (!write && request.method !== 'GET') throw new SupportError(405, 'Метод не поддерживается.')
      const origin = request.headers.get('Origin')
      if ((write && !origin) || (origin && origin !== url.origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site') {
        throw new SupportError(403, 'Запрос с другого сайта отклонён.')
      }
      const match = action.match(/^tickets\/([1-9]\d{0,14})\/messages$/)
      const sessionAction = /^session(?:\/(?:logout|forget|recover|recovery-code))?$/.test(action)
      if (action !== 'tickets' && !match && !sessionAction) throw new SupportError(404, 'Маршрут не найден.')
      if (!write && sessionAction && action !== 'session') throw new SupportError(405, 'Метод не поддерживается.')
      const settings = configuration(env)
      if (write && action === 'session/logout') return setCookie(json({ ok: true }), '', true)
      await limit(env, settings, 'global', 'all', 1200)
      if (write && ['session', 'session/recover'].includes(action)) {
        await limit(env, settings, 'start', request.headers.get('CF-Connecting-IP') || 'unknown', 30)
        const data = await input(request, action === 'session' ? ['name', 'email'] : ['recoveryCode'])
        let value
        if (action === 'session') {
          value = await platform(settings, '/sessions', readCookie(request),
            { kind: 'guest', name: requiredText(data.name, 120), email: contactEmail(data.email) })
        } else {
          const recoveryCode = typeof data.recoveryCode === 'string' ? data.recoveryCode.trim().toUpperCase() : ''
          if (!recoveryPattern.test(recoveryCode)) throw new SupportError(400, 'Введите четыре символа кода.')
          value = await platform(settings, '/sessions/recover', undefined, { recoveryCode })
        }
        const active = session(value)
        return setCookie(json({ visitor: active.visitor }), active.token)
      }
      const active = await current(request, settings)
      await limit(env, settings, 'session', active.token, 120)
      const respond = (data, status = 200) => setCookie(json(data, status), active.token)
      if (action === 'session') return respond({ visitor: active.visitor })
      if (action === 'session/recovery-code') {
        await input(request, [])
        const code = await platform(settings, '/sessions/recovery-code', active.token, {})
        if (!object(code) || typeof code.recoveryCode !== 'string' || !recoveryPattern.test(code.recoveryCode) ||
            typeof code.expiresAt !== 'string' || !Number.isFinite(Date.parse(code.expiresAt))) return invalid()
        return respond({ recoveryCode: code.recoveryCode, expiresAt: code.expiresAt })
      }
      if (action === 'session/forget') {
        await input(request, [])
        await platform(settings, '/sessions/revoke', active.token, {})
        return setCookie(json({ ok: true }), '', true)
      }
      if (action === 'tickets' && !write) {
        const before = cursor(url, 'before')
        const size = cursor(url, 'limit') || '30'
        if (Number(size) > 100) throw new SupportError(400, 'Некорректный размер страницы переписки.')
        const query = new URLSearchParams({ limit: size })
        if (before) query.set('before', before)
        return respond(page(await platform(settings, '/tickets?' + query, active.token)))
      }
      if (action === 'tickets') {
        const data = await input(request, ['subject', 'body', 'clientRequestId', 'contactEmail'])
        const payload = { subject: requiredText(data.subject, 160), body: requiredText(data.body, 4000), clientRequestId: requestId(data.clientRequestId) }
        if (!subjects.has(payload.subject)) throw new SupportError(400, 'Выберите тему обращения из списка.')
        if (data.contactEmail !== undefined && data.contactEmail !== '') {
          payload.contactEmail = contactEmail(data.contactEmail)
        }
        const result = await platform(settings, '/tickets', active.token, payload)
        if (!Array.isArray(result?.messages) || result.messages.length > 100) return invalid()
        return respond({ ticket: ticket(result.ticket), messages: result.messages.map(message) }, 201)
      }
      const resource = '/tickets/' + match[1] + '/messages'
      if (!write) {
        const after = cursor(url, 'after', 0) || '0'
        return respond(page(await platform(settings, resource + '?limit=100&after=' + after, active.token), true))
      }
      const data = await input(request, ['body', 'clientMessageId'])
      const result = await platform(settings, resource, active.token, { body: requiredText(data.body, 4000), clientMessageId: requestId(data.clientMessageId) })
      return respond({ message: message(result?.message) }, 201)
    } catch (error) { return failure(error) }
  }
  // Called only after the application's administrator session has been checked.
  async function inbox(request, env) {
    try {
      const settings = configuration(env)
      const url = new URL(request.url)
      const status = url.searchParams.get('status')
      if (status !== null && !statuses.has(status)) throw new SupportError(400, 'Некорректный статус обращения.')
      const before = cursor(url, 'before')
      const query = new URLSearchParams({ limit: '30' })
      if (before) query.set('before', before)
      if (status) query.set('status', status)
      const value = await platform(settings, '/site/tickets?' + query)
      const result = page(value)
      result.tickets = result.tickets.map((item, index) => {
        const source = value.tickets[index]
        if (!text(source.visitorName, 0, 120)) return invalid()
        return { ...item, visitorName: source.visitorName }
      })
      return json({ ...result, portalUrl: settings.base.replace(/\/api\/v1$/, '/support') })
    } catch (error) { return failure(error) }
  }
  return { handle, proof, inbox, widgetOrigin }
}
