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
      const form = new FormData()
      form.append('image', file)
      const result = await apiRequest<{ columns: ReadCard[][] }>(path + '/scan', token, {
        method: 'POST', body: form, signal: controller.signal,
      })
      const catalog = await getCardNameCatalog(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).catch(() => null)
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
    <p>Keep each title visible. Overlapping cards in columns works well.</p>
    <div className="scan-actions">
      <button className="button-secondary" disabled={busy} onClick={() => setCamera(true)}>Take photo</button>
      <label className="scan-upload">Upload photo
        <input disabled={busy} type="file" accept="image/jpeg,image/png,image/webp"
          onChange={e => { const next = e.target.files?.[0]; if (next) choose(next); e.target.value = '' }} /></label>
    </div>
    {camera && <CardCamera onCapture={choose} onClose={() => setCamera(false)} />}
    {file && preview && <figure><a href={preview} target="_blank" rel="noreferrer" aria-label="Open full-size photo">
      <img className="scan-preview" src={preview} alt="Selected card layout" /></a></figure>}
    {file && !columns.length && <button className="button-primary" onClick={scan} disabled={busy || camera}>
      {busy ? 'Reading card titles…' : 'Scan photo with OpenAI'}</button>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
    {columns.length > 0 && <>
      <h4>Review {columns.flat().length} detected cards</h4>
      <p>Check the counts against your photo. Edit names or uncheck extra detections.</p>
      {columns.map((col, c) => <details key={c} open={col.some(card => card.uncertain) || undefined}>
        <summary>Column {c + 1} · {col.length} detected</summary>
        {col.map((card, r) => <div key={r} className="scan-row">
          <input type="checkbox" aria-label={`Include column ${c + 1}, row ${r + 1}`} checked={card.include}
            onChange={e => change(c, r, { include: e.target.checked })} />
          <label>Row {r + 1}{card.uncertain && ' · Check title'}
            <input value={card.name} maxLength={250} disabled={!card.include} placeholder="Unreadable title"
              onChange={e => change(c, r, { name: e.target.value })} /></label>
        </div>)}
      </details>)}
      <button className="button-primary" disabled={!included.length || included.some(card => !card.name.trim())}
        onClick={() => onAdd(included.map(card => card.name.trim()))}>Add {included.length} reviewed cards</button>
    </>}
    <button className="button-text" onClick={onCancel}>Cancel import</button>
  </section>
}
