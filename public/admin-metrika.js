import { counterId, maxSnippetSize, parseMetrikaSnippet } from './metrika-import.js'

const probeMessages = {
  ready: 'Скрипт загружен, счётчик инициализирован в тестовом режиме.',
  'load-error': 'Скрипт Метрики не загрузился. Проверьте сеть и блокировщик.',
  'load-timeout': 'Истекло время ожидания загрузки скрипта Метрики.',
  'init-error': 'Скрипт загружен, но запуск счётчика завершился ошибкой.',
  'init-timeout': 'Скрипт загружен, но подтверждение инициализации не получено.',
}

export function createAdminMetrika(form) {
  const file = document.getElementById('metrika-import')
  const check = document.getElementById('metrika-check')
  const dashboard = document.getElementById('metrika-dashboard')
  const output = document.getElementById('metrika-status')
  const { id, enabled, webvisor } = form.elements
  let importRevision = 0
  let probe

  function status(message, error = false) {
    output.textContent = message
    output.dataset.error = String(error)
  }

  function syncFields() {
    id.required = enabled.checked
    const value = id.value.trim()
    dashboard.hidden = !counterId.test(value)
    if (dashboard.hidden) dashboard.removeAttribute('href')
    else dashboard.href = 'https://metrika.yandex.ru/dashboard?id=' + value
  }

  function stopCheck() {
    if (!probe) return
    clearTimeout(probe.timer)
    probe.frame.remove()
    probe = null
    check.disabled = false
  }

  function load(settings) {
    importRevision++
    stopCheck()
    form.reset()
    id.value = settings?.id ?? ''
    enabled.checked = settings?.enabled === true
    webvisor.checked = settings?.webvisor === true
    syncFields()
    status('')
  }

  form.addEventListener('input', event => {
    if (event.target === file) return
    importRevision++
    stopCheck()
    syncFields()
    status('')
  })

  file.addEventListener('change', async () => {
    const selected = file.files[0]
    if (!selected) return
    const revision = ++importRevision
    file.value = ''
    stopCheck()
    try {
      if (selected.size > maxSnippetSize) throw Error('Размер TXT-файла должен быть не больше 128 КБ.')
      const source = await selected.text().catch(() => { throw Error('Не удалось прочитать TXT-файл.') })
      if (revision !== importRevision) return
      const imported = parseMetrikaSnippet(source)
      id.value = imported.id
      if (imported.webvisor !== undefined) webvisor.checked = imported.webvisor
      syncFields()
      const setting = imported.webvisor === undefined ? 'Вебвизор не указан' : 'Вебвизор ' + (imported.webvisor ? 'включён' : 'выключен')
      status(`Найден счётчик №${imported.id}. ${setting}. Сохраните настройки, чтобы применить их.`)
    } catch (error) {
      if (revision === importRevision) status(error.message, true)
    }
  })

  window.addEventListener('message', event => {
    if (!probe || event.source !== probe.frame.contentWindow || event.origin !== 'null') return
    const { type, id: checkedId, result } = event.data || {}
    if (type !== 'rusal-metrika-probe' || checkedId !== probe.id || !Object.hasOwn(probeMessages, result)) return
    stopCheck()
    status(`Счётчик №${checkedId}. ${probeMessages[result]}`, result !== 'ready')
  })

  check.addEventListener('click', () => {
    const value = id.value.trim()
    if (!counterId.test(value)) {
      status('Укажите номер счётчика цифрами.', true)
      id.focus()
      return
    }
    stopCheck()
    const frame = document.createElement('iframe')
    frame.hidden = true
    frame.title = 'Проверка счётчика'
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.referrerPolicy = 'no-referrer'
    frame.src = '/metrika-probe.html#' + value
    const timer = setTimeout(() => {
      stopCheck()
      status(`Счётчик №${value}. Проверка не завершилась. Перезагрузите панель и повторите.`, true)
    }, 16000)
    probe = { id: value, frame, timer }
    check.disabled = true
    status(`Проверяем счётчик №${value}…`)
    form.append(frame)
  })

  return {
    load,
    saved: () => { importRevision++; status('Настройки сохранены.') },
    serialize: () => new URLSearchParams({ id: id.value.trim(), enabled: String(enabled.checked), webvisor: String(webvisor.checked) }),
  }
}
