const login = document.getElementById('consent-login')
const editor = document.getElementById('consent-editor')
const status = document.getElementById('consent-settings-status')
const toggle = document.getElementById('toggle-consent-password')
const exit = document.getElementById('consent-exit')
const password = login.elements.password
let credential = ''
let version = ''

function showStatus(message, error = false) {
  status.textContent = message
  status.dataset.error = String(error)
}

async function consentApi(key, options) {
  const response = await fetch('/api/chat-consent', {
    cache: 'no-store', ...options, headers: { Authorization: 'Bearer ' + key },
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw Error(data.error || 'Не удалось открыть настройки. Попробуйте ещё раз.')
  return data
}

function showSettings(data) {
  editor.elements.consentText.value = data.consentText
  editor.elements.policyUrl.value = data.policyUrl
  version = data.version
}

toggle.addEventListener('click', () => {
  const visible = password.type === 'password'
  password.type = visible ? 'text' : 'password'
  toggle.textContent = visible ? 'Скрыть' : 'Показать'
})

login.addEventListener('submit', async event => {
  event.preventDefault()
  const key = password.value
  login.elements.login.disabled = true
  showStatus('Проверяем пароль…')
  try {
    showSettings(await consentApi(key))
    credential = key
    login.reset()
    password.type = 'password'
    toggle.textContent = 'Показать'
    login.hidden = true
    editor.hidden = false
    showStatus('')
    editor.elements.consentText.focus()
  } catch (error) {
    showStatus(error.message, true)
    password.focus()
  } finally {
    login.elements.login.disabled = false
  }
})

editor.addEventListener('submit', async event => {
  event.preventDefault()
  if (!credential || editor.elements.save.disabled) return
  const body = new FormData(editor)
  body.set('version', version)
  editor.elements.save.disabled = true
  exit.disabled = true
  showStatus('Сохраняем…')
  try {
    const data = await consentApi(credential, { method: 'POST', body })
    showSettings(data)
    showStatus(data.chatOpen ? 'Сохранено. Чат открыт.' : 'Сохранено. Отправка в чат закрыта в настройках.')
  } catch (error) {
    showStatus(error.message, true)
  } finally {
    editor.elements.save.disabled = false
    exit.disabled = false
  }
})

exit.addEventListener('click', () => {
  credential = ''
  version = ''
  editor.reset()
  editor.hidden = true
  login.hidden = false
  showStatus('')
  password.focus()
})
