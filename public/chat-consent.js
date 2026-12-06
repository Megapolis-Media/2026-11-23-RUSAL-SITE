export function initConsentEditor({
  request = (key, options) => fetch('/api/chat-consent', {
    cache: 'no-store', ...options, headers: { Authorization: 'Bearer ' + key },
  }),
  onSave = () => {},
} = {}) {
  const login = document.getElementById('consent-login')
  const editor = document.getElementById('consent-editor')
  const status = document.getElementById('consent-settings-status')
  const toggle = document.getElementById('toggle-consent-password')
  const exit = document.getElementById('consent-exit')
  const password = login.elements.password
  let credential = ''
  let version = ''
  let revision = 0

  function showStatus(message, error = false) {
    status.textContent = message
    status.dataset.error = String(error)
  }

  async function consentApi(key, options) {
    const response = await request(key, options)
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw Error(data.error || 'Не удалось открыть настройки. Попробуйте ещё раз.')
    return data
  }

  function showSettings(data) {
    editor.elements.policyText.value = data.policyText
    version = data.version
  }

  function resetPassword() {
    login.reset()
    password.type = 'password'
    toggle.textContent = 'Показать'
  }

  function lock() {
    revision += 1
    credential = ''
    version = ''
    resetPassword()
    editor.reset()
    login.elements.login.disabled = false
    editor.elements.save.disabled = false
    exit.disabled = false
    editor.hidden = true
    login.hidden = false
    showStatus('')
  }

  toggle.addEventListener('click', () => {
    const visible = password.type === 'password'
    password.type = visible ? 'text' : 'password'
    toggle.textContent = visible ? 'Скрыть' : 'Показать'
  })

  login.addEventListener('submit', async event => {
    event.preventDefault()
    if (login.elements.login.disabled) return
    const attempt = revision
    const key = password.value
    login.elements.login.disabled = true
    showStatus('Проверяем код…')
    try {
      const data = await consentApi(key)
      if (attempt !== revision) return
      showSettings(data)
      credential = key
      resetPassword()
      login.hidden = true
      editor.hidden = false
      showStatus('')
      editor.elements.policyText.focus()
    } catch (error) {
      if (attempt !== revision) return
      showStatus(error.message, true)
      password.focus()
    } finally {
      if (attempt === revision) login.elements.login.disabled = false
    }
  })

  editor.addEventListener('submit', async event => {
    event.preventDefault()
    if (!credential || editor.elements.save.disabled) return
    const attempt = revision
    const body = new FormData(editor)
    body.set('version', version)
    editor.elements.save.disabled = true
    exit.disabled = true
    showStatus('Сохраняем…')
    try {
      const data = await consentApi(credential, { method: 'POST', body })
      if (attempt !== revision) return
      showSettings(data)
      showStatus(data.chatOpen ? 'Сохранено. Чат открыт.' : 'Сохранено. Отправка в чат закрыта в настройках.')
      onSave()
    } catch (error) {
      if (attempt === revision) showStatus(error.message, true)
    } finally {
      if (attempt === revision) {
        editor.elements.save.disabled = false
        exit.disabled = false
      }
    }
  })

  exit.addEventListener('click', () => {
    lock()
    password.focus()
  })
  return lock
}

if (document.getElementById('consent-title')) initConsentEditor()
