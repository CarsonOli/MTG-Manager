import { useEffect, useMemo, useState } from 'react'
import { apiRequest } from './api'
import { buildInventory, groupInventory, type CollectionDeck, type Grouping, type Ordering } from './collection'
import { cardNameKey, getCollectionMetadata, type CollectionMetadata } from './scryfall'

type CollectionProps = {
  initialDeckId: number | null
  onOpenDeck: (id: number) => void
  onAddCards: () => void
}

// Start with a single inventory; a deck link opens the same view scoped to that deck.
export function CollectionView({ initialDeckId, onOpenDeck, onAddCards }: CollectionProps) {
  const [deckId, setDeckId] = useState(initialDeckId)
  const [decks, setDecks] = useState<CollectionDeck[] | null>(null)
  const [metadata, setMetadata] = useState(new Map<string, CollectionMetadata | null>())
  const [grouping, setGrouping] = useState<Grouping>('all')
  const [layout, setLayout] = useState<'grid' | 'list'>('list')
  const [ordering, setOrdering] = useState<Ordering>('name')
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [loadingDetails, setLoadingDetails] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      setError('')
      try {
        const result = await apiRequest<CollectionDeck[]>('/api/collection', { signal })
        if (signal.aborted) return
        setDecks(result)
        setLoadingDetails(true)
        const names = result.flatMap(deck => [deck.commander, ...deck.cards.map(card => card.name)]).filter(Boolean)
        const details = await getCollectionMetadata(names, signal)
        if (!signal.aborted) setMetadata(details)
      } catch (err) {
        if (!signal.aborted) setError(err instanceof Error ? err.message : 'Unable to load the collection.')
      } finally {
        if (!signal.aborted) setLoadingDetails(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [attempt])

  const visibleDecks = useMemo(() => (decks ?? []).filter(deck => deckId === null || deck.deckId === deckId), [decks, deckId])
  const cards = useMemo(() => buildInventory(visibleDecks, metadata), [visibleDecks, metadata])
  const searchKey = cardNameKey(query)
  // Search the combined inventory so each match keeps all its deck locations and quantities.
  const matches = useMemo(() => searchKey ? cards.filter(card => cardNameKey(card.name).includes(searchKey)) : cards,
    [cards, searchKey])
  const groups = useMemo(() => groupInventory(matches, visibleDecks, grouping, ordering), [matches, visibleDecks, grouping, ordering])
  const quantity = cards.reduce((sum, card) => sum + card.quantity, 0)
  return <section className="panel collection-view" aria-labelledby="collection-heading">
    <header className="collection-header">
      <div><h2 id="collection-heading">Collection</h2>
        {decks && <p>{quantity.toLocaleString()} copies · {cards.length.toLocaleString()} distinct cards</p>}
      </div>
      {decks && decks.length > 0 && <div className="collection-controls">
        <label><span id="collection-deck-label">Deck</span><select aria-labelledby="collection-deck-label" value={deckId ?? ''} onChange={e => setDeckId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">All decks</option>
          {decks.map(deck => <option key={deck.deckId} value={deck.deckId}>{deck.deckName}</option>)}
        </select></label>
        <label>Search cards<input type="search" placeholder="Card name" value={query}
          onChange={e => setQuery(e.target.value)} /></label>
        <label>Group by<select value={grouping} onChange={e => setGrouping(e.target.value as Grouping)}>
          <option value="all">All cards</option><option value="deck">Commander deck</option><option value="identity">Color identity</option>
        </select></label>
        <label>Sort by<select value={ordering} onChange={e => setOrdering(e.target.value as Ordering)}>
          <option value="name">Name (A–Z)</option><option value="mana">Mana value (low to high)</option><option value="copies">Most copies</option>
        </select></label>
        <div className="collection-layout" role="group" aria-label="Display">
          <button type="button" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}>Grid</button>
          <button type="button" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}>List</button>
        </div>
      </div>}
    </header>
    {!decks && !error && <p role="status">Loading your collection…</p>}
    {loadingDetails && <p role="status">Loading card details…</p>}
    {error && <div role="alert" className="collection-error"><span>{error}</span>
      <button className="button-secondary" onClick={() => setAttempt(n => n + 1)}>Retry</button></div>}
    {decks && !cards.length && <div className="empty-state">
      <strong>{deckId ? 'This deck has no saved cards.' : 'Your collection is empty.'}</strong>
      <p>Scan a photo or paste a decklist to add cards to your collection.</p>
      <button className="button-primary" onClick={onAddCards}>Add cards to a deck</button>
      {deckId && <button className="button-text" onClick={() => setDeckId(null)}>Show all decks</button>}
    </div>}
    {decks && cards.length > 0 && searchKey && <p role="status">
      {matches.length ? `${matches.length} matching ${matches.length === 1 ? 'card' : 'cards'}` : `No cards match “${query.trim()}”.`}
    </p>}
    {groups.map(group => <section className="collection-group" key={group.key}>
      <header><h3>{group.title}</h3><span>{group.quantity} {group.quantity === 1 ? 'copy' : 'copies'}</span></header>
      {group.subtitle && <p className="collection-commander">Commander · {group.subtitle}</p>}
      <div className={layout === 'grid' ? 'collection-grid' : 'collection-list'}>
        {group.entries.map(({ card, quantity: copies, commander }) => <details className="collection-card" key={card.name} open={Boolean(searchKey)}>
          <summary>
            {layout === 'grid' && (card.metadata?.image ? <img loading="lazy" decoding="async" alt="" src={card.metadata.image} /> :
              <div className="collection-no-image" aria-hidden="true">{card.name}</div>)}
            <span className="collection-title">{card.name}</span>
            <span className="collection-card-info"><b>×{copies}</b>
              <span>MV {card.metadata?.manaValue ?? '—'}</span>
              {commander && <span>Commander</span>}
            </span>
            <span className="collection-disclosure">{card.locations.length} {card.locations.length === 1 ? 'deck' : 'decks'} ▾</span>
          </summary>
          <div className="collection-locations"><strong>{card.quantity} {deckId ? 'in this deck' : 'across your decks'}</strong>
            <ul>{card.locations.map(loc => <li key={loc.deckId}><button className="location-link" onClick={() => onOpenDeck(loc.deckId)}>{loc.deckName}</button>{loc.commander && ' (commander)'} ×{loc.quantity}</li>)}</ul>
          </div>
        </details>)}
      </div>
    </section>)}
  </section>
}
