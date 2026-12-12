// This document runs in a sandbox with requests to analytics endpoints blocked by CSP.
{
  const id = location.hash.slice(1)
  if (/^[1-9]\d{0,14}$/.test(id) && window.parent !== window) {
    const report = result => parent.postMessage({ type: 'rusal-metrika-probe', id, result }, '*')
    window.ym = function () { (window.ym.a ||= []).push(arguments) }
    window.ym.l = Date.now()
    const tag = document.createElement('script')
    tag.src = 'https://mc.yandex.ru/metrika/tag.js'
    tag.async = true
    tag.referrerPolicy = 'no-referrer'
    const loadTimer = setTimeout(() => report('load-timeout'), 8000)
    tag.onerror = () => {
      clearTimeout(loadTimer)
      report('load-error')
    }
    tag.onload = () => {
      clearTimeout(loadTimer)
      let initTimer
      document.addEventListener('yacounter' + id + 'inited', () => {
        clearTimeout(initTimer)
        report('ready')
      }, { once: true })
      initTimer = setTimeout(() => report('init-timeout'), 5500)
      try {
        window.ym(Number(id), 'init', {
          defer: true, triggerEvent: true, webvisor: false, clickmap: false,
          trackLinks: false, accurateTrackBounce: false, disableYtm: true,
        })
      } catch {
        clearTimeout(initTimer)
        report('init-error')
      }
    }
    document.head.append(tag)
  }
}
