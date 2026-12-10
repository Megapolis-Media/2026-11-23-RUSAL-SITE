import { supportLink } from './support-location.js'

export function initSupport() {
  const links = [...document.querySelectorAll('[data-support-open]')]
  const destination = supportLink(window.location.href)
  for (const link of links) {
    link.href = destination
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
  }

  const template = document.getElementById('support-embed')
  const moduleSource = template?.content.querySelector('script')
  const component = template?.content.querySelector('megapolis-support')
  let enabled = true
  let embed = false
  let script
  let widget

  function update() {
    if (embed && window.customElements.get(component.localName)) {
      if (!widget) {
        widget = component.cloneNode()
        template.after(widget)
      }
    } else if (widget) {
      widget.remove()
      widget = undefined
    }
    for (const link of links) link.hidden = !enabled || Boolean(widget)
  }

  function configure({ supportEnabled, supportWidgetOrigin }) {
    if (typeof supportEnabled !== 'boolean') return
    enabled = supportEnabled
    embed = Boolean(enabled && supportWidgetOrigin === window.location.origin && moduleSource && component && window.customElements)
    if (embed && !script && !window.customElements.get(component.localName)) {
      // The template is inert. Create a live module script only for the bridge origin.
      script = document.createElement('script')
      script.type = moduleSource.type
      script.src = moduleSource.src
      script.onload = update
      document.head.append(script)
    }
    update()
  }

  return { configure }
}
