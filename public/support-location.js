// Public navigation only. Credentials stay on the Megapolis Media server.
export const supportPortalUrl = 'https://rusal.knzteam.ru/support'

export function isSupportHost(origin) {
  return origin === new URL(supportPortalUrl).origin
}
