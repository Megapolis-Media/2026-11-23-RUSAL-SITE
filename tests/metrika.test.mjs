import test from 'node:test'
import assert from 'node:assert/strict'
import { parseMetrikaSnippet } from '../public/metrika-import.js'
import { createMetrika } from '../public/metrika.js'

test('Metrika imports only one consistent counter and a literal Webvisor setting', () => {
  const txt = `\uFEFF<script>
    const tag = "https://mc.yandex.ru/metrika/tag.js?id=12345678";
    ym(12345678, "init", {
      id: 12345678, trackLinks: true, extra: ['webvisor: false', { webvisor: false }],
      "webvisor": true,
    });
    throw new Error('The imported code must not execute')
  </script>
  <noscript><img src="https://mc.yandex.ru/watch/12345678" alt=""></noscript>`
  assert.deepEqual(parseMetrikaSnippet(txt), { id: '12345678', webvisor: true })
  assert.deepEqual(parseMetrikaSnippet("ym(12345678, 'init', {webvisor: false})"), { id: '12345678', webvisor: false })
  assert.deepEqual(parseMetrikaSnippet('tag.js?foo=bar&id=12345678'), { id: '12345678', webvisor: undefined })
  assert.deepEqual(parseMetrikaSnippet('/watch/12345678'), { id: '12345678', webvisor: undefined })
})

test('Metrika rejects empty, corrupted, dynamic and ambiguous snippets', () => {
  assert.throws(() => parseMetrikaSnippet('   '), /пуст/)
  assert.throws(() => parseMetrikaSnippet('<script>unknown()</script>'), /не найден/)
  assert.throws(() => parseMetrikaSnippet("ym(12345678, 'init', {webvisor: true"), /повреждён/)
  assert.throws(() => parseMetrikaSnippet("ym(12345678, 'init', {webvisor: enable()})"), /повреждён/)
  assert.throws(() => parseMetrikaSnippet("ym(12345678, 'init', {id: 87654321})"), /разные номера/)
  assert.throws(() => parseMetrikaSnippet("ym(12345678, 'init', {}) https://mc.yandex.ru/watch/87654321"), /разные номера/)
  assert.throws(() => parseMetrikaSnippet('https://mc.yandex.ru/metrika/tag.js?id=12345678&id=87654321'), /разные номера/)
})

test('public polling initializes one Metrika instance and disabling stops it', () => {
  const scripts = [], calls = []
  const origin = 'https://rusal.knzteam.ru'
  const browser = { location: { origin }, ym: (...args) => calls.push(args) }
  const page = { createElement: () => ({}), head: { append: script => scripts.push(script) } }
  const config = { id: '12345678', origin, webvisor: true }
  const metrika = createMetrika(browser, page)

  metrika.configure(null)
  metrika.configure({ ...config, origin: 'http://localhost:3000' })
  assert.equal(scripts.length, 0)
  metrika.configure(config)
  metrika.configure(config)
  assert.equal(scripts.length, 1)
  assert.equal(scripts[0].src, 'https://mc.yandex.ru/metrika/tag.js')
  metrika.configure(null)
  scripts[0].onload()
  assert.deepEqual(calls, [])

  metrika.configure(config)
  metrika.configure(config)
  metrika.configure(null)
  metrika.configure(config)
  assert.deepEqual(calls, [
    [12345678, 'init', { webvisor: true, disableYtm: true }],
    [12345678, 'destruct'],
  ])
})
