const key = process.env.RUSAL_SUPPORT_API_KEY?.trim() || ''
const base = new URL(process.env.RUSAL_SUPPORT_API_URL || 'https://help.megapolis.media/websites/api/v1')
const site = new URL(process.env.RUSAL_SUPPORT_SITE_ORIGIN || process.env.PUBLIC_ORIGIN || '')
if (!/^[A-Za-z0-9_-]{20,512}$/.test(key) || !/\/api\/v1\/?$/.test(base.pathname) || site.pathname !== '/') {
  throw Error('Проверьте серверную конфигурацию подключения поддержки.')
}
for (const url of [base, site]) {
  const local = process.env.RUSAL_SUPPORT_LOCAL_TEST === '1' && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) throw Error('Проверьте HTTPS-адреса подключения поддержки.')
}
const response = await fetch(base.href.replace(/\/$/, '') + '/register', {
  method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
  headers: { Authorization: 'Bearer ' + key, 'X-Support-Origin': site.origin, 'Content-Type': 'application/json' },
  body: JSON.stringify({ origin: site.origin, name: 'РУСАЛ FM' }),
})
if (!response.ok) throw Error('Регистрация поддержки вернула HTTP ' + response.status + '. Проверьте конфигурацию интеграции.')
const { domain } = await response.json()
if (domain?.status !== 'healthy' || !domain.verifiedAt) throw Error('Платформа ещё не подтвердила мост. Проверьте origin и /.well-known/support-bridge.json.')
console.log(JSON.stringify({ origin: site.origin, status: domain.status, verifiedAt: domain.verifiedAt }))
