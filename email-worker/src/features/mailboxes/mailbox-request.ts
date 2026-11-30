export async function mailboxRequestObject(request: Request, maxBytes = 4096): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader()
  if (!reader) return {}
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false })
  let bytes = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return {}
      }
      text += decoder.decode(value, { stream: true })
    }
    const value = JSON.parse(text + decoder.decode()) as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  } catch {
    return {}
  } finally {
    reader.releaseLock()
  }
}
