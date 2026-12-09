import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { MAX_MARK_NOTE, type PdfMark } from '../../../shared/marks'
import { readerHost } from '../host'
import type { MarkSelection } from '../pdf/marks'
import { IconButton } from './Controls'

const noMarks: PdfMark[] = []

export function useDocumentMarks(key?: string) {
  const [state, setState] = useState<{ key: string; marks: PdfMark[]; error: string }>()
  const refresh = useRef<() => Promise<void>>(async () => {})
  useEffect(() => {
    const store = readerHost().marks
    if (!key || !store) return
    let active = true
    let requested = 0
    const read = async () => {
      const request = ++requested
      try {
        const marks = await store.list(key)
        if (active && request === requested) setState({ key, marks, error: '' })
      } catch (reason) {
        if (active && request === requested)
          setState((previous) => ({
            key,
            marks: previous?.key === key ? previous.marks : noMarks,
            error: (reason as Error).message,
          }))
      }
    }
    refresh.current = read
    const unwatch = store.watch?.(key, () => void read())
    void read()
    return () => {
      active = false
      unwatch?.()
    }
  }, [key])
  return {
    marks: state?.key === key ? (state?.marks ?? noMarks) : noMarks,
    error: state?.key === key ? (state?.error ?? '') : '',
    loading: Boolean(key && state?.key !== key),
    refresh,
  }
}

export function MarksDialog({
  marks,
  initialSelection,
  page,
  loadError,
  loading,
  onSave,
  onDelete,
  onNavigate,
  onClose,
}: {
  marks: PdfMark[]
  initialSelection?: MarkSelection
  page: number
  loadError: string
  loading: boolean
  onSave: (mark: PdfMark) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onNavigate: (mark: PdfMark) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [selection, setSelection] = useState(initialSelection)
  const [editing, setEditing] = useState<PdfMark>()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      previous?.focus({ preventScroll: true })
    }
  }, [])
  const reset = () => {
    setEditing(undefined)
    setNote('')
  }
  const mutate = async (action: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const save = (text: string) =>
    mutate(async () => {
      const mark: PdfMark = editing ?? {
        id: crypto.randomUUID(),
        pages: selection?.pages ?? [{ page, rects: [] }],
        quote: selection?.quote ?? '',
        note: '',
      }
      await onSave({ ...mark, note: text.trim() })
      if (!editing) setSelection(undefined)
      reset()
    })
  const pageLabel = (mark: PdfMark) => {
    const first = mark.pages[0].page
    return mark.pages.length === 1 ? `Page ${first}` : `Pages ${first}–${mark.pages.at(-1)!.page}`
  }
  return (
    <dialog
      ref={dialog}
      className="marks-dialog"
      aria-labelledby="marks-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
    >
      <header>
        <h2 id="marks-title">Highlights and notes</h2>
        <IconButton icon={X} label="Close highlights and notes" onClick={onClose} disabled={busy} />
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void save(note)
        }}
      >
        {(editing?.quote || (!editing && selection?.quote)) && (
          <blockquote>{editing?.quote || selection?.quote}</blockquote>
        )}
        <label>
          {editing ? 'Edit note' : selection ? 'Note on selected text' : `Note on page ${page}`}
          <textarea
            ref={input}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={MAX_MARK_NOTE}
            rows={3}
          />
        </label>
        <div className="mark-actions">
          {editing ? (
            <button type="button" className="text-button" disabled={busy} onClick={reset}>
              Cancel edit
            </button>
          ) : (
            <button
              type="button"
              className="text-button"
              disabled={!selection || busy || loading || Boolean(loadError)}
              onClick={() => void save('')}
            >
              Save highlight
            </button>
          )}
          <button
            type="submit"
            className="primary-button"
            disabled={
              busy ||
              loading ||
              Boolean(loadError) ||
              (!note.trim() && !editing?.pages[0].rects.length)
            }
          >
            {editing ? 'Save changes' : 'Save note'}
          </button>
        </div>
      </form>
      {(error || loadError) && <p role="alert">{error || loadError}</p>}
      {loading ? (
        <p role="status">Loading highlights and notes…</p>
      ) : marks.length ? (
        <ul className="saved-marks" aria-label="Saved highlights and notes">
          {[...marks]
            .sort((a, b) => a.pages[0].page - b.pages[0].page)
            .map((mark) => (
              <li key={mark.id}>
                <div className="mark-actions">
                  <button
                    className="text-button mark-page"
                    onClick={() => onNavigate(mark)}
                    disabled={busy}
                  >
                    {pageLabel(mark)}
                  </button>
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() => {
                      setEditing(mark)
                      setNote(mark.note)
                      input.current?.focus()
                    }}
                  >
                    {mark.note ? 'Edit note' : 'Add note'}
                  </button>
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() =>
                      void mutate(async () => {
                        await onDelete(mark.id)
                        if (editing?.id === mark.id) reset()
                      })
                    }
                  >
                    Delete {mark.quote ? 'highlight' : 'note'}
                  </button>
                </div>
                {mark.quote && <blockquote>{mark.quote}</blockquote>}
                {mark.note && <p>{mark.note}</p>}
              </li>
            ))}
        </ul>
      ) : (
        !loadError && <p>Select text in the PDF to save a highlight.</p>
      )}
    </dialog>
  )
}
