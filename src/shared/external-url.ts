export function externalUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 8192 || /[\x00-\x20\x7f]/.test(value))
    throw new Error('This link is invalid.')
  const url = URL.parse(value)
  if (!url || !['https:', 'http:', 'mailto:'].includes(url.protocol))
    throw new Error('This link type is not supported.')
  if (url.username || url.password) throw new Error('Links with embedded credentials are blocked.')
  return url.href
}
