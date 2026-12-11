import { supportLink } from './support-location.js'

// The shared widget owns the chat and its launcher. These styles place its
// launcher in the footer and keep the open panel attached to the viewport.
const footerStyles = `
  :host { --green: var(--red); }
  :focus-visible { outline-color: var(--red); }
  .launcher:focus-visible { outline-color: var(--gold); }

  .widget {
    --panel-side: max(24px, env(safe-area-inset-right));
    --panel-bottom: max(24px, env(safe-area-inset-bottom));
    --panel-width: min(404px, calc(100% - 48px));
    position: static;
    display: block;
    width: auto;
  }
  .chat-panel {
    position: fixed;
    z-index: 1000;
    inset-inline-end: var(--panel-side);
    bottom: calc(var(--panel-bottom) + 64px);
    width: var(--panel-width);
  }

  @media (max-width: 600px) {
    .widget {
      --panel-side: max(10px, env(safe-area-inset-right));
      --panel-bottom: max(12px, env(safe-area-inset-bottom));
      --panel-width: calc(100% - var(--panel-side) - max(10px, env(safe-area-inset-left)));
    }
  }
  @media (max-height: 420px) {
    .chat-panel--thread { bottom: var(--panel-bottom); }
    .widget:has(.chat-panel--thread) .launcher { display: inline-flex; }
  }
`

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
  let footerSheet
  let widget

  function mountWidget() {
    if (!footerSheet) {
      footerSheet = new window.CSSStyleSheet()
      footerSheet.replaceSync(footerStyles)
    }

    const instance = component.cloneNode()
    template.after(instance)
    const root = instance.shadowRoot
    // The widget installs its own stylesheet when it connects.
    if (!root?.adoptedStyleSheets) {
      instance.remove()
      return
    }
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, footerSheet]
    return instance
  }

  function update() {
    if (embed && window.customElements.get(component.localName)) {
      widget ??= mountWidget()
    } else if (widget) {
      widget.remove()
      widget = undefined
    }
    for (const link of links) link.hidden = !enabled || Boolean(widget)
  }

  function configure({ supportEnabled, supportWidgetOrigin }) {
    if (typeof supportEnabled !== 'boolean') return
    enabled = supportEnabled
    embed = Boolean(enabled && supportWidgetOrigin === window.location.origin && moduleSource && component &&
      window.customElements && window.CSSStyleSheet?.prototype.replaceSync)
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
