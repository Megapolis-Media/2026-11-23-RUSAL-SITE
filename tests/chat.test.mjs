import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFile } from 'node:fs/promises'
import { createWorker } from '../server/worker.mjs'
import { entryFor } from '../server/assets.mjs'

async function fixture(t) {
  const database = new DatabaseSync(':memory:')
  t.after(() => database.close())
  for (const migration of ['0000_initial', '0001_chat_moderation', '0002_admin_sessions']) {
    database.exec(await readFile(new URL('../drizzle/' + migration + '.sql', import.meta.url), 'utf8'))
  }
  function statement(sql, values = []) {
    const prepared = database.prepare(sql)
    return {
      bind: (...params) => statement(sql, params),
      first: async () => prepared.get(...values) ?? null,
      all: async () => ({ results: prepared.all(...values) }),
      run: async () => ({ meta: prepared.run(...values) }),
    }
  }
  const env = {
    ADMIN_TOKEN: 'test-admin-password', RATE_SALT: 'test-salt',
    DB: {
      prepare: statement,
      async batch(statements) {
        database.exec('BEGIN')
        try {
          const results = await Promise.all(statements.map(item => item.run()))
          database.exec('COMMIT')
          return results
        } catch (error) {
          database.exec('ROLLBACK')
          throw error
        }
      },
    },
  }
  const worker = createWorker(async (path, method, headers) => {
    const entry = entryFor(path)
    if (!entry) return null
    try { return new Response(method === 'HEAD' ? null : await readFile(new URL('../public' + entry, import.meta.url)), { headers }) }
    catch (error) { if (error.code === 'ENOENT') return null; throw error }
  })
  const request = (path, options = {}, origin = 'https://rusal.test') => worker.fetch(new Request(origin + path, options), env)
  const submit = (id = crypto.randomUUID()) => request('/api/chat', {
    method: 'POST', body: new URLSearchParams({ id, first: 'Иван', last: 'Тестов', company: 'Тест', message: 'С праздником!' }),
  })
  return { database, env, request, submit }
}

test('chat is available without publishing a policy, including with obsolete settings', async t => {
  const { database, request } = await fixture(t)
  database.prepare('INSERT INTO settings (name, value) VALUES (?, ?)').run('chat_consent', 'obsolete value')
  const response = await request('/api/config')
  assert.equal(response.status, 200)
  const config = await response.json()
  assert.equal(config.chatOpen, true)
  for (const name of ['consentVersion', 'policyUrl', 'storedConsent', 'legacyPolicyUrl']) assert.equal(name in config, false)
})

test('messages can be sent without consent fields and retried without duplicates', async t => {
  const { database, request, submit } = await fixture(t)
  const id = crypto.randomUUID()
  assert.equal((await submit(id)).status, 201)
  assert.equal((await submit(id)).status, 200)
  const messages = (await (await request('/api/chat')).json()).messages
  assert.equal(messages.length, 1)
  assert.equal(messages[0].message, 'С праздником!')
  assert.equal(database.prepare('SELECT consent_version FROM messages WHERE id = ?').get(id).consent_version, '')
})

test('server and administrator can still close chat', async t => {
  const { database, env, request, submit } = await fixture(t)
  env.CHAT_ENABLED = 'false'
  assert.equal((await (await request('/api/config')).json()).chatOpen, false)
  assert.equal((await submit()).status, 403)
  delete env.CHAT_ENABLED
  database.prepare('INSERT INTO settings (name, value) VALUES (?, ?)').run('chat', 'closed')
  assert.equal((await (await request('/api/config')).json()).chatOpen, false)
  assert.equal((await submit()).status, 403)
})

test('message validation and cross-site request protection remain active', async t => {
  const { request } = await fixture(t)
  assert.equal((await request('/api/chat', { method: 'POST', body: new URLSearchParams({ id: crypto.randomUUID() }) })).status, 400)
  assert.equal((await request('/api/chat', { method: 'POST', headers: { Origin: 'https://other.test' }, body: new URLSearchParams() })).status, 403)
})

test('removed policy pages and public API return 404', async t => {
  const { request } = await fixture(t)
  for (const path of ['/chat-policy', '/chat-policy/', '/chat-policy.html', '/chat-policy.js', '/chat-consent', '/chat-consent/', '/chat-consent.html', '/api/chat-policy']) {
    assert.equal((await request(path)).status, 404, path)
  }
})

test('only an authenticated admin can save Metrika, and only the public origin receives enabled settings', async t => {
  const { database, request } = await fixture(t)
  const site = 'https://rusal.knzteam.ru'
  const settings = { id: '12345678', enabled: 'true', webvisor: 'true' }
  const save = (fields, headers) => request('/api/admin/metrika', { method: 'POST', headers, body: new URLSearchParams(fields) })
  const publicConfig = async origin => (await (await request('/api/config', {}, origin)).json()).metrika
  assert.equal(await publicConfig(site), null)
  assert.equal((await save(settings)).status, 401)

  const login = await request('/api/admin/login', { method: 'POST', headers: { Authorization: 'Bearer test-admin-password' } })
  const { token } = await login.json()
  const headers = { Authorization: 'Bearer ' + token }
  assert.equal((await save(settings, { ...headers, Origin: 'https://other.test' })).status, 403)
  assert.equal((await save({ ...settings, id: '0' }, headers)).status, 400)
  assert.equal((await save(settings, headers)).status, 200)
  assert.deepEqual(await publicConfig(site), { id: '12345678', webvisor: true, origin: site })
  assert.equal(await publicConfig('http://127.0.0.1:3000'), null)
  assert.equal(await publicConfig('https://rusal.test'), null)

  assert.equal((await save({ ...settings, id: '', enabled: 'true' }, headers)).status, 400)
  assert.equal((await save({ ...settings, id: 'other' }, headers)).status, 400)
  assert.equal((await save({ ...settings, enabled: 'false' }, headers)).status, 200)
  assert.equal(await publicConfig(site), null)
  const stored = JSON.parse(database.prepare("SELECT value FROM settings WHERE name = 'metrika'").get().value)
  assert.deepEqual(stored, { id: '12345678', enabled: false, webvisor: true })
  const state = await (await request('/api/admin/state', { headers })).json()
  assert.deepEqual(state.metrika, stored)
})

test('admin diagnostic allows the official tag but blocks analytics network traffic', async t => {
  const { request } = await fixture(t)
  const csp = async (path, origin) => (await request(path, {}, origin)).headers.get('Content-Security-Policy')
  assert.match(await csp('/metrika-probe.html'), /script-src 'self' https:\/\/mc\.yandex\.ru\/metrika\/tag\.js;/)
  assert.match(await csp('/metrika-probe.html'), /connect-src 'none'; img-src 'none';.*sandbox allow-scripts$/)
  assert.doesNotMatch(await csp('/admin', 'https://rusal.knzteam.ru'), /mc\.yandex\.ru/)
  assert.doesNotMatch(await csp('/index.html', 'http://127.0.0.1:3000'), /mc\.yandex\.ru/)
  assert.match(await csp('/index.html', 'https://rusal.knzteam.ru'), /https:\/\/mc\.yandex\.ru\/metrika\//)
})

test('admin session, chat settings and moderation work without the policy editor', async t => {
  const { request, submit } = await fixture(t)
  const id = crypto.randomUUID()
  assert.equal((await submit(id)).status, 201)
  const login = await request('/api/admin/login', { method: 'POST', headers: { Authorization: 'Bearer test-admin-password' } })
  assert.equal(login.status, 200)
  const { token } = await login.json()
  const headers = { Authorization: 'Bearer ' + token }
  const state = await (await request('/api/admin/state', { headers })).json()
  assert.equal(state.chatOpen, true)
  assert.equal(state.messages.length, 1)
  for (const method of ['GET', 'POST']) {
    assert.equal((await request('/api/admin/chat-consent', { method, headers })).status, 404)
  }
  assert.equal((await request('/api/admin/chat/' + id, { method: 'PATCH', headers, body: new URLSearchParams({ visibility: 'hidden' }) })).status, 200)
  assert.equal((await (await request('/api/chat')).json()).messages.length, 0)
  assert.equal((await request('/api/admin/chat/' + id, { method: 'PATCH', headers, body: new URLSearchParams({ visibility: 'active' }) })).status, 200)
  assert.equal((await (await request('/api/chat')).json()).messages.length, 1)
})

test('administrator can hide the footer support link persistently and restore it without touching chat', async t => {
  const { database, request } = await fixture(t)
  assert.equal((await (await request('/api/config')).json()).supportEnabled, true)
  const login = await request('/api/admin/login', { method: 'POST', headers: { Authorization: 'Bearer test-admin-password' } })
  const { token } = await login.json()
  const headers = { Authorization: 'Bearer ' + token }
  for (const enabled of [false, true]) {
    const saved = await request('/api/admin/support-settings', { method: 'POST', headers, body: new URLSearchParams({ enabled: String(enabled) }) })
    assert.equal(saved.status, 200)
    assert.equal(database.prepare("SELECT value FROM settings WHERE name = 'support'").get().value, enabled ? 'open' : 'closed')
    const state = await (await request('/api/admin/state', { headers })).json()
    assert.equal(state.supportEnabled, enabled)
    const publicConfig = await (await request('/api/config')).json()
    assert.equal(publicConfig.supportEnabled, enabled)
    assert.equal(publicConfig.chatOpen, true)
    for (const path of ['/', '/index.html']) {
      const html = await (await request(path)).text()
      const links = html.match(/<a\b[^>]*\bdata-support-open\b[^>]*>/g)
      assert.equal(links.length, 1)
      for (const link of links) assert.equal(/\bhidden\b/.test(link), !enabled)
    }
  }
})

test('support visibility rejects unauthorized, cross-site and malformed changes', async t => {
  const { request } = await fixture(t)
  const send = (headers, enabled) => request('/api/admin/support-settings', { method: 'POST', headers, body: new URLSearchParams({ enabled }) })
  assert.equal((await send({}, 'false')).status, 401)
  const login = await request('/api/admin/login', { method: 'POST', headers: { Authorization: 'Bearer test-admin-password' } })
  const { token } = await login.json()
  const headers = { Authorization: 'Bearer ' + token }
  assert.equal((await send({ ...headers, Origin: 'https://other.example' }, 'false')).status, 403)
  assert.equal((await send(headers, 'maybe')).status, 400)
  assert.equal((await (await request('/api/config')).json()).supportEnabled, true)
})
