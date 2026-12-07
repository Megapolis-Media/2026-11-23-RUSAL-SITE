import { supportLink } from './support-location.js'

export function setSupportEnabled(enabled) {
  for (const link of document.querySelectorAll('[data-support-open]')) link.hidden = !enabled
}

export function initSupport() {
  const destination = supportLink(window.location.href)
  for (const link of document.querySelectorAll('[data-support-open]')) {
    link.href = destination
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }
}
