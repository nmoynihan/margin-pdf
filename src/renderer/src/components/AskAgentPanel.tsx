import { useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import {
  MAX_CHATGPT_PDF_BYTES,
  MAX_CHATGPT_QUESTION,
  type ChatGPTDesktop,
  type ChatGPTExcerpt,
  type ChatGPTSession,
} from '../../../shared/chatgpt'
import type { DocumentDescriptor } from '../../../shared/types'
import { readerHost } from '../host'
import { IconButton } from './Controls'

export function AskAgentPanel({
  chatgpt,
  descriptor,
  fingerprint,
  excerpt,
  onClose,
}: {
  chatgpt: ChatGPTDesktop
  descriptor: DocumentDescriptor
  fingerprint: string
  excerpt?: ChatGPTExcerpt
  onClose: () => void
}) {
  const title = useId()
  const input = useRef<HTMLTextAreaElement>(null)
  const request = useRef<string | undefined>(undefined)
  const answerView = useRef<HTMLDivElement>(null)
  const [session, setSession] = useState<ChatGPTSession>()
  const [accountAction, setAccountAction] = useState<'connect' | 'disconnect'>()
  const [question, setQuestion] = useState('')
  const [includePdf, setIncludePdf] = useState(false)
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const pdfFits = descriptor.size <= MAX_CHATGPT_PDF_BYTES
  const canAsk = Boolean(session?.planEnabled && !busy && !accountAction && (excerpt || includePdf))

  const showError = (reason: unknown) => {
    setError(
      (reason as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, ''),
    )
  }
  useEffect(() => {
    let mounted = true
    const unsubscribe = chatgpt.onAnswer(({ id, text }) => {
      if (id === request.current) setAnswer((current) => current + text)
    })
    void chatgpt
      .session()
      .then((value) => {
        if (mounted) setSession(value)
      })
      .catch((reason) => {
        if (mounted) showError(reason)
      })
    return () => {
      mounted = false
      unsubscribe()
      if (request.current) {
        const id = request.current
        request.current = undefined
        void chatgpt.stop(id).catch(() => {})
      }
    }
  }, [chatgpt])
  useEffect(() => {
    const prior = document.activeElement
    input.current?.focus({ preventScroll: true })
    return () => {
      if (prior instanceof HTMLElement) prior.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    const view = answerView.current
    if (view) view.scrollTop = view.scrollHeight
  }, [answer])

  async function manageAccount(action: 'connect' | 'disconnect') {
    setAccountAction(action)
    setError('')
    try {
      if (action === 'connect') {
        setSession(await chatgpt.connect())
      } else {
        const revoked = await chatgpt.disconnect()
        setSession(await chatgpt.session())
        if (!revoked)
          setError('Signed out on this device. You can confirm access removal in ChatGPT settings.')
      }
    } catch (reason) {
      showError(reason)
    } finally {
      setAccountAction(undefined)
    }
  }

  async function ask(value: string) {
    const prompt = value.trim()
    if (!canAsk || request.current || !prompt) return
    const id = crypto.randomUUID()
    request.current = id
    setBusy(true)
    setAnswer('')
    setError('')
    setStatus(includePdf ? 'Sending PDF to ChatGPT…' : 'Waiting for ChatGPT…')
    try {
      await chatgpt.ask({
        id,
        question: prompt,
        excerpt,
        pdf: includePdf ? { documentId: descriptor.id, fingerprint } : undefined,
      })
      if (request.current === id) {
        setStatus('Answer complete.')
        setIncludePdf(false)
      }
    } catch (reason) {
      if (request.current === id) {
        showError(reason)
        setStatus('')
        void chatgpt
          .session()
          .then(setSession)
          .catch(() => {})
      }
    } finally {
      if (request.current === id) {
        request.current = undefined
        setBusy(false)
      }
    }
  }

  return (
    <aside
      className="ask-agent-panel"
      aria-labelledby={title}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <header>
        <h2 id={title}>Ask agent</h2>
        <IconButton icon={X} label="Close Ask agent" onClick={onClose} />
      </header>
      <div className="ask-agent-connection">
        {session?.account && (
          <span className="ask-agent-account" title={session.account}>
            {session.account}
          </span>
        )}
        {session?.planEnabled ? (
          <>
            <button
              type="button"
              className="text-button"
              disabled={busy || Boolean(accountAction)}
              onClick={() => void manageAccount('disconnect')}
            >
              {accountAction === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}
            </button>
            {!session.saved && <p>Connected for this app session.</p>}
          </>
        ) : accountAction === 'connect' ? (
          <>
            <p role="status">Finish connecting in your browser.</p>
            <button
              type="button"
              className="text-button"
              onClick={() => void chatgpt.cancelConnect().catch(showError)}
            >
              Cancel sign-in
            </button>
          </>
        ) : (
          <>
            <p>
              {session?.account
                ? 'Enable ChatGPT plan usage to send questions.'
                : 'Use an eligible ChatGPT Plus or Pro plan to ask about this paper.'}
            </p>
            <button
              type="button"
              className="chatgpt-connect"
              onClick={() => void manageAccount('connect')}
            >
              {session?.account ? 'Enable plan usage' : 'Continue with ChatGPT'}
            </button>
            {session?.account && (
              <button
                type="button"
                className="text-button"
                disabled={Boolean(accountAction)}
                onClick={() => void manageAccount('disconnect')}
              >
                Disconnect
              </button>
            )}
          </>
        )}
        {session?.account && (
          <button
            type="button"
            className="text-button"
            onClick={() =>
              void readerHost().openExternal('https://chatgpt.com/settings/usage').catch(showError)
            }
          >
            Manage usage
          </button>
        )}
      </div>
      {excerpt && (
        <details className="ask-agent-excerpt" open>
          <summary>
            Selected text · {excerpt.pages.includes('–') ? 'pages' : 'page'} {excerpt.pages}
          </summary>
          <blockquote>{excerpt.text}</blockquote>
        </details>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void ask(question)
        }}
      >
        <label className="ask-agent-question">
          Question
          <textarea
            ref={input}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            placeholder={
              excerpt
                ? 'What would you like to know about this passage?'
                : 'What would you like to know about this PDF?'
            }
            maxLength={MAX_CHATGPT_QUESTION}
            rows={3}
            required
          />
        </label>
        <label className="ask-agent-include">
          <input
            type="checkbox"
            checked={includePdf}
            disabled={!pdfFits || busy}
            onChange={(event) => setIncludePdf(event.target.checked)}
          />
          Include entire PDF
        </label>
        <p className="ask-agent-scope">
          {!pdfFits
            ? 'PDFs sent to ChatGPT must be under 50 MB.'
            : includePdf
              ? 'Sends “' +
                descriptor.name +
                '” to OpenAI with your question' +
                (excerpt ? ' and the selected text.' : '.')
              : excerpt
                ? 'Sends the selected text and your question to OpenAI.'
                : 'Select “Include entire PDF” to send this paper to OpenAI.'}
        </p>
        <div className="ask-agent-actions">
          {busy ? (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                if (!request.current) return
                const id = request.current
                request.current = undefined
                setBusy(false)
                setStatus('Answer stopped.')
                void chatgpt.stop(id).catch(showError)
              }}
            >
              Stop
            </button>
          ) : (
            <>
              {excerpt && (
                <button
                  type="button"
                  className="text-button"
                  disabled={!canAsk}
                  onClick={() => void ask('Explain this passage in plain language.')}
                >
                  Explain this
                </button>
              )}
              <button
                type="submit"
                className="primary-button"
                disabled={!canAsk || !question.trim()}
              >
                Ask ChatGPT
              </button>
            </>
          )}
        </div>
      </form>
      {error && (
        <p className="ask-agent-message" role="alert">
          {error}
        </p>
      )}
      <p className="ask-agent-message" role="status">
        {busy && answer ? 'ChatGPT is answering…' : status}
      </p>
      {answer && (
        <div className="ask-agent-answer" aria-label="ChatGPT answer" tabIndex={0} ref={answerView}>
          {answer}
        </div>
      )}
    </aside>
  )
}
