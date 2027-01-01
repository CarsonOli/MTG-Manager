import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'

export type ReadCard = { name: string; uncertain: boolean }
type ReviewCard = { id: number; original: string; name: string; include: boolean; needsCheck: boolean }
type Props = {
  result: ReadCard[][]
  catalog: Map<string, string> | null
  photo: string
  onAdd: (names: string[]) => void
}

// Review physical slots in photo order. Merge repeated names only once the batch joins the draft.
export function ScanReview({ result, catalog, photo, onAdd }: Props) {
  const nextId = useRef(result.reduce((count, col) => count + col.length, 0))
  const [columns, setColumns] = useState<ReviewCard[][]>(() => {
    let id = 0
    return result.map(col => col.map(card => {
      const exact = catalog?.get(card.name.trim().toLowerCase())
      return { id: id++, name: exact ?? card.name, original: card.name, include: true, needsCheck: card.uncertain || !exact }
    }))
  })
  const [column, setColumn] = useState(() => Math.max(0, columns.findIndex(col => col.some(row => row.needsCheck))))
  const [checksOnly, setChecksOnly] = useState(false)
  const lastRow = useRef<number | null>(null)
  const rows = useRef(new Map<number, HTMLInputElement>())
  const zoom = useRef<HTMLDialogElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => { title.current?.focus() }, [])
  const included = columns.flat().filter(card => card.include)
  const unresolved = included.filter(card => card.needsCheck)

  function change(id: number, patch: Partial<ReviewCard>) {
    setColumns(previous => previous.map((col, index) => index !== column ? col :
      col.map(row => row.id === id ? { ...row, ...patch } : row)))
  }

  function focusRow(index: number, id: number) {
    setColumn(index)
    lastRow.current = id
    requestAnimationFrame(() => rows.current.get(id)?.focus())
  }

  // Search cyclically, including later columns. Confirmation or exclusion may remove the current row.
  function nextCheck(afterId: number | null, skipCurrent = false) {
    const slots = columns.flatMap((col, index) => col.map(row => ({ row, index })))
    const start = slots.findIndex(slot => slot.row.id === afterId) + 1
    const next = [...slots.slice(start), ...slots.slice(0, start)].find(({ row }) =>
      row.include && row.needsCheck && (!skipCurrent || row.id !== afterId))
    if (next) focusRow(next.index, next.row.id)
    else requestAnimationFrame(() => addButton.current?.focus())
  }

  function insert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const position = Number(new FormData(event.currentTarget).get('position'))
    const id = nextId.current++
    const row = { id, original: '', name: '', needsCheck: true, include: true }
    setColumns(previous => previous.map((col, index) => index === column ?
      [...col.slice(0, position), row, ...col.slice(position)] : col))
    focusRow(column, id)
  }

  return <section className="review-panel" aria-labelledby="review-title">
    <h3 id="review-title" ref={title} tabIndex={-1}>Review photo</h3>
    <p role="status">{included.length} included · {unresolved.length} {unresolved.length === 1 ? 'title' : 'titles'} to check</p>
    <div className="review-tools">
      <label>Photo column<select value={column} onChange={e => { setColumn(Number(e.target.value)); lastRow.current = null }}>
        {columns.map((col, index) => <option key={index} value={index}>Column {index + 1} · {col.filter(r => r.include).length} included · {col.filter(r => r.include && r.needsCheck).length} to check</option>)}
      </select></label>
      <button className="button-secondary" disabled={!unresolved.length} onClick={() => nextCheck(lastRow.current)}>Next title to check</button>
      <label>Show<select value={checksOnly ? 'checks' : 'all'} onChange={e => setChecksOnly(e.target.value === 'checks')}>
        <option value="all">All rows</option><option value="checks">Titles to check</option>
      </select></label>
    </div>
    <div className="review-workspace">
      <figure className="review-evidence">
        <div className="review-crop">
          <img src={photo} alt={`Photo detail for column ${column + 1}`} style={{
            width: `${columns.length * 100}%`, transform: `translateX(-${100 * column / columns.length}%)`,
          }} />
        </div>
        <figcaption>Column {column + 1} of {columns.length}</figcaption>
        <button className="button-secondary" onClick={() => zoom.current?.showModal()}>View full photo</button>
      </figure>
      <div className="review-rows">
        {columns[column].map((card, index) => {
          if (checksOnly && (!card.include || !card.needsCheck)) return null
          const exact = catalog?.get(card.name.trim().toLowerCase())
          return <div key={card.id} className="review-row" onFocus={() => { lastRow.current = card.id }}>
            <label className="review-include"><input type="checkbox" checked={card.include}
              aria-label={`Include column ${column + 1}, row ${index + 1}`} onChange={e => {
                change(card.id, { include: e.target.checked })
                if (!e.target.checked && checksOnly) nextCheck(card.id, true)
              }} />Row {index + 1} · {card.include ? card.needsCheck ? 'Check title' : 'Included' : 'Excluded'}</label>
            {card.needsCheck && card.original && <small>Read as “{card.original}”</small>}
            <input ref={node => { if (node) rows.current.set(card.id, node); else rows.current.delete(card.id) }}
              aria-label={`Column ${column + 1}, row ${index + 1} title`} value={card.name} maxLength={250}
              placeholder="Enter the missing title" disabled={!card.include} onChange={e => {
                change(card.id, { name: e.target.value, needsCheck: true })
              }} />
            {card.include && card.needsCheck && <button className="button-secondary" disabled={!card.name.trim()}
              onClick={() => { change(card.id, { name: exact ?? card.name.trim(), needsCheck: false }); nextCheck(card.id, true) }}>
              {exact ? 'Confirm title' : 'Keep entered title'}</button>}
          </div>
        })}
        {checksOnly && !columns[column].some(row => row.include && row.needsCheck) &&
          <p>No titles to check in this column. Choose All rows to compare it with the photo.</p>}
        <form className="scan-actions" onSubmit={insert}>
          <label>Insert missing card<select key={`${column}-${columns[column].length}`} name="position" defaultValue={columns[column].length}>
            {columns[column].map((row, index) => <option key={row.id} value={index}>Before row {index + 1}</option>)}
            <option value={columns[column].length}>After last row</option>
          </select></label>
          <button type="submit" className="button-secondary">Insert card</button>
        </form>
      </div>
    </div>
    <dialog className="photo-zoom" ref={zoom} aria-label="Full-size scan photo" onClose={() => {
      const row = lastRow.current === null ? null : rows.current.get(lastRow.current)
      if (row && !row.disabled) row.focus()
    }}>
      <form method="dialog"><button className="button-primary" autoFocus>Close photo</button></form>
      <img src={photo} alt="Full-size original card layout" />
    </dialog>
    <button ref={addButton} className="button-primary" disabled={!included.length} onClick={() => {
      const blank = columns.findIndex(col => col.some(row => row.include && !row.name.trim()))
      if (blank >= 0) {
        const row = columns[blank].find(row => row.include && !row.name.trim())!
        focusRow(blank, row.id)
        return
      }
      if (unresolved.length) { nextCheck(null); return }
      onAdd(included.map(card => card.name.trim()))
    }}>{unresolved.length ? 'Review remaining titles' : `Add ${included.length} ${included.length === 1 ? 'card' : 'cards'} to draft`}</button>
  </section>
}
