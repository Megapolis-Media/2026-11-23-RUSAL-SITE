const status = document.getElementById('chat-policy-status')
const documentText = document.getElementById('chat-policy-text')
const source = document.getElementById('chat-policy-source')

try {
  const response = await fetch('/api/chat-policy', { cache: 'no-store' })
  if (!response.ok) throw Error()
  const { policyText, legacyPolicyUrl } = await response.json()
  if (policyText) {
    documentText.textContent = policyText
    documentText.hidden = false
    status.hidden = true
  } else if (legacyPolicyUrl) {
    source.querySelector('a').href = legacyPolicyUrl
    source.hidden = false
    status.hidden = true
  } else {
    status.textContent = 'Политика пока не опубликована.'
  }
} catch {
  status.textContent = 'Не удалось загрузить политику. Обновите страницу.'
  status.dataset.error = 'true'
}
