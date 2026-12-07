import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createWorker } from '../server/worker.mjs'
import { entryFor } from '../server/assets.mjs'
import { supportPortalUrl, isSupportHost } from '../public/support-location.js'
import { initSupport } from '../public/support.js'
import { createAdminSupport } from '../public/admin-support.js'

const portalOrigin = new URL(supportPortalUrl).origin
const worker = createWorker(async (path, method, headers) => {
  const entry = entryFor(path)
  if (!entry) return null
  try { return new Response(method === 'HEAD' ? null : await readFile(new URL('../public' + entry, import.meta.url)), { headers }) }
  catch { return null }
})

test('internal copies use the hosted portal without touching local support or credentials', () => {
  const previous = globalThis.window
  try {
    // No document, backend, key, storage or fetch is available on this copy.
    for (const origin of ['http://10.20.30.40', 'https://radio.company.local', 'http://localhost:3000', 'https://other.example']) {
      globalThis.window = { location: { origin } }
      assert.equal(initSupport(), undefined)
      assert.equal(isSupportHost(origin), false)
    }
    assert.equal(isSupportHost(portalOrigin), true)
    for (const origin of ['http://rusal.knzteam.ru', 'https://rusal.knzteam.ru.evil.example', 'https://rusal.knzteam.ru:444']) {
      assert.equal(isSupportHost(origin), false)
    }
  } finally { globalThis.window = previous }
})

test('support links work without JavaScript and keep the internal address private', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8')
  const links = html.match(/<a\b[^>]*\bdata-support-open\b[^>]*>/g)
  assert.equal(links.length, 2)
  for (const link of links) {
    assert.ok(link.includes(`href="${supportPortalUrl}"`))
    assert.ok(link.includes('target="_blank"'))
    assert.ok(link.includes('rel="noopener noreferrer"'))
  }
})

test('unconfigured internal support URLs redirect to a fixed public destination without query disclosure', async () => {
  for (const path of ['/support', '/support/', '/support.html']) {
    for (const origin of ['http://10.20.30.40', 'https://radio.company.local', 'https://other.example']) {
      const response = await worker.fetch(new Request(origin + path + '?next=https://evil.example&name=Private'), {})
      assert.equal(response.status, 302)
      assert.equal(response.headers.get('Location'), supportPortalUrl)
      assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer')
      assert.equal(response.headers.get('Cache-Control'), 'no-store')
      assert.equal(response.headers.get('Set-Cookie'), null)
    }
  }
})

test('public portal loads its own assets without a broadcast player and prevents framing', async () => {
  const response = await worker.fetch(new Request(supportPortalUrl), {})
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('X-Frame-Options'), 'DENY')
  assert.ok(response.headers.get('Content-Security-Policy').includes("frame-ancestors 'none'"))
  const html = await response.text()
  assert.ok(html.includes('id="support-start"'))
  assert.ok(html.includes('id="support-message-form"'))
  assert.doesNotMatch(html, /<iframe|<video|sw_live_|RUSAL_SUPPORT_API_KEY/)
  for (const match of html.matchAll(/(?:src|href)="(\/[^\"]+)"/g)) {
    const asset = await worker.fetch(new Request(portalOrigin + match[1]), {})
    assert.equal(asset.status, 200, match[1])
  }
  const method = await worker.fetch(new Request(supportPortalUrl, { method: 'POST' }), {})
  assert.equal(method.status, 405)
})

test('internal administration does not poll an unconfigured bridge or expose the shared inbox', async () => {
  const oldWindow = globalThis.window, oldDocument = globalThis.document
  const elements = new Map()
  const element = id => {
    if (!elements.has(id)) elements.set(id, { hidden: false, textContent: '', closest: () => element('controls'), replaceChildren() {} })
    return elements.get(id)
  }
  try {
    globalThis.window = { location: { origin: 'https://radio.company.local' } }
    globalThis.document = { getElementById: element }
    const admin = createAdminSupport(() => { throw Error('Must not call internal support API') })
    await admin.activate()
    assert.equal(element('controls').hidden, true)
    assert.match(element('admin-support-status').textContent, /центральной поддержке/)
    admin.reset()
    assert.equal(element('admin-support-status').textContent, '')
  } finally { globalThis.window = oldWindow; globalThis.document = oldDocument }
})
