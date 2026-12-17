import { useEffect, useRef, useState } from 'react'
import { apiRequest } from './api'
import { CardCamera } from './CardCamera'
import { getCardNameCatalog } from './scryfall'

type ReadCard = { name: string; uncertain: boolean }
type ReviewCard = ReadCard & { include: boolean }

// The provider returns physical slots. Group quantities only after the player checks the photo.
export function PhotoImport({ path, token, onAdd, onCancel }: {
  path: string; token: string; onAdd: (names: string[]) => void; onCancel: () => void
}) {
  const [method, setMethod] = useState<'openai' | 'device'>('openai')
  const [columnCount, setColumnCount] = useState(4)
  const [progress, setProgress] = useState('')
  const [camera, setCamera] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [columns, setColumns] = useState<ReviewCard[][]>([])
  const active = useRef<AbortController | null>(null)

  useEffect(() => () => active.current?.abort(), [])
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  function choose(next: File) {
    setCamera(false)
    setError('')
    if (next.size > 12 * 1024 * 1024 || !next.size) {
      setError('Choose a photo between 1 byte and 12 MB.')
      return
    }
    setFile(next)
    setColumns([])
    setNotice('')
  }

  async function scan() {
    if (!file || busy) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    setNotice('')
    try {
      let result: { columns: ReadCard[][] }
      let catalog: Map<string, string> | null
      const getCatalog = () => getCardNameCatalog(AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      if (method === 'device') {
        setProgress('Loading the English card catalog…')
        catalog = await getCatalog().catch(() => null)
        if (!catalog) throw new Error('On-device scanning needs the English card catalog. Check your connection and retry.')
        const { scanOnDevice } = await import('./localCardScan')
        result = await scanOnDevice(file, columnCount, catalog, controller.signal, setProgress)
      } else {
        const form = new FormData()
        form.append('image', file)
        result = await apiRequest<{ columns: ReadCard[][] }>(path + '/scan', token, {
          method: 'POST', body: form, signal: controller.signal,
        })
        catalog = await getCatalog().catch(() => null)
      }
      if (controller.signal.aborted) return
      if (!result.columns.some(col => col.length)) {
        setNotice('No card titles found. Try a closer photo with the names exposed.')
        return
      }
      if (!catalog) setNotice('Card-name lookup is unavailable. Check the spellings before adding these cards.')
      setColumns(result.columns.map(col => col.map(card => {
        const exact = catalog?.get(card.name.toLowerCase())
        return { name: exact ?? card.name, uncertain: card.uncertain || !exact, include: true }
      })))
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Scan failed. Try again.')
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }

  function change(c: number, r: number, patch: Partial<ReviewCard>) {
    setColumns(old => old.map((col, i) => i === c
      ? col.map((card, j) => j === r ? { ...card, ...patch } : card) : col))
  }

  const included = columns.flat().filter(card => card.include)
  return <section className="photo-import" aria-label="Import cards from a photo">
    <h3>Import from a photo</h3>
    <p>Overlap cards in even columns with the full names visible. Fill the frame and angle the light away from shiny sleeves.</p>
    <div className="scan-actions">
      <button className="button-secondary" disabled={busy} onClick={() => setCamera(true)}>Take photo</button>
      <label className="scan-upload">Upload photo
        <input disabled={busy} type="file" accept="image/jpeg,image/png,image/webp"
          onChange={e => { const next = e.target.files?.[0]; if (next) choose(next); e.target.value = '' }} /></label>
    </div>
    {camera && <CardCamera onCapture={choose} onClose={() => setCamera(false)} />}
    {file && preview && <figure><a href={preview} target="_blank" rel="noreferrer" aria-label="Open full-size photo">
      <img className="scan-preview" src={preview} alt="Selected card layout" /></a></figure>}
    {file && !columns.length && <fieldset className="scan-options" disabled={busy}>
      <legend>Recognition method</legend>
      <label><input type="radio" name="scan-method" checked={method === 'openai'}
        onChange={() => setMethod('openai')} /> OpenAI vision</label>
      <label><input type="radio" name="scan-method" checked={method === 'device'}
        onChange={() => setMethod('device')} /> On-device text scan</label>
      {method === 'device' && <label>Columns in your photo
        <select value={columnCount} onChange={e => setColumnCount(Number(e.target.value))}>
          {Array.from({ length: 10 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
        </select>
        <small>Use evenly spaced columns with clear, upright English titles. Your photo stays on this device.</small>
      </label>}
    </fieldset>}
    {file && !columns.length && <button className="button-primary" onClick={scan} aria-busy={busy} disabled={busy || camera}>
      {busy ? 'Reading card titles…' : method === 'device' ? 'Scan on this device' : 'Scan photo with OpenAI'}</button>}
    {columns.length > 0 && <button className="button-secondary" onClick={() => {
      if (window.confirm('Discard this scan review and scan the same photo again?')) {
        setColumns([])
        setNotice('')
      }
    }}>Rescan this photo</button>}
    {busy && method === 'device' && <p role="status">{progress}</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
    {columns.length > 0 && <>
      <h4>Review {columns.flat().length} cards</h4>
      <p>Compare each column with your photo. Edit titles, add missing cards, or uncheck extra readings.</p>
      {columns.map((col, c) => <details key={c} open={col.some(card => card.uncertain) || undefined}>
        <summary>Column {c + 1} · {col.length} rows</summary>
        {col.map((card, r) => <div key={r} className="scan-row">
          <input type="checkbox" aria-label={`Include column ${c + 1}, row ${r + 1}`} checked={card.include}
            onChange={e => change(c, r, { include: e.target.checked })} />
          <label>Row {r + 1}{card.uncertain && ' · Check title'}
            <input value={card.name} maxLength={250} disabled={!card.include} placeholder="Unreadable title"
              onChange={e => change(c, r, { name: e.target.value })} /></label>
        </div>)}
        <form className="scan-actions" onSubmit={event => {
          event.preventDefault()
          const position = new FormData(event.currentTarget).get('position')
          const index = position === 'end' ? col.length : Number(position)
          setColumns(old => old.map((items, i) => i === c
            ? [...items.slice(0, index), { name: '', uncertain: true, include: true }, ...items.slice(index)]
            : items))
        }}>
          <label>Insert position
            <select name="position" defaultValue="end">
              <option value="end">After last row</option>
              {col.map((_, r) => <option key={r} value={r}>Before row {r + 1}</option>)}
            </select>
          </label>
          <button className="button-text" type="submit">Add missing card to column {c + 1}</button>
        </form>
      </details>)}
      <button className="button-primary" disabled={!included.length || included.some(card => !card.name.trim())}
        onClick={() => onAdd(included.map(card => card.name.trim()))}>Add {included.length} reviewed cards</button>
    </>}
    <button className="button-text" onClick={onCancel}>Cancel import</button>
  </section>
}
