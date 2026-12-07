// Public navigation only: no API key or private visitor data belongs in these URLs.
export const supportPortalUrl = 'https://help.megapolis.media/websites/'

export function supportLink(source) {
  const destination = new URL(supportPortalUrl)
  try {
    const site = new URL(source)
    if (['http:', 'https:'].includes(site.protocol)) destination.searchParams.set('domain', site.hostname)
  } catch { /* The public form remains available without a source address. */ }
  return destination.href
}
