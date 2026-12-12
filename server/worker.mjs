import { createSupportBridge } from './support.mjs'
import { supportLink } from '../public/support-location.js'

const LIVE = Date.parse('2026-12-23T08:00:00+03:00')
const REPLAY = Date.parse('2026-12-23T12:00:00+03:00')
const MAX_END = Date.parse('2026-12-19T00:00:00+03:00')
const MAX_PHOTO = 5 * 1024 * 1024
const CHUNK_BYTES = 512 * 1024
const PAGE_SIZE = 30
const adminSessionLifetime = 8 * 60 * 60 * 1000
const broadcastPhases = new Set(['before', 'live', 'replay'])
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'medium',
})
const radioDefault = 'https://m5m128.hostingradio.ru:8074/m5m128.mp3'
const liveVideoDefault = 'https://facecast.net/w/7oc5fe'
const maxDefault = 'https://max.ru/u/f9LHodD0cOJ6PumvLtqvR1lmCM2Ba7pXV1cQtBHAm0lz2LD5R1pPDvz66fA'
const linkLength = 2000
const csp = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; frame-src https://facecast.net https://*.facecast.net https://facecast.ru https://*.facecast.ru; media-src 'self' https:; object-src 'none'; base-uri 'none'; form-action 'self'"
const security = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' }
const metrikaOrigin = 'https://rusal.knzteam.ru'
const metrikaTag = 'https://mc.yandex.ru/metrika/tag.js'
const metrikaId = /^[1-9]\d{0,14}$/
const metrikaProbePolicy = `default-src 'none'; script-src 'self' ${metrikaTag}; connect-src 'none'; img-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts`

function metrikaSettings(value) {
  let settings
  try { settings = JSON.parse(value || '{}') } catch { settings = {} }
  const id = typeof settings?.id === 'string' && metrikaId.test(settings.id) ? settings.id : ''
  return { id, enabled: Boolean(id && settings.enabled === true), webvisor: settings?.webvisor === true }
}

function rows(db, sql, ...params) {
  return db.prepare(sql).bind(...params).all().then(result => result.results)
}

function first(db, sql, ...params) {
  return db.prepare(sql).bind(...params).first()
}

function change(db, sql, ...params) {
  return db.prepare(sql).bind(...params).run()
}

function fail(status, message) {
  return Response.json({ error: message }, { status, headers: { ...security, 'Cache-Control': 'no-store' } })
}

function json(data, status = 200) {
  return Response.json(data, { status, headers: { ...security, 'Cache-Control': 'no-store' } })
}

function httpsUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

function facecast(value) {
  if (!value) return ''
  const iframeSource = value.match(/<iframe\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i)?.[1]
  return facecastLink((iframeSource || value).replaceAll('&amp;', '&'))
}

function facecastLink(value) {
  const url = httpsUrl(value)
  return url && /(?:^|\.)facecast\.(net|ru)$/.test(url.hostname) ? url.href : ''
}

async function config(env, now = Date.now()) {
  const saved = env.DB ? Object.fromEntries((await rows(env.DB,
    "SELECT name, value FROM settings WHERE name IN ('chat', 'broadcast_links', 'greetings_links', 'support', 'metrika')"
  )).map(row => [row.name, row.value])) : {}
  const broadcast = JSON.parse(saved.broadcast_links || '{}')
  const greetings = JSON.parse(saved.greetings_links || '{}')
  const automatic = now >= REPLAY ? 'replay' : now >= LIVE ? 'live' : 'before'
  const phase = broadcastPhases.has(env.BROADCAST_PHASE) ? env.BROADCAST_PHASE : automatic
  const chatEnabled = saved.chat !== 'closed'
  const chatReady = env.CHAT_ENABLED !== 'false'
  const chatOpen = Boolean(env.DB && chatReady && chatEnabled)
  const musicClose = Date.parse(env.MUSIC_CLOSE_AT || '')
  const musicOpen = Boolean(env.DB && phase !== 'replay' && env.MUSIC_ENABLED !== 'false' && !(now >= musicClose))
  const defaultSources = {
    facecastUrl: facecast(env.FACECAST_EMBED_URL || env.FACECAST_EMBED_CODE || liveVideoDefault),
    radioUrl: httpsUrl(env.RADIO_STREAM_URL || radioDefault)?.href || radioDefault,
  }
  const videoUrl = broadcast.facecastUrl ?? broadcast.liveUrl ?? ''
  const maxUrl = greetings.maxUrl ?? maxDefault
  const maxOpen = Boolean(maxUrl && phase !== 'replay' && now < MAX_END)
  return {
    phase, maxOpen, maxUrl,
    chatOpen, musicOpen, chatReady, chatEnabled, supportEnabled: saved.support !== 'closed',
    radioUrl: broadcast.radioEnabled === false ? '' : broadcast.radioUrl || defaultSources.radioUrl,
    videoUrl: videoUrl || defaultSources.facecastUrl,
    adminSettings: {
      broadcast: { facecastUrl: videoUrl, radioUrl: broadcast.radioUrl || '', radioEnabled: broadcast.radioEnabled !== false },
      defaultSources,
      greetings: { maxUrl },
      metrika: metrikaSettings(saved.metrika),
    },
  }
}

function field(data, key, limit) {
  const value = data.get(key)
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/\r\n/g, '\n').trim()
  return trimmed && trimmed.length <= limit ? trimmed : null
}

async function formData(request, maxBytes) {
  const declared = Number(request.headers.get('content-length') || 0)
  if (declared > maxBytes) return null
  const reader = request.body?.getReader()
  if (!reader) return null
  const chunks = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  try {
    return await new Response(new Blob(chunks), {
      headers: { 'Content-Type': request.headers.get('content-type') || '' },
    }).formData()
  } catch {
    return null
  }
}

const encoder = new TextEncoder()
async function digest(text) {
  const value = await crypto.subtle.digest('SHA-256', encoder.encode(text))
  return Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2, '0')).join('')
}

function bearerToken(request) {
  const authorization = request.headers.get('Authorization') || ''
  return authorization.length <= 507 && authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
}

async function passwordMatches(candidate, secret) {
  const [expected, actual] = await Promise.all([digest(secret), digest(candidate)])
  let mismatch = 0
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ actual.charCodeAt(i)
  return mismatch === 0
}

function visitorKey(request) {
  const cookie = request.headers.get('Cookie')?.match(/(?:^|;\s*)rusal_client=([a-f0-9-]{36})(?:;|$)/)?.[1]
  return request.headers.get('oai-authenticated-user-id') || cookie || request.headers.get('CF-Connecting-IP') || 'local'
}

async function rateLimit(request, env, route, seconds, now, client = visitorKey(request)) {
  const ip = request.headers.get('CF-Connecting-IP') || 'local'
  const slot = Math.floor(now / (seconds * 1000))
  const day = Math.floor(now / 86400000)
  const visitor = await digest((env.RATE_SALT || env.ADMIN_TOKEN || '') + ':' + day + ':' + ip + ':' + client)
  const result = await env.DB.batch([
    env.DB.prepare('DELETE FROM rate_limits WHERE expires < ?').bind(now),
    env.DB.prepare('INSERT OR IGNORE INTO rate_limits (route, visitor, slot, expires) VALUES (?, ?, ?, ?)')
      .bind(route, visitor, slot, (slot + 2) * seconds * 1000),
  ])
  return result[1].meta.changes > 0
}

function adminSessionHash(token, secret) {
  return digest('admin-session:' + secret + ':' + token)
}

async function adminLogin(request, env) {
  const secret = env.ADMIN_TOKEN
  if (!secret) return fail(503, 'Пароль администратора не настроен.')
  const candidate = bearerToken(request)
  if (!candidate) return fail(401, 'Введите пароль администратора.')
  const now = Date.now()
  if (!await rateLimit(request, env, 'admin-login', 5, now, 'admin-login')) {
    return fail(429, 'Повторите вход через несколько секунд.')
  }
  if (!await passwordMatches(candidate, secret)) return fail(401, 'Пароль администратора не принят.')
  const token = crypto.randomUUID()
  const hash = await adminSessionHash(token, secret)
  await env.DB.batch([
    env.DB.prepare('DELETE FROM admin_sessions WHERE expires <= ?').bind(now),
    env.DB.prepare('INSERT INTO admin_sessions (token_hash, expires) VALUES (?, ?)').bind(hash, now + adminSessionLifetime),
  ])
  return json({ token })
}

async function submitMusic(request, env, now) {
  if (!(await config(env, now)).musicOpen) return fail(403, 'Приём музыкальных заявок закрыт.')
  const data = await formData(request, 8192)
  const song = data && field(data, 'song', 200)
  const id = data?.get('id')
  if (!song || !idPattern.test(id)) return fail(400, 'Укажите песню и исполнителя. Максимум 200 символов.')
  if (await first(env.DB, 'SELECT id FROM music WHERE id = ?', id)) return json({ ok: true })
  if (!await rateLimit(request, env, 'music', 10, now)) return fail(429, 'Подождите несколько секунд и попробуйте снова.')
  const normalized = song.normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/\s+/g, ' ')
  const visitor = await digest((env.RATE_SALT || env.ADMIN_TOKEN || '') + ':music:' + visitorKey(request))
  const result = await change(env.DB, `INSERT OR IGNORE INTO music (id, song, normalized, created, visitor)
    SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM music WHERE normalized = ? AND visitor = ? AND created > ?)`,
    id, song, normalized, now, visitor, normalized, visitor, now - 86400000)
  if (!result.meta.changes && !await first(env.DB, 'SELECT id FROM music WHERE id = ?', id)) {
    return fail(409, 'Такая заявка уже есть.')
  }
  return json({ ok: true }, 201)
}

function photoType(bytes) {
  const starts = (...prefix) => prefix.every((byte, i) => bytes[i] === byte)
  if (starts(255, 216, 255) && bytes.at(-2) === 255 && bytes.at(-1) === 217) return 'image/jpeg'
  if (starts(137, 80, 78, 71, 13, 10, 26, 10) && bytes.length >= 33 &&
      String.fromCharCode(...bytes.slice(12, 16)) === 'IHDR' &&
      String.fromCharCode(...bytes.slice(-8, -4)) === 'IEND') return 'image/png'
  if (bytes.length >= 20 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.slice(8, 15)) === 'WEBPVP8' &&
      new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true) + 8 === bytes.length) return 'image/webp'
  return ''
}

async function submitChat(request, env, now) {
  const state = await config(env, now)
  if (!state.chatOpen) return fail(403, 'Отправка сообщений временно закрыта.')
  const data = await formData(request, MAX_PHOTO + 64 * 1024)
  if (!data) return fail(400, 'Проверьте данные формы и размер фотографии.')
  const id = data.get('id')
  const firstName = field(data, 'first', 70)
  const lastName = field(data, 'last', 70)
  const company = field(data, 'company', 150)
  const message = field(data, 'message', 1000)
  if (!idPattern.test(id) || !firstName || !lastName || !company || !message) {
    return fail(400, 'Заполните имя, фамилию, предприятие и сообщение в пределах указанных размеров.')
  }
  if (await first(env.DB, 'SELECT id FROM messages WHERE id = ?', id)) return json({ ok: true })
  const photo = data.get('photo')
  let bytes = null
  let mime = null
  if (photo !== null) {
    if (!(photo instanceof File) || !photo.size || photo.size > MAX_PHOTO) return fail(400, 'Размер фотографии должен быть не более 5 МБ.')
    bytes = new Uint8Array(await photo.arrayBuffer())
    mime = photoType(bytes)
    if (!mime || mime !== photo.type) return fail(400, 'Фотография должна быть в формате JPG, PNG или WebP.')
  }
  if (!await rateLimit(request, env, 'chat', 8, now)) return fail(429, 'Подождите несколько секунд перед отправкой.')
  const statements = [
    // The historical NOT NULL column remains compatible with existing databases and rollback.
    env.DB.prepare("INSERT INTO messages (id, first, last, company, message, created, consent_version, photo) VALUES (?, ?, ?, ?, ?, ?, '', ?)")
      .bind(id, firstName, lastName, company, message, now, mime),
  ]
  if (bytes) {
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
      statements.push(env.DB.prepare('INSERT INTO photo_chunks (message_id, part, bytes) VALUES (?, ?, ?)')
        .bind(id, offset / CHUNK_BYTES, bytes.slice(offset, offset + CHUNK_BYTES).buffer))
    }
  }
  try {
    await env.DB.batch(statements)
  } catch (error) {
    if (!await first(env.DB, 'SELECT id FROM messages WHERE id = ?', id)) throw error
  }
  return json({ ok: true }, 201)
}

async function listChat(env, url) {
  const before = Number(url.searchParams.get('before'))
  const cursor = Number.isSafeInteger(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER
  const requestedLimit = Number(url.searchParams.get('limit'))
  const limit = Number.isSafeInteger(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, PAGE_SIZE) : PAGE_SIZE
  const [messages, stamp] = await Promise.all([
    chatPage(env, cursor, limit, false),
    first(env.DB, "SELECT value FROM settings WHERE name = 'messages_stamp'"),
  ])
  return json({ messages: messages.slice(0, limit), next: messages.length > limit ? messages[limit - 1].seq : null, stamp: stamp?.value || '' })
}

function chatPage(env, before, limit, hidden) {
  return rows(env.DB, `SELECT seq, id, first, last, company, message, created, photo FROM messages
    WHERE seq < ? AND EXISTS (SELECT 1 FROM hidden_messages WHERE message_id = messages.id) = ?
    ORDER BY seq DESC LIMIT ?`, before, Number(hidden), limit + 1)
}

async function readPhoto(env, id, includeHidden = false) {
  if (!idPattern.test(id)) return fail(404, 'Фото не найдено.')
  const chunks = await rows(env.DB, `SELECT m.photo, p.bytes FROM messages m JOIN photo_chunks p
    ON p.message_id = m.id WHERE m.id = ?
      AND (? = 1 OR NOT EXISTS (SELECT 1 FROM hidden_messages WHERE message_id = m.id))
    ORDER BY p.part`, id, Number(includeHidden))
  if (!chunks.length) return fail(404, 'Фото не найдено.')
  const bytes = chunks.map(row => new Uint8Array(row.bytes))
  return new Response(new Blob(bytes), { headers: {
    ...security, 'Content-Type': chunks[0].photo, 'Cache-Control': 'no-store',
  } })
}

const upsert = 'INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value'

function optionalLink(value, parse = httpsUrl) {
  if (typeof value !== 'string' || value.length > linkLength) return null
  const trimmed = value.trim()
  if (!trimmed) return ''
  const parsed = parse(trimmed)
  const url = parsed?.href || parsed
  return url && url.length <= linkLength ? url : null
}

async function saveBroadcast(request, env) {
  const data = await formData(request, 64 * 1024)
  const facecastUrl = optionalLink(data?.get('facecastUrl'), facecastLink)
  const radioUrl = optionalLink(data?.get('radioUrl'))
  if (facecastUrl === null) return fail(400, 'Укажите HTTPS-ссылку на плеер Facecast.')
  if (radioUrl === null) return fail(400, 'Укажите HTTPS-ссылку на радиопоток.')
  const value = JSON.stringify({ facecastUrl, radioUrl, radioEnabled: data.has('radioEnabled') })
  await change(env.DB, upsert, 'broadcast_links', value)
  return json({ ok: true })
}

async function saveGreetings(request, env) {
  const data = await formData(request, 32 * 1024)
  const maxUrl = optionalLink(data?.get('maxUrl'))
  if (maxUrl === null || (maxUrl && !/(?:^|\.)max\.ru$/.test(new URL(maxUrl).hostname))) {
    return fail(400, 'Укажите HTTPS-ссылку на MAX.')
  }
  await change(env.DB, upsert, 'greetings_links', JSON.stringify({ maxUrl }))
  return json({ ok: true })
}

async function admin(request, env, url, supportBridge) {
  const { pathname } = url
  if (pathname === '/api/admin/login' && request.method === 'POST') return await adminLogin(request, env)
  const token = bearerToken(request)
  if (!env.ADMIN_TOKEN || !idPattern.test(token)) return fail(401, 'Войдите в панель администратора.')
  const hash = await adminSessionHash(token, env.ADMIN_TOKEN)
  if (!await first(env.DB, 'SELECT token_hash FROM admin_sessions WHERE token_hash = ? AND expires > ?', hash, Date.now())) {
    return fail(401, 'Сессия истекла. Войдите в панель администратора.')
  }
  if (pathname === '/api/admin/logout' && request.method === 'POST') {
    await change(env.DB, 'DELETE FROM admin_sessions WHERE token_hash = ?', hash)
    return json({ ok: true })
  }
  if (request.method === 'GET' && pathname === '/api/admin/state') {
    const state = await config(env)
    const cursor = Number(url.searchParams.get('before'))
    const before = Number.isSafeInteger(cursor) && cursor > 0 ? cursor : Number.MAX_SAFE_INTEGER
    const messages = await chatPage(env, before, PAGE_SIZE, url.searchParams.get('hidden') === 'yes')
    return json({
      chatOpen: state.chatOpen, chatReady: state.chatReady, chatEnabled: state.chatEnabled, supportEnabled: state.supportEnabled,
      ...state.adminSettings, messages: messages.slice(0, PAGE_SIZE),
      next: messages.length > PAGE_SIZE ? messages[PAGE_SIZE - 1].seq : null,
    })
  }
  if (request.method === 'GET' && pathname === '/api/admin/support/central') return await supportBridge.inbox(request, env)
  if (request.method === 'GET' && pathname === '/api/admin/music') {
    const before = Number(url.searchParams.get('before'))
    const beforeId = url.searchParams.get('beforeId')
    const hasCursor = Number.isSafeInteger(before) && before > 0 && idPattern.test(beforeId)
    const items = await rows(env.DB, `SELECT id, song, created FROM music WHERE (created, id) < (?, ?)
      ORDER BY created DESC, id DESC LIMIT ?`,
    hasCursor ? before : Number.MAX_SAFE_INTEGER, hasCursor ? beforeId : '', PAGE_SIZE + 1)
    const next = items.length > PAGE_SIZE ? items[PAGE_SIZE - 1] : null
    return json({ items: items.slice(0, PAGE_SIZE), next: next && { before: next.created, beforeId: next.id } })
  }
  if (request.method === 'POST' && pathname === '/api/admin/broadcast') return await saveBroadcast(request, env)
  if (request.method === 'POST' && pathname === '/api/admin/greetings') return await saveGreetings(request, env)
  if (request.method === 'POST' && pathname === '/api/admin/metrika') {
    const data = await formData(request, 1024)
    const rawId = data?.get('id')
    const id = typeof rawId === 'string' ? rawId.trim() : null
    const enabled = data?.get('enabled')
    const webvisor = data?.get('webvisor')
    if (![enabled, webvisor].every(value => value === 'true' || value === 'false') ||
        (id !== '' && !metrikaId.test(id)) || (enabled === 'true' && !id)) {
      return fail(400, 'Укажите номер счётчика цифрами и проверьте настройки Метрики.')
    }
    await change(env.DB, upsert, 'metrika', JSON.stringify({ id, enabled: enabled === 'true', webvisor: webvisor === 'true' }))
    return json({ ok: true })
  }
  if (request.method === 'POST' && pathname === '/api/admin/support-settings') {
    const data = await formData(request, 1024)
    const enabled = data?.get('enabled')
    if (!['true', 'false'].includes(enabled)) return fail(400, 'Выберите, показывать ли кнопку техподдержки.')
    await change(env.DB, upsert, 'support', enabled === 'true' ? 'open' : 'closed')
    return json({ ok: true })
  }
  if (request.method === 'POST' && pathname === '/api/admin/chat-settings') {
    const data = await formData(request, 8192)
    const chat = data?.get('chat')
    if (!['open', 'closed'].includes(chat)) return fail(400, 'Выберите режим отправки в чат.')
    await change(env.DB, upsert, 'chat', chat)
    return json({ ok: true })
  }
  if (request.method === 'GET' && pathname === '/api/admin/music.csv') {
    const items = await rows(env.DB, 'SELECT song, created FROM music ORDER BY created DESC')
    const csv = value => '"' + (/^[=+\-@\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"'
    const lines = items.map(({ song, created }) => csv(dateFormatter.format(created)) + ';' + csv(song))
    return new Response('\ufeffДата и время (мск);Песня и исполнитель\r\n' + lines.join('\r\n'), { headers: {
      ...security, 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="music-requests.csv"',
    } })
  }
  const photo = pathname.match(/^\/api\/admin\/photo\/([^/]+)$/)
  if (request.method === 'GET' && photo) return await readPhoto(env, photo[1], true)
  const message = pathname.match(/^\/api\/admin\/chat\/([^/]+)$/)
  if (message && request.method === 'PATCH') {
    const id = message[1]
    if (!idPattern.test(id) || !await first(env.DB, 'SELECT id FROM messages WHERE id = ?', id)) {
      return fail(404, 'Сообщение не найдено.')
    }
    const data = await formData(request, 1024)
    const visibility = data?.get('visibility')
    if (!['active', 'hidden'].includes(visibility)) return fail(400, 'Выберите видимость сообщения.')
    const statement = visibility === 'hidden'
      ? 'INSERT OR IGNORE INTO hidden_messages (message_id) VALUES (?)'
      : 'DELETE FROM hidden_messages WHERE message_id = ?'
    await env.DB.batch([
      env.DB.prepare(statement).bind(id),
      env.DB.prepare(upsert).bind('messages_stamp', crypto.randomUUID()),
    ])
    return json({ ok: true })
  }
  if (message && request.method === 'DELETE') {
    const id = message[1]
    if (!idPattern.test(id)) return fail(400, 'Некорректный идентификатор.')
    await env.DB.batch([
      env.DB.prepare('DELETE FROM hidden_messages WHERE message_id = ?').bind(id),
      env.DB.prepare('DELETE FROM photo_chunks WHERE message_id = ?').bind(id),
      env.DB.prepare('DELETE FROM messages WHERE id = ?').bind(id),
      env.DB.prepare(upsert).bind('messages_stamp', crypto.randomUUID()),
    ])
    return json({ ok: true })
  }
  return fail(404, 'Страница не найдена.')
}

export function createWorker(assetResponse, supportBridge = createSupportBridge()) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url)
      const path = url.pathname
      try {
        if (path === '/.well-known/support-bridge.json' && request.method === 'GET') return await supportBridge.proof(request, env)
        if (path.startsWith('/support-api/')) return await supportBridge.handle(request, env)
        if (!path.startsWith('/api/')) {
          if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'Метод не поддерживается.')
          const portal = ['/support', '/support/', '/support.html'].includes(path)
          if (portal) {
            return new Response(null, { status: 302, headers: { Location: supportLink(url.origin), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
          }
          const homepage = path === '/' || path === '/index.html'
          const homepageConfig = homepage ? await config(env) : null
          let policy = csp
          if (homepage) policy = csp.replace("script-src 'self'", "script-src 'self' https://help.megapolis.media/websites/widget/v1.js")
          if (homepage && url.origin === metrikaOrigin) {
            const collectors = 'https://mc.yandex.ru https://mc.yandex.com https://*.mc.yandex.ru https://*.mc.yandex.com'
            const webvisor = 'https://mc.webvisor.com https://mc.webvisor.org'
            policy = policy.replace('https://help.megapolis.media/websites/widget/v1.js',
              'https://help.megapolis.media/websites/widget/v1.js https://mc.yandex.ru/metrika/ https://yastatic.net/s3/metrika/')
              .replace("connect-src 'self'", "connect-src 'self' " + collectors + ' ' + webvisor + ' wss://mc.yandex.ru wss://mc.webvisor.com wss://mc.webvisor.org')
              .replace("img-src 'self'", "img-src 'self' " + collectors)
              .replace('frame-src ', "worker-src 'self' blob:; frame-src blob: https://mc.yandex.ru " + webvisor + ' ')
          }
          if (['/admin', '/admin/', '/admin.html'].includes(path)) {
            policy = csp.replace("img-src 'self'", "img-src 'self' blob:").replace("frame-src ", "frame-src 'self' ")
          }
          if (path === '/metrika-probe.html') policy = metrikaProbePolicy
          const asset = await assetResponse(path, request.method, { ...security, 'Content-Security-Policy': policy }, request.headers.get('Range'))
          if (!asset) return fail(404, 'Страница не найдена.')
          if (request.method === 'GET' && homepageConfig && !homepageConfig.supportEnabled) {
            // Apply the stored setting before paint, including when JavaScript is unavailable.
            return new Response((await asset.text()).replaceAll('data-support-open', 'data-support-open hidden'), { status: asset.status, headers: asset.headers })
          }
          return asset
        }
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          const origin = request.headers.get('Origin')
          if ((origin && origin !== url.origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site') {
            return fail(403, 'Запрос с другого сайта отклонён.')
          }
        }
        if (path === '/api/config' && request.method === 'GET') {
          const { adminSettings, chatReady, chatEnabled, ...publicConfig } = await config(env)
          const { id, webvisor, enabled } = adminSettings.metrika
          const response = json({ ...publicConfig,
            metrika: enabled && url.origin === metrikaOrigin ? { id, webvisor, origin: metrikaOrigin } : null,
            supportWidgetOrigin: publicConfig.supportEnabled ? supportBridge.widgetOrigin(request, env) : null })
          if (!/(?:^|;\s*)rusal_client=[a-f0-9-]{36}(?:;|$)/.test(request.headers.get('Cookie') || '')) {
            const secure = url.protocol === 'https:' ? '; Secure' : ''
            response.headers.set('Set-Cookie', 'rusal_client=' + crypto.randomUUID() + '; Path=/; Max-Age=86400; HttpOnly; SameSite=Lax' + secure)
          }
          return response
        }
        if (!env.DB) return fail(503, 'Хранилище временно недоступно.')
        if (path.startsWith('/api/admin/')) return await admin(request, env, url, supportBridge)
        if (path === '/api/music' && request.method === 'POST') return await submitMusic(request, env, Date.now())
        if (path === '/api/chat' && request.method === 'POST') return await submitChat(request, env, Date.now())
        if (path === '/api/chat' && request.method === 'GET') return await listChat(env, url)
        if (path.startsWith('/api/photo/') && request.method === 'GET') return await readPhoto(env, path.split('/').at(-1))
        return fail(404, 'Страница не найдена.')
      } catch (error) {
        console.error(error.name, error.message)
        return fail(503, 'Сервис временно недоступен. Попробуйте ещё раз.')
      }
    },
  }
}
