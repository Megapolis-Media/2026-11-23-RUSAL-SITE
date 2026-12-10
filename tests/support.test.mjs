import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { readFile } from 'node:fs/promises'
import { createSupportBridge } from '../server/support.mjs'
import { createWorker } from '../server/worker.mjs'

const testKey = 'test_support_key_for_local_checks_only_123456'
const site = 'https://rusal.test'
async function fixture(t) {
  const database = new DatabaseSync(':memory:')
  t.after(() => database.close())
  for (const tag of ['0000_initial', '0001_chat_moderation', '0002_admin_sessions', '0003_support_bridge']) {
    database.exec(await readFile(new URL('../drizzle/' + tag + '.sql', import.meta.url), 'utf8'))
  }
  function statement(sql, values = []) {
    const prepared = database.prepare(sql)
    return { bind: (...params) => statement(sql, params), first: async () => prepared.get(...values) ?? null,
      all: async () => ({ results: prepared.all(...values) }), run: async () => ({ meta: prepared.run(...values) }) }
  }
  const env = { RUSAL_SUPPORT_API_KEY: testKey, RUSAL_SUPPORT_SITE_ORIGIN: site, ADMIN_TOKEN: 'test-admin-password',
    DB: { prepare: statement, async batch(statements) {
      database.exec('BEGIN')
      try { const result = await Promise.all(statements.map(s => s.run())); database.exec('COMMIT'); return result }
      catch (error) { database.exec('ROLLBACK'); throw error }
    } } }
  const calls = [], visitors = new Map(), tickets = [], messages = [], requestIds = new Map(), messageIds = new Map(), recoveries = new Map()
  let override
  const publicTicket = ({ id, ticketId, subject, status, createdAt, closedAt = null }) =>
    ({ id, ticketId, subject, status, createdAt, closedAt, privateNote: 'must not escape' })
  const reply = (data, status = 200) => Response.json(data, { status })
  const upstream = async (target, options) => {
    const url = new URL(target)
    const headers = new Headers(options.headers)
    const body = options.body ? JSON.parse(options.body) : undefined
    calls.push({ path: url.pathname, url, options, headers, body })
    if (override) return override(target, options)
    assert.equal(headers.get('Authorization'), 'Bearer ' + testKey)
    assert.equal(headers.get('X-Support-Origin'), env.RUSAL_SUPPORT_SITE_ORIGIN)
    assert.equal(options.redirect, 'error')
    const path = url.pathname.replace('/websites/api/v1', '')
    const token = headers.get('X-Support-Session')
    if (path === '/sessions') {
      if (token && !visitors.has(token)) return reply({ code: 'SESSION_INVALID' }, 401)
      const activeToken = token || 'guest_' + crypto.randomUUID().replaceAll('-', '')
      const visitor = visitors.get(token) || { id: visitors.size + 1, kind: 'guest' }
      assert.equal(body.kind, 'guest')
      Object.assign(visitor, { name: body.name, email: body.email })
      visitors.set(activeToken, visitor)
      return reply({ visitorToken: activeToken, visitor, privateToken: 'must not escape' })
    }
    if (path === '/sessions/resume') {
      const visitor = visitors.get(body.token)
      return visitor ? reply({ visitorToken: body.token, visitor }) : reply({ code: 'SESSION_INVALID' }, 401)
    }
    if (path === '/sessions/recover') {
      const visitor = recoveries.get(body.recoveryCode)
      if (!visitor) return reply({ code: 'RECOVERY_INVALID' }, 401)
      const next = 'guest_' + crypto.randomUUID().replaceAll('-', '')
      visitors.set(next, visitor)
      return reply({ visitorToken: next, visitor })
    }
    if (path === '/site/tickets') return reply({ tickets: tickets.map(ticket => ({ ...publicTicket(ticket), visitorName: 'Тестовый посетитель' })), hasMore: false, nextCursor: null })
    if (!visitors.has(token)) return reply({ code: 'SESSION_INVALID' }, 401)
    const visitor = visitors.get(token)
    if (path === '/sessions/recovery-code') {
      recoveries.set('AB2D', visitor)
      return reply({ recoveryCode: 'AB2D', expiresAt: '2026-12-17T17:02:00.000Z', visitorToken: token })
    }
    if (path === '/sessions/revoke') {
      for (const [key, owner] of visitors) if (owner === visitor) visitors.delete(key)
      for (const [key, owner] of recoveries) if (owner === visitor) recoveries.delete(key)
      return reply({ ok: true })
    }
    if (path === '/tickets' && options.method === 'GET') return reply({ tickets: tickets.filter(t => t.visitorId === visitor.id).map(publicTicket), hasMore: false, nextCursor: null })
    if (path === '/tickets') {
      const requestId = visitor.id + ':' + body.clientRequestId
      let ticket = requestIds.get(requestId)
      if (!ticket) {
        ticket = { id: tickets.length + 1, ticketId: 'TEST-' + (tickets.length + 1), subject: body.subject, status: 'NEW', visitorId: visitor.id, createdAt: new Date().toISOString() }
        tickets.push(ticket)
        requestIds.set(requestId, ticket)
        messages.push({ id: messages.length + 1, ticket: ticket.id, thread: 'client', authorType: 'visitor', authorName: visitors.get(token).name, body: body.body, createdAt: new Date().toISOString() })
      }
      return reply({ ticket: publicTicket(ticket), messages: messages.filter(m => m.ticket === ticket.id), privateEscalation: 'must not escape' }, 201)
    }
    const match = path.match(/^\/tickets\/(\d+)\/messages$/)
    const ticket = match && tickets.find(t => t.id === Number(match[1]) && t.visitorId === visitor.id)
    if (!ticket) return reply({ error: 'Forbidden' }, 404)
    if (options.method === 'GET') {
      const items = messages.filter(m => m.ticket === ticket.id && m.id > Number(url.searchParams.get('after')))
      return reply({ ticket: publicTicket(ticket), messages: items, hasMore: false, nextCursor: items.at(-1)?.id || Number(url.searchParams.get('after')) })
    }
    if (ticket.status === 'CLOSED') return reply({ error: 'Closed' }, 409)
    const messageId = visitor.id + ':' + ticket.id + ':' + body.clientMessageId
    let message = messageIds.get(messageId)
    if (!message) {
      message = { id: messages.length + 1, ticket: ticket.id, thread: 'client', authorType: 'visitor', authorName: visitors.get(token).name, body: body.body, createdAt: new Date().toISOString() }
      messages.push(message)
      messageIds.set(messageId, message)
    }
    return reply({ message }, 201)
  }
  const bridge = createSupportBridge(upstream)
  const request = (path, body, cookie, extraHeaders = {}) => bridge.handle(new Request(site + '/support-api/' + path, {
    method: body === undefined ? 'GET' : 'POST', headers: { ...(body === undefined ? {} : { Origin: site, 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), env)
  const guest = async (name = 'Тестовый посетитель') => {
    const response = await request('session', { name, email: 'fixture@example.test' })
    assert.equal(response.status, 200)
    return response.headers.get('Set-Cookie').split(';')[0]
  }
  return { database, env, bridge, request, guest, calls, visitors, tickets, messages, override: handler => { override = handler } }
}

test('bridge proof matches the existing platform contract and uses configured origin', async t => {
  const f = await fixture(t)
  f.env.RUSAL_SUPPORT_SITE_ORIGIN = 'https://future.example'
  const challenge = 'test_challenge_123'
  const response = await f.bridge.proof(new Request('https://untrusted.test/.well-known/support-bridge.json?challenge=' + challenge), f.env)
  assert.equal(response.status, 200)
  const data = await response.json()
  const hash = createHash('sha256').update(testKey).digest('hex')
  assert.equal(data.proof, createHmac('sha256', hash).update(challenge + '\nhttps://future.example').digest('hex'))
  assert.equal(data.origin, 'https://future.example')
  assert.equal(data.protocol, 'support-websites')
  assert.equal(data.version, '1.0')
  assert.ok(!JSON.stringify(data).includes(testKey))
  assert.equal((await f.bridge.proof(new Request(site + '/?challenge=short'), f.env)).status, 400)
})

test('missing configuration is unavailable and HTTP is allowed only for explicit loopback tests', async t => {
  const f = await fixture(t)
  f.env.RUSAL_SUPPORT_API_URL = 'http://example.test/api/v1'
  assert.equal((await f.request('session')).status, 503)
  f.env.RUSAL_SUPPORT_LOCAL_TEST = '1'
  assert.equal((await f.request('session')).status, 503)
  f.env.RUSAL_SUPPORT_API_URL = 'http://127.0.0.1/api/v1'
  assert.equal((await f.request('session')).status, 401)
  delete f.env.RUSAL_SUPPORT_API_KEY
  assert.equal((await f.request('session')).status, 503)
})

test('guest credentials stay in a secure session cookie and response projections hide secrets', async t => {
  const f = await fixture(t)
  const response = await f.request('session', { name: '  Проверка  ', email: '  test@example.test ' })
  assert.equal(response.status, 200)
  const cookie = response.headers.get('Set-Cookie')
  for (const flag of ['__Host-rusal-support=', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) assert.ok(cookie.includes(flag))
  assert.ok(!cookie.includes('Max-Age') && !cookie.includes('Expires'))
  const data = await response.json()
  assert.deepEqual(Object.keys(data), ['visitor'])
  assert.deepEqual(Object.keys(data.visitor).sort(), ['email', 'id', 'kind', 'name'])
  assert.equal(data.visitor.name, 'Проверка')
  assert.equal(data.visitor.email, 'test@example.test')
  const credential = cookie.split(';')[0]
  assert.equal((await f.request('session', undefined, credential)).status, 200)
  assert.equal(f.calls.at(-1).path.endsWith('/sessions/resume'), true)
  const updated = await (await f.request('session', { name: 'Проверка', email: 'updated@example.test' }, credential)).json()
  assert.equal(updated.visitor.id, data.visitor.id)
  assert.equal(updated.visitor.email, 'updated@example.test')
  assert.equal(f.calls.at(-1).headers.get('X-Support-Session'), credential.split('=')[1])
  assert.equal(f.calls.at(-1).body.email, 'updated@example.test')
})

test('visitors can create tickets and messages idempotently; another visitor cannot read them', async t => {
  const f = await fixture(t)
  const first = await f.guest('Первый')
  const second = await f.guest('Второй')
  const body = { subject: 'Технический вопрос', body: 'Тестовое обращение', clientRequestId: crypto.randomUUID(), contactEmail: 'test@example.test' }
  const created = await f.request('tickets', body, first)
  assert.equal(created.status, 201)
  const data = await created.json()
  assert.deepEqual(Object.keys(data), ['ticket', 'messages'])
  assert.equal(data.ticket.createdAt, f.tickets[0].createdAt)
  assert.equal(data.ticket.closedAt, null)
  assert.equal(data.messages[0].body, body.body)
  assert.ok(!JSON.stringify(data).includes('must not escape'))
  assert.equal((await f.request('tickets', body, first)).status, 201)
  assert.equal(f.tickets.length, 1)
  assert.equal(f.calls.find(c => c.path.endsWith('/tickets') && c.body)?.body.contactEmail, 'test@example.test')
  assert.equal((await (await f.request('tickets', undefined, second)).json()).tickets.length, 0)
  assert.equal((await f.request('tickets/1/messages', undefined, second)).status, 404)
  const message = { body: 'Уточнение', clientMessageId: crypto.randomUUID() }
  assert.equal((await f.request('tickets/1/messages', message, first)).status, 201)
  assert.equal((await f.request('tickets/1/messages', message, first)).status, 201)
  assert.equal(f.messages.length, 2)
  f.messages.push({ id: 3, ticket: 1, thread: 'client', authorType: 'operator', authorName: 'Оператор', body: 'Тестовый ответ', createdAt: new Date().toISOString() })
  const history = await (await f.request('tickets/1/messages?after=2', undefined, first)).json()
  assert.equal(history.messages.length, 1)
  assert.equal(history.messages[0].body, 'Тестовый ответ')
  assert.equal('ticket' in history.messages[0], false)
  f.tickets[0].status = 'CLOSED'
  assert.equal((await f.request('tickets/1/messages', { ...message, clientMessageId: crypto.randomUUID() }, first)).status, 409)
})

test('CSRF, identity spoofing, invalid pagination and oversized input are rejected', async t => {
  const f = await fixture(t)
  assert.equal((await f.request('session', { name: 'Тест' }, null, { Origin: 'https://other.test' })).status, 403)
  assert.equal((await f.bridge.handle(new Request(site + '/support-api/session', { method: 'POST', body: '{}' }), f.env)).status, 403)
  assert.equal((await f.request('session', { name: 'Тест', kind: 'account', externalUserId: 'someone' })).status, 400)
  const cookie = await f.guest()
  assert.equal((await f.request('session', { name: 'Тест', email: 'invalid' })).status, 400)
  assert.equal((await f.request('tickets', { subject: 'Произвольная тема', body: 'Тест', clientRequestId: crypto.randomUUID() }, cookie)).status, 400)
  assert.equal((await f.request('tickets?before=-1', undefined, cookie)).status, 400)
  assert.equal((await f.request('tickets?limit=101', undefined, cookie)).status, 400)
  assert.equal((await f.request('tickets/1/messages?after=NaN', undefined, cookie)).status, 400)
  assert.equal((await f.request('tickets', { subject: 'x', body: 'x', clientRequestId: 'not-a-uuid' }, cookie)).status, 400)
  assert.equal((await f.request('tickets', { subject: 'x', body: 'x'.repeat(25000), clientRequestId: crypto.randomUUID() }, cookie)).status, 413)
  assert.equal((await f.request('unknown')).status, 404)
})

test('start rate limit is enforced in SQLite and stores no raw network identifier', async t => {
  const f = await fixture(t)
  const data = { name: 'Тест', email: 'fixture@example.test' }
  for (let i = 0; i < 30; i++) assert.equal((await f.request('session', data, null, { 'CF-Connecting-IP': '192.0.2.1' })).status, 200)
  const response = await f.request('session', data, null, { 'CF-Connecting-IP': '192.0.2.1' })
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('Retry-After'), '60')
  const rows = f.database.prepare('SELECT client FROM support_bridge_rate').all()
  assert.ok(rows.every(row => /^[a-f0-9]{64}$/.test(row.client)))
})

test('key errors preserve the visitor cookie; invalid visitor sessions clear it', async t => {
  const f = await fixture(t)
  const cookie = await f.guest()
  f.override(() => Response.json({ code: 'INTEGRATION_UNAUTHORIZED', details: testKey }, { status: 401 }))
  const response = await f.request('tickets', undefined, cookie)
  assert.equal(response.status, 502)
  assert.equal(response.headers.get('Set-Cookie'), null)
  assert.ok(!(await response.text()).includes(testKey))
  f.override(() => Response.json({ code: 'SESSION_INVALID' }, { status: 401 }))
  const invalid = await f.request('tickets', undefined, cookie)
  assert.equal(invalid.status, 401)
  assert.ok(invalid.headers.get('Set-Cookie').includes('Max-Age=0'))
})

test('upstream redirects, excess response size and internal messages cannot leak', async t => {
  const f = await fixture(t)
  const cookie = await f.guest()
  f.override(() => new Response(null, { status: 302, headers: { Location: 'https://other.test' } }))
  assert.equal((await f.request('tickets', undefined, cookie)).status, 502)
  f.override(() => new Response('x'.repeat(1024 * 1024 + 1)))
  assert.equal((await f.request('tickets', undefined, cookie)).status, 502)
  f.override(() => { throw Error('private upstream token ' + testKey) })
  const failed = await f.request('tickets', undefined, cookie)
  assert.equal(failed.status, 502)
  assert.ok(!(await failed.text()).includes(testKey))
  let count = 0
  f.override(() => ++count === 1 ? Response.json({ visitorToken: cookie.split('=')[1], visitor: { id: 1, kind: 'guest', name: 'Тест' } }) :
    Response.json({ ticket: { id: 1, ticketId: 'TEST-1', subject: 'Тест', status: 'NEW' }, messages: [{ id: 1, thread: 'internal', authorType: 'operator', authorName: 'Тест', body: 'private', createdAt: new Date().toISOString() }], hasMore: false, nextCursor: 1 }))
  const internal = await f.request('tickets/1/messages', undefined, cookie)
  assert.equal(internal.status, 502)
  assert.ok(!(await internal.text()).includes('private'))
})

test('logout is local, recovery restores a guest and forgetting revokes the session', async t => {
  const f = await fixture(t)
  const cookie = await f.guest()
  await f.request('tickets', { subject: 'Общий вопрос', body: 'Первое обращение', clientRequestId: crypto.randomUUID() }, cookie)
  const code = await (await f.request('session/recovery-code', {}, cookie)).json()
  assert.deepEqual(code, { recoveryCode: 'AB2D', expiresAt: '2026-12-17T17:02:00.000Z' })
  assert.ok(f.calls.at(-1).path.endsWith('/sessions/recovery-code'))
  const logout = await f.request('session/logout', {}, cookie)
  assert.equal(logout.status, 200)
  assert.ok(logout.headers.get('Set-Cookie').includes('Max-Age=0'))
  assert.equal((await f.request('session/recover', { recoveryCode: cookie.split('=')[1] })).status, 400)
  const restored = await f.request('session/recover', { recoveryCode: code.recoveryCode.toLowerCase() })
  assert.equal(restored.status, 200)
  assert.ok(f.calls.at(-1).path.endsWith('/sessions/recover'))
  assert.deepEqual(f.calls.at(-1).body, { recoveryCode: 'AB2D' })
  const renewed = restored.headers.get('Set-Cookie').split(';')[0]
  assert.notEqual(renewed, cookie)
  assert.equal((await (await f.request('tickets/1/messages', undefined, renewed)).json()).messages[0].body, 'Первое обращение')
  assert.equal((await f.request('session/forget', {}, cookie)).status, 200)
  const invalid = await f.request('session/recover', { recoveryCode: code.recoveryCode }, cookie)
  assert.equal(invalid.status, 401)
  assert.equal(invalid.headers.get('Set-Cookie'), null)
})

test('the central inbox is protected by the existing admin session', async t => {
  const f = await fixture(t)
  const worker = createWorker(async () => null, f.bridge)
  const call = (path, options = {}) => worker.fetch(new Request(site + path, options), f.env)
  assert.equal((await call('/api/admin/support/central')).status, 401)
  assert.equal(f.calls.length, 0)
  const login = await call('/api/admin/login', { method: 'POST', headers: { Authorization: 'Bearer test-admin-password' } })
  assert.equal(login.status, 200)
  const token = (await login.json()).token
  const response = await call('/api/admin/support/central', { headers: { Authorization: 'Bearer ' + token } })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { tickets: [], nextCursor: null, hasMore: false, portalUrl: 'https://help.megapolis.media/websites/support' })
})
