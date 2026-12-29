import type { IpcRequests } from '../shared/types'
import { isMarkId, isMarkKey, isPdfMark } from '../shared/marks'
import { MAX_OPEN_DOCUMENTS } from '../shared/limits'
import { externalUrl } from '../shared/external-url'
import { MAX_CHATGPT_EXCERPT, MAX_CHATGPT_QUESTION } from '../shared/chatgpt'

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
    'chatgpt-ask',
    'chatgpt-stop',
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
  if (channel === 'chatgpt-ask') validateChatGPTQuestion(value)
  if (channel === 'chatgpt-stop' && !isMarkId(value)) throw new Error('Invalid request ID')
  // Session structures are normalized by sanitizeSession at the storage boundary.
}

function validateChatGPTQuestion(value: unknown) {
  const item = asRecord(value)
  if (
    !item ||
    !isMarkId(item.id) ||
    !isShortText(item.question, MAX_CHATGPT_QUESTION) ||
    (item.excerpt === undefined && item.pdf === undefined)
  )
    throw new Error('Invalid ChatGPT question')
  if (item.excerpt !== undefined) {
    const excerpt = asRecord(item.excerpt)
    if (
      !excerpt ||
      !isShortText(excerpt.text, MAX_CHATGPT_EXCERPT) ||
      typeof excerpt.pages !== 'string' ||
      !/^\d{1,8}(–\d{1,8})?$/.test(excerpt.pages)
    )
      throw new Error('Invalid PDF excerpt')
  }
  if (item.pdf !== undefined) {
    const pdf = asRecord(item.pdf)
    if (
      !pdf ||
      typeof pdf.documentId !== 'string' ||
      !/^[a-f0-9]{32}$/.test(pdf.documentId) ||
      !isMarkKey(pdf.fingerprint)
    )
      throw new Error('Invalid PDF attachment')
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function isShortText(value: unknown, max: number) {
  return typeof value === 'string' && value.length <= max && value.trim().length > 0
}
