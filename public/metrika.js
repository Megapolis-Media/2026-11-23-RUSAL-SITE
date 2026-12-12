const tagUrl = 'https://mc.yandex.ru/metrika/tag.js'

export function createMetrika(browser = window, page = document) {
  let settings
  let script
  let loaded = false
  let initialized = false
  let active

  function send(id, method, options) {
    try { browser.ym(Number(id), method, ...options) }
    catch (error) { console.warn('Яндекс.Метрика:', error) }
  }

  function initialize() {
    if (!loaded || !settings || initialized) return
    active = settings
    initialized = true
    send(active.id, 'init', [{ webvisor: active.webvisor, disableYtm: true }])
  }

  function configure(next) {
    settings = next?.origin === browser.location.origin && /^[1-9]\d{0,14}$/.test(next.id) ? next : null
    if (active && (settings?.id !== active.id || settings?.webvisor !== active.webvisor)) {
      send(active.id, 'destruct', [])
      active = null
    }
    if (!settings || initialized) return
    if (script) return initialize()

    browser.ym ||= function () { (browser.ym.a ||= []).push(arguments) }
    browser.ym.l ||= Date.now()
    script = page.createElement('script')
    script.src = tagUrl
    script.async = true
    script.onload = () => {
      loaded = true
      initialize()
    }
    page.head.append(script)
  }

  return { configure }
}
