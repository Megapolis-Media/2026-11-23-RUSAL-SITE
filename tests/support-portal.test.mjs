import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createWorker } from '../server/worker.mjs'
import { supportPortalUrl, supportLink } from '../public/support-location.js'
import { initSupport } from '../public/support.js'
import { createAdminSupport } from '../public/admin-support.js'

test('the fallback URL sends only the current hostname to the permanent platform', () => {
  assert.equal(supportPortalUrl, 'https://help.megapolis.media/websites/')
  for (const [source, domain] of [
    ['https://radio.company.local:8443/chat?private=value#secret', 'radio.company.local'],
    ['http://10.20.30.40:3000/', '10.20.30.40'],
    ['http://radio/', 'radio'],
    ['http://localhost:3000/', 'localhost'],
    ['https://user:password@example.org/path', 'example.org'],
  ]) {
    const link = new URL(supportLink(source))
    assert.equal(link.origin, 'https://help.megapolis.media')
    assert.equal(link.pathname, '/websites/')
    assert.deepEqual([...link.searchParams], [['domain', domain]])
    assert.equal(link.hash, '')
    assert.equal(link.username, '')
    assert.equal(link.password, '')
  }
  for (const source of ['', 'not a URL', 'file:///private/file', 'javascript:alert(1)']) assert.equal(supportLink(source), supportPortalUrl)
})

test('the footer support link has a safe public fallback without JavaScript', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8')
  const links = html.match(/<a\b[^>]*\bdata-support-open\b[^>]*>/g)
  assert.equal(links.length, 1)
  for (const link of links) {
    assert.ok(link.includes(`href="${supportPortalUrl}"`))
    assert.ok(link.includes('target="_blank"'))
    assert.ok(link.includes('rel="noopener noreferrer"'))
  }
  const footerGroup = html.match(/<div class="footer-support">([\s\S]*?)<\/div>/)?.[1]
  assert.ok(footerGroup)
  assert.match(footerGroup, /<template id="support-embed">\s*<script type="module" src="https:\/\/help\.megapolis\.media\/websites\/widget\/v1\.js"><\/script>\s*<megapolis-support><\/megapolis-support>\s*<\/template>/)
  assert.match(footerGroup, /data-support-open[\s\S]+class="footer-megapolis"/)
})

test('source copies configure support without a local API or key and can hide the footer button', () => {
  const oldWindow = globalThis.window, oldDocument = globalThis.document
  const links = [{ hidden: false, setAttribute() {}, removeAttribute() {} }]
  try {
    globalThis.window = { location: { href: 'http://10.20.30.40:3000/internal?private=1' } }
    globalThis.document = { querySelectorAll: () => links, getElementById: () => null }
    const support = initSupport()
    for (const link of links) {
      assert.equal(link.href, supportPortalUrl + '?domain=10.20.30.40')
      assert.equal(link.target, '_blank')
      assert.equal(link.rel, 'noopener noreferrer')
    }
    support.configure({ supportEnabled: false })
    assert.ok(links.every(link => link.hidden))
    support.configure({ supportEnabled: true })
    assert.ok(links.every(link => !link.hidden))
  } finally { globalThis.window = oldWindow; globalThis.document = oldDocument }
})

test('only a working shared module replaces the portal link for the browser origin', () => {
  const oldWindow = globalThis.window, oldDocument = globalThis.document
  const origin = 'https://rusal.knzteam.ru'
  const link = { hidden: false }
  const scripts = []
  let added, defined = false
  const platformSheet = {}
  const widget = { remove() { added = undefined } }
  const component = { localName: 'megapolis-support', cloneNode: () => widget }
  const moduleSource = { type: 'module', src: supportPortalUrl + 'widget/v1.js' }
  const template = {
    content: { querySelector: tag => tag === 'script' ? moduleSource : component },
    after(node) { added = node },
  }
  try {
    class CSSStyleSheet {
      replaceSync(source) { this.source = source }
    }
    globalThis.window = { location: { origin, href: origin + '/' }, CSSStyleSheet, customElements: { get: () => defined } }
    globalThis.document = {
      querySelectorAll: () => [link], getElementById: () => template, createElement: () => ({}),
      head: { append: script => scripts.push(script) },
    }
    const support = initSupport()
    support.configure({ supportEnabled: true, supportWidgetOrigin: 'https://different.example' })
    assert.equal(scripts.length, 0)
    assert.equal(link.hidden, false)

    const connected = { supportEnabled: true, supportWidgetOrigin: origin }
    support.configure(connected)
    support.configure(connected)
    assert.equal(scripts.length, 1)
    assert.equal(scripts[0].type, 'module')
    assert.equal(scripts[0].src, moduleSource.src)
    assert.equal(link.hidden, false)
    scripts[0].onload()
    assert.equal(added, undefined)
    assert.equal(link.hidden, false)

    defined = true
    scripts[0].onload()
    assert.equal(added, undefined)
    assert.equal(link.hidden, false)

    widget.shadowRoot = { adoptedStyleSheets: [platformSheet] }
    scripts[0].onload()
    assert.equal(added, widget)
    assert.equal(widget.shadowRoot.adoptedStyleSheets[0], platformSheet)
    assert.match(widget.shadowRoot.adoptedStyleSheets[1].source, /--green: var\(--red\)/)
    assert.equal(link.hidden, true)
    support.configure({ supportEnabled: false })
    assert.equal(added, undefined)
    assert.equal(link.hidden, true)
    support.configure({ supportEnabled: true, supportWidgetOrigin: null })
    assert.equal(added, undefined)
    assert.equal(link.hidden, false)
  } finally { globalThis.window = oldWindow; globalThis.document = oldDocument }
})

test('only the configured RUSAL origin or an explicit loopback test enables the widget', async () => {
  const worker = createWorker(async () => null)
  const origin = 'https://rusal.knzteam.ru'
  const env = {
    DB: { prepare: () => ({ bind: () => ({ all: async () => ({ results: [] }) }) }) },
    PUBLIC_ORIGIN: origin,
    RUSAL_SUPPORT_API_KEY: 'test_fixture_integration_key_12345',
  }
  const mode = async (address, settings) => {
    const response = await worker.fetch(new Request(address + '/api/config'), settings)
    const publicConfig = await response.json()
    assert.ok(!JSON.stringify(publicConfig).includes(env.RUSAL_SUPPORT_API_KEY))
    return publicConfig.supportWidgetOrigin
  }
  assert.equal(await mode(origin, env), origin)
  assert.equal(await mode(origin, { ...env, RUSAL_SUPPORT_API_KEY: '' }), null)
  assert.equal(await mode(origin, { ...env, PUBLIC_ORIGIN: '' }), null)
  assert.equal(await mode(origin, { ...env, DB: undefined }), null)
  assert.equal(await mode('https://radio.company.local', env), null)
  assert.equal(await mode('https://radio.company.local', { ...env, PUBLIC_ORIGIN: 'https://radio.company.local' }), null)
  const loopback = 'http://127.0.0.1:3010'
  assert.equal(await mode(loopback, { ...env, PUBLIC_ORIGIN: loopback }), null)
  assert.equal(await mode(loopback, { ...env, PUBLIC_ORIGIN: loopback, RUSAL_SUPPORT_LOCAL_TEST: '1' }), loopback)
})

test('old support URLs redirect to the permanent platform without leaking paths or arbitrary query strings', async () => {
  const worker = createWorker(() => { throw Error('A local portal must not be served') })
  for (const path of ['/support', '/support/', '/support.html']) {
    for (const origin of ['http://10.20.30.40', 'https://radio.company.local', 'https://example.org']) {
      const response = await worker.fetch(new Request(origin + path + '?next=https://evil.example&name=Private'), {})
      assert.equal(response.status, 302)
      assert.equal(response.headers.get('Location'), supportLink(origin))
      assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer')
      assert.equal(response.headers.get('Set-Cookie'), null)
    }
  }
})

test('administration links to the central panel instead of polling an unconfigured bridge', async () => {
  const oldDocument = globalThis.document
  const elements = new Map()
  const element = id => {
    if (!elements.has(id)) elements.set(id, { hidden: false, textContent: '', closest: () => element('controls'), replaceChildren() {} })
    return elements.get(id)
  }
  try {
    globalThis.document = { getElementById: element }
    const admin = createAdminSupport(() => { throw Error('Must not call internal support API') })
    await admin.activate()
    assert.equal(element('controls').hidden, true)
    assert.match(element('admin-support-status').textContent, /центральную поддержку/)
    admin.reset()
    assert.equal(element('admin-support-status').textContent, '')
  } finally { globalThis.document = oldDocument }
})
