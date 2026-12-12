export const counterId = /^[1-9]\d{0,14}$/
export const maxSnippetSize = 128 * 1024

const broken = () => Error('Фрагмент кода повреждён. Скопируйте стандартный код счётчика целиком.')
const literal = token => token?.replace(/^(["'])(.*)\1$/, '$2')

// Read the top-level literals from ym(..., "init", {...}); skip other options as text.
function readOptions(source, offset) {
  const lexer = /\s+|\/\*[^]*?\*\/|\/\/[^\r\n]*|"(?:(?:\\[^])|[^"\\\r\n])*"|'(?:(?:\\[^])|[^'\\\r\n])*'|`(?:(?:\\[^])|[^`\\])*`|[\w$]+|./gy
  lexer.lastIndex = offset
  function next() {
    let token
    do { token = lexer.exec(source)?.[0] } while (token && /^(?:\s|\/\*|\/\/)/.test(token))
    return token
  }
  const start = next()
  if (start === ')') return {}
  if (start !== ',' || next() !== '{') throw broken()

  const options = {}
  const closing = { '{': '}', '[': ']', '(': ')' }
  for (let key = next(); key !== '}'; key = next()) {
    if (!key || next() !== ':') throw broken()
    const first = next()
    const stack = []
    let count = 0
    let token = first
    for (; token && (stack.length || (token !== ',' && token !== '}')); token = next()) {
      count++
      if (Object.hasOwn(closing, token)) stack.push(closing[token])
      else if (['}', ']', ')'].includes(token) && stack.pop() !== token) throw broken()
    }
    if (!token || !count) throw broken()
    const name = literal(key)
    if (name === 'id' || name === 'webvisor') {
      const value = name === 'id' ? literal(first) : first
      if (count !== 1 || (name === 'id' ? !counterId.test(value) : !['true', 'false'].includes(value))) throw broken()
      if (options[name] !== undefined && options[name] !== value) throw broken()
      options[name] = value
    }
    if (token === '}') break
  }
  if (next() !== ')') throw broken()
  return options
}

export function parseMetrikaSnippet(input) {
  const source = input.trim()
  if (!source) throw Error('Файл пуст. Выберите TXT со стандартным кодом счётчика.')
  if (source.length > maxSnippetSize || source.includes('\0') || source.includes('\uFFFD')) throw broken()

  const ids = new Set()
  const webvisor = new Set()
  const addId = id => {
    if (!counterId.test(id)) throw broken()
    ids.add(id)
  }
  const calls = /\bym\s*\(\s*([^,()]+?)\s*,\s*(['"])init\2/g
  for (const match of source.matchAll(calls)) {
    addId(literal(match[1]))
    const settings = readOptions(source, match.index + match[0].length)
    if (settings.id !== undefined) addId(settings.id)
    if (settings.webvisor !== undefined) webvisor.add(settings.webvisor === 'true')
  }

  const links = Array.from(source.matchAll(/(?:https?:)?\/\/mc\.yandex\.(?:ru|com)\/[^\s"'<>\x60)]+/gi), match => match[0])
  if (/^(?:\/?(?:metrika\/)?tag\.js\?|\/watch\/)[^\s"'<>]+$/i.test(source)) links.push(source)
  for (const link of links) {
    const url = new URL(link.replaceAll('&amp;', '&'), 'https://mc.yandex.ru/')
    if (['/metrika/tag.js', '/tag.js'].includes(url.pathname)) url.searchParams.getAll('id').forEach(addId)
    if (url.pathname.startsWith('/watch/')) addId(url.pathname.slice(7).replace(/\/$/, ''))
  }

  if (!ids.size) throw Error('Номер счётчика в файле не найден.')
  if (ids.size !== 1) throw Error('В файле указаны разные номера счётчиков. Оставьте код одного счётчика.')
  if (webvisor.size > 1) throw Error('В файле указаны разные настройки Вебвизора.')
  return { id: ids.values().next().value, webvisor: webvisor.values().next().value }
}
