import type { IpcRequests } from '../shared/types'
import { isMarkId, isMarkKey, isPdfMark } from '../shared/marks'
import { MAX_OPEN_DOCUMENTS } from '../shared/limits'
import { externalUrl } from '../shared/external-url'

export const productionCSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' blob:; worker-src 'self'; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

export function validateArguments(channel: keyof IpcRequests, args: unknown[]) {
  const oneArgument = [
    'open-dropped',
    'reopen',
    'read-document',
    'list-marks',
    'watch-documents',
    'save-session',
    'ready-to-close',
    'clear-recent',
    'open-external',
    'restart',
    'set-compact',
  ].includes(channel)
  const twoArguments = channel === 'save-mark' || channel === 'delete-mark'
  if (args.length !== (twoArguments ? 2 : oneArgument ? 1 : 0))
    throw new Error('Invalid request arguments')
  const value = args[0]
  if ((channel === 'list-marks' || twoArguments) && !isMarkKey(value))
    throw new Error('Invalid PDF fingerprint')
  if (channel === 'save-mark' && !isPdfMark(args[1])) throw new Error('Invalid PDF mark')
  if (channel === 'delete-mark' && !isMarkId(args[1])) throw new Error('Invalid PDF mark ID')
  if (channel === 'watch-documents') {
    if (
      !Array.isArray(value) ||
      value.length > MAX_OPEN_DOCUMENTS ||
      Array.from(value).some(
        (item) =>
          !item ||
          typeof item.id !== 'string' ||
          !/^[a-f0-9]{32}$/.test(item.id) ||
          (item.revision !== undefined &&
            (typeof item.revision !== 'string' || item.revision.length > 256)),
      )
    )
      throw new Error('Invalid watched documents')
  }
  if (channel === 'reopen' || channel === 'read-document') {
    if (typeof value !== 'string' || !/^[a-f0-9]{32}$/.test(value))
      throw new Error('Invalid document handle')
  }
  if (channel === 'restart' && typeof value !== 'boolean') throw new Error('Invalid restart')
  if (channel === 'set-compact' && typeof value !== 'boolean')
    throw new Error('Invalid compact mode')
  if (
    channel === 'open-dropped' &&
    (!Array.isArray(value) ||
      value.length > MAX_OPEN_DOCUMENTS ||
      Array.from(value).some((path) => typeof path !== 'string' || path.length > 32768))
  )
    throw new Error('Invalid file selection')
  if (channel === 'open-external') externalUrl(value)
  // Session structures are normalized by sanitizeSession at the storage boundary.
}
