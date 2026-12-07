import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Readable } from 'node:stream'
import { createWorker } from '../server/worker.mjs'
import { entryFor, assetHeaders, videoAssetResponse } from '../server/assets.mjs'

const databasePath = process.env.DATABASE_PATH || '.data/local.sqlite'
mkdirSync(dirname(databasePath), { recursive: true })
const database = new DatabaseSync(databasePath)
const publicOrigin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : null
for (const migration of ['0000_initial', '0001_chat_moderation', '0002_admin_sessions', '0003_support_bridge']) {
  database.exec(readFileSync(new URL('../drizzle/' + migration + '.sql', import.meta.url), 'utf8'))
}
if (!database.prepare("PRAGMA table_info(music)").all().some(column => column.name === 'visitor')) {
  database.exec("ALTER TABLE music ADD COLUMN visitor TEXT NOT NULL DEFAULT ''")
}

function statement(sql, params = []) {
  const prepared = database.prepare(sql)
  return {
    bind: (...values) => statement(sql, values.map(value => value instanceof ArrayBuffer ? new Uint8Array(value) : value)),
    first: async () => prepared.get(...params) ?? null,
    all: async () => ({ results: prepared.all(...params) }),
    run: async () => ({ meta: prepared.run(...params) }),
  }
}

const DB = {
  prepare: statement,
  async batch(statements) {
    database.exec('BEGIN')
    try {
      const results = await Promise.all(statements.map(item => item.run()))
      database.exec('COMMIT')
      return results
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  },
}

const worker = createWorker(async (path, method, headers, range) => {
  const entry = entryFor(path)
  if (!entry) return null
  let bytes
  try {
    bytes = await readFile(new URL('../public' + entry, import.meta.url))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  const responseHeaders = assetHeaders(entry, headers)
  if (entry.endsWith('.mp4')) return videoAssetResponse(bytes, method, responseHeaders, range)
  return new Response(method === 'HEAD' ? null : bytes, { headers: responseHeaders })
})

let queue = Promise.resolve()
const arguments_ = process.argv.slice(2)
const portIndex = arguments_.indexOf('--port')
const port = Number(portIndex >= 0 ? arguments_[portIndex + 1] : process.env.PORT || 3000)
createServer((incoming, outgoing) => {
  const perform = async () => {
    const method = incoming.method
    const origin = publicOrigin || 'http://' + incoming.headers.host
    const request = new Request(origin + incoming.url, {
      method, headers: incoming.headers,
      ...(['GET', 'HEAD'].includes(method) ? {} : { body: Readable.toWeb(incoming), duplex: 'half' }),
    })
    const response = await worker.fetch(request, { ...process.env, DB })
    outgoing.writeHead(response.status, Object.fromEntries(response.headers))
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing)
    else outgoing.end()
  }
  queue = queue.then(perform).catch(error => {
    console.error(error)
    if (!outgoing.headersSent) outgoing.writeHead(500)
    outgoing.end('Ошибка сервера')
  })
}).listen(port, process.env.HOST || '127.0.0.1', () => console.log('Preview listening on port ' + port))
