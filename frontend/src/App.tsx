import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import './App.css'
import { CollectionView } from './CollectionView'
import { DecklistEditor } from './DecklistEditor'
import { apiRequest } from './api'
import {
  getCommanderCardByExactName,
  getCommanderColorIdentityCode,
  getCommanderColorIdentityLookup,
  searchCommanderCards,
  type CommanderCard,
} from './scryfall'
import type {
  AuthResponse,
  Deck,
  DeckStats,
  DeckUpsertRequest,
  LookupItem,
  PublicDeckStats,
} from './types'

type AuthMode = 'login' | 'register'
type AppView = 'home' | 'login' | 'decks' | 'deck-form' | 'collection' | 'stats'
type ProtectedView = 'decks' | 'deck-form' | 'collection' | 'stats'
type DeckSortOption = 'updated' | 'name' | 'win-rate' | 'games'

type FormState = {
  deckName: string
  commander: string
  additionalCommandZoneCard: string
  additionalCommandZoneRole: 'commander' | 'background'
  companion: string
  bracket: number
  colorIdentityId: number
  archetypeId: number | null
  wins: number
  losses: number
  description: string
}

type ChartDatum = {
  label: string
  value: number
  detail?: string
  accent: string
}

type ChartStyle = CSSProperties & {
  '--bar-value'?: string
  '--chart-color'?: string
  '--donut-gradient'?: string
}

const initialFormState: FormState = {
  deckName: '',
  commander: '',
  additionalCommandZoneCard: '',
  additionalCommandZoneRole: 'commander',
  companion: '',
  bracket: 1,
  colorIdentityId: 0,
  archetypeId: null,
  wins: 0,
  losses: 0,
  description: '',
}

const chartPalette = ['#ef233c', '#22c55e', '#4f46e5', '#f59e0b', '#14b8a6', '#8e44ad']
const bracketChartColors = ['#22c55e', '#14b8a6', '#f59e0b', '#ef233c', '#8e44ad']

const mtgColorAccents: Record<string, string> = {
  W: '#f8fafc',
  U: '#3b82f6',
  B: '#8e44ad',
  R: '#ef233c',
  G: '#22c55e',
  C: '#94a3b8',
}

function isProtectedView(view: AppView): view is ProtectedView {
  return view === 'decks' || view === 'deck-form' || view === 'collection' || view === 'stats'
}

// Keeps chart math in one place so each visual handles empty data consistently.
function getChartTotal(items: ChartDatum[]) {
  return items.reduce((total, item) => total + item.value, 0)
}

function getChartPercent(value: number, total: number) {
  if (total === 0) {
    return 0
  }

  return Math.round((value / total) * 100)
}

function getChartAccent(index: number) {
  return chartPalette[index % chartPalette.length]
}

// Picks a recognizable MTG-inspired accent for color identity charts.
function getColorIdentityAccent(colorCode: string, index: number) {
  const normalizedCode = colorCode || 'C'

  if (normalizedCode.length === 1) {
    return mtgColorAccents[normalizedCode] ?? getChartAccent(index)
  }

  return getChartAccent(index)
}

function getDonutGradient(items: ChartDatum[], total: number) {
  let currentPercent = 0

  const slices = items.map((item, index) => {
    const startPercent = currentPercent
    const slicePercent = index === items.length - 1 ? 100 - currentPercent : (item.value / total) * 100
    currentPercent += slicePercent

    return `${item.accent} ${startPercent.toFixed(2)}% ${currentPercent.toFixed(2)}%`
  })

  return `conic-gradient(${slices.join(', ')})`
}

// Renders count-based breakdowns as proportional bars with exact values retained.
function BreakdownBarChart({ items, emptyMessage }: { items: ChartDatum[]; emptyMessage: string }) {
  const total = getChartTotal(items)
  const maxValue = Math.max(...items.map((item) => item.value), 0)

  if (total === 0 || maxValue === 0) {
    return <p className="chart-empty">{emptyMessage}</p>
  }

  return (
    <ul className="chart-bar-list">
      {items.map((item) => {
        const barWidth = `${Math.round((item.value / maxValue) * 100)}%`
        const percentLabel = `${getChartPercent(item.value, total)}% of decks`

        return (
          <li
            key={item.label}
            style={{ '--bar-value': barWidth, '--chart-color': item.accent } as ChartStyle}
          >
            <div className="chart-bar-label-row">
              <span>{item.label}</span>
              <strong>{item.value}</strong>
            </div>
            <div className="chart-bar-track" aria-hidden="true">
              <span />
            </div>
            <small>{item.detail ?? percentLabel}</small>
          </li>
        )
      })}
    </ul>
  )
}

// Uses a CSS donut so the color spread is scannable while the legend remains readable.
function BreakdownDonutChart({
  items,
  emptyMessage,
  centerLabel = 'Decks',
  ariaLabel,
}: {
  items: ChartDatum[]
  emptyMessage: string
  centerLabel?: string
  ariaLabel?: string
}) {
  const total = getChartTotal(items)

  if (items.length === 0) {
    return <p className="chart-empty">{emptyMessage}</p>
  }

  const donutGradient =
    total === 0 ? 'conic-gradient(rgba(58, 65, 80, 0.9) 0 100%)' : getDonutGradient(items, total)

  return (
    <div className="donut-layout">
      <div
        className="donut-chart"
        role="img"
        aria-label={ariaLabel ?? `Breakdown chart covering ${total} ${centerLabel.toLowerCase()}`}
        style={{ '--donut-gradient': donutGradient } as ChartStyle}
      >
        <div className="donut-hole">
          <strong>{total}</strong>
          <span>{centerLabel}</span>
        </div>
      </div>

      <ul className="donut-legend">
        {items.map((item) => (
          <li key={item.label} style={{ '--chart-color': item.accent } as ChartStyle}>
            <span className="legend-swatch" aria-hidden="true" />
            <span>{item.label}</span>
            <span className="legend-count">
              <strong>{item.value}</strong>
              <small>{getChartPercent(item.value, total)}%</small>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// Calculates a readable win-rate label from the deck's persisted record.
function getDeckWinRate(deck: Deck) {
  const totalGames = getDeckTotalGames(deck)

  if (totalGames === 0) {
    return '0%'
  }

  return `${getDeckWinRateValue(deck)}%`
}

function getDeckTotalGames(deck: Deck) {
  return deck.wins + deck.losses
}

function getDeckWinRateValue(deck: Deck) {
  const totalGames = getDeckTotalGames(deck)

  if (totalGames === 0) {
    return 0
  }

  return Math.round((deck.wins / totalGames) * 100)
}

// Keeps color identity readable so colored styling is never the only signal.
function getColorIdentityLabel(deck: Deck) {
  if (!deck.colorIdentityCode) {
    return deck.colorIdentityName || 'Colorless'
  }

  return `${deck.colorIdentityName} (${deck.colorIdentityCode})`
}

// Formats API timestamps for compact dashboard metadata.
function formatUpdatedAt(value: string) {
  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return 'Unknown'
  }

  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
}

// Gives screen readers useful context without relying on card art alone.
function getCommanderImageAlt(card: CommanderCard) {
  return `${card.name} card image`
}

// Shows the database's familiar display code when lookup data is available.
function getCommanderDisplayColorIdentityCode(card: CommanderCard, colorIdentities: LookupItem[]) {
  return getCommanderColorIdentityLookup(card, colorIdentities)?.code ?? getCommanderColorIdentityCode(card)
}

function App() {
  const [username, setUsername] = useState('')
  const [sessionNotice, setSessionNotice] = useState('')
  const [authMode, setAuthMode] = useState<AuthMode>('login')
  const [currentView, setCurrentView] = useState<AppView>('home')
  const [postLoginView, setPostLoginView] = useState<ProtectedView | null>(null)
  const [authError, setAuthError] = useState('')
  const [loading, setLoading] = useState(false)

  const [publicStats, setPublicStats] = useState<PublicDeckStats | null>(null)
  const [publicStatsLoading, setPublicStatsLoading] = useState(true)
  const [publicStatsError, setPublicStatsError] = useState('')

  const [decks, setDecks] = useState<Deck[]>([])
  const [stats, setStats] = useState<DeckStats | null>(null)
  const [colorIdentities, setColorIdentities] = useState<LookupItem[]>([])
  const [archetypes, setArchetypes] = useState<LookupItem[]>([])

  const [formState, setFormState] = useState<FormState>(initialFormState)
  const [editingDeckId, setEditingDeckId] = useState<number | null>(null)
  const [actionError, setActionError] = useState('')
  const [commanderResults, setCommanderResults] = useState<CommanderCard[]>([])
  const [commanderSearchLoading, setCommanderSearchLoading] = useState(false)
  const [commanderSearchError, setCommanderSearchError] = useState('')
  const [selectedCommanderCard, setSelectedCommanderCard] = useState<CommanderCard | null>(null)
  const [selectedAdditionalCommandZoneCard, setSelectedAdditionalCommandZoneCard] = useState<CommanderCard | null>(null)
  const [activeCommanderPicker, setActiveCommanderPicker] = useState<'primary' | 'additional'>('primary')
  const [topCommanderCards, setTopCommanderCards] = useState<Record<string, CommanderCard | null>>({})
  const [recordUpdatingDeckId, setRecordUpdatingDeckId] = useState<number | null>(null)
  const [deckSearch, setDeckSearch] = useState('')
  const [bracketFilter, setBracketFilter] = useState('')
  const [colorFilter, setColorFilter] = useState('')
  const [archetypeFilter, setArchetypeFilter] = useState('')
  const [deckSort, setDeckSort] = useState<DeckSortOption>('updated')
  const [decklistDeck, setDecklistDeck] = useState<Deck | null>(null)
  const leaveEditor = useRef<(() => boolean) | null>(null)
  const [collectionDeckId, setCollectionDeckId] = useState<number | null>(null)
  const [submittingDeck, setSubmittingDeck] = useState(false)
  const [loggingDeckId, setLoggingDeckId] = useState<number | null>(null)

  const totalGames = useMemo(() => (stats ? stats.totalWins + stats.totalLosses : 0), [stats])
  const topCommanderKey = useMemo(
    () => publicStats?.topCommanders.map((item) => item.commander).join('|') ?? '',
    [publicStats],
  )
  const loggingDeck = useMemo(
    () => decks.find((deck) => deck.deckId === loggingDeckId) ?? null,
    [decks, loggingDeckId],
  )

  // Loads public totals that can be shown before a visitor signs in.
  function loadPublicStats(signal?: AbortSignal) {
    return apiRequest<PublicDeckStats>('/api/stats/public', { signal })
      .then(stats => {
        if (signal?.aborted) return
        setPublicStatsError('')
        setPublicStats(stats)
      })
      .catch(error => {
        if (!signal?.aborted) setPublicStatsError(error instanceof Error ? error.message : 'Unable to load public stats.')
      })
      .finally(() => { if (!signal?.aborted) setPublicStatsLoading(false) })
  }

  function refreshPublicStats() {
    setPublicStatsLoading(true)
    setPublicStatsError('')
    return loadPublicStats()
  }

  // Loads all private dashboard data so protected views have current information.
  const loadDashboardData = useCallback(async (signal?: AbortSignal) => {
    const [decksResponse, statsResponse, colorsResponse, archetypesResponse] = await Promise.all([
      apiRequest<Deck[]>('/api/decks', { signal }),
      apiRequest<DeckStats>('/api/stats/decks', { signal }),
      apiRequest<LookupItem[]>('/api/lookups/color-identities', { signal }),
      apiRequest<LookupItem[]>('/api/lookups/archetypes', { signal }),
    ])

    if (signal?.aborted) return
    setDecks(decksResponse)
    setStats(statsResponse)
    setColorIdentities(colorsResponse)
    setArchetypes(archetypesResponse)

    setFormState((current) => ({
      ...current,
      colorIdentityId: current.colorIdentityId || colorsResponse[0]?.id || 0,
    }))
  }, [])

  // Load private data only after the API confirms a restored or newly opened session.
  const openAccount = useCallback((name: string, signal?: AbortSignal) => {
    setUsername(name)
    loadDashboardData(signal).catch((error: Error) => {
      if (!signal?.aborted) setActionError(error.message)
    })
  }, [loadDashboardData])

  useEffect(() => {
    // Drop credentials saved by older clients and restore only a server-confirmed session.
    localStorage.removeItem('mtgToken')
    localStorage.removeItem('mtgUsername')
    const controller = new AbortController()
    apiRequest<Pick<AuthResponse, 'username'>>('/api/auth/me', { signal: controller.signal })
      .then(account => { if (!controller.signal.aborted) openAccount(account.username, controller.signal) })
      .catch(() => { /* Public views also work without a session. */ })
    const expired = () => window.location.reload()
    window.addEventListener('mtg-session-expired', expired)
    return () => {
      controller.abort()
      window.removeEventListener('mtg-session-expired', expired)
    }
  }, [openAccount])

  useEffect(() => {
    const controller = new AbortController()
    void loadPublicStats(controller.signal)
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const topCommanderNames = publicStats?.topCommanders.map((item) => item.commander) ?? []

    if (topCommanderNames.length === 0) {
      return
    }

    const controller = new AbortController()

    // Hydrates public commander stats with card images without changing the stored deck schema.
    async function loadTopCommanderCards() {
      const entries = await Promise.all(
        topCommanderNames.map(async (commander) => {
          try {
            return [commander, await getCommanderCardByExactName(commander, controller.signal)] as const
          } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') {
              return [commander, null] as const
            }

            return [commander, null] as const
          }
        }),
      )

      if (!controller.signal.aborted) {
        setTopCommanderCards(Object.fromEntries(entries))
      }
    }

    loadTopCommanderCards()

    return () => controller.abort()
  }, [publicStats, topCommanderKey])

  useEffect(() => {
    const commanderQuery = (activeCommanderPicker === 'primary' ? formState.commander : formState.additionalCommandZoneCard).trim()
    const selectedName = activeCommanderPicker === 'primary'
      ? selectedCommanderCard?.name ?? '' : selectedAdditionalCommandZoneCard?.name ?? ''

    if (currentView !== 'deck-form' || commanderQuery.length < 2 || commanderQuery === selectedName) {
      return
    }

    const controller = new AbortController()
    const timeoutId = window.setTimeout(async () => {
      setCommanderSearchLoading(true)
      setCommanderSearchError('')

      try {
        const results = await searchCommanderCards(commanderQuery, controller.signal)
        if (!controller.signal.aborted) setCommanderResults(results)
      } catch (error) {
        if (!controller.signal.aborted) {
          setCommanderSearchError(error instanceof Error ? error.message : 'Unable to search Scryfall.')
        }
      } finally {
        if (!controller.signal.aborted) {
          setCommanderSearchLoading(false)
        }
      }
    }, 350)

    return () => {
      window.clearTimeout(timeoutId)
      controller.abort()
    }
  }, [currentView, formState.commander, formState.additionalCommandZoneCard,
    selectedCommanderCard, selectedAdditionalCommandZoneCard, activeCommanderPicker])

  useEffect(() => {
    if (!loggingDeckId) {
      return
    }

    // Lets keyboard users close the game logging dialog without reaching for the pointer.
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setLoggingDeckId(null)
      }
    }

    window.addEventListener('keydown', handleKeyDown)

    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [loggingDeckId])

  function goToView(view: AppView, collectionFilter: number | null = null) {
    if (leaveEditor.current && !leaveEditor.current()) return
    setCollectionDeckId(collectionFilter)
    setDecklistDeck(null)
    setActionError('')
    setAuthError('')

    if (view === 'home') {
      setPostLoginView(null)
    }

    if (isProtectedView(view) && !username) {
      setPostLoginView(view)
      setAuthMode('login')
      setCurrentView('login')
      return
    }

    setCurrentView(view)
  }

  function openLogin() {
    setPostLoginView(null)
    setAuthMode('login')
    goToView('login')
  }

  function openCreateDeckForm() {
    resetDeckForm()
    goToView('deck-form')
  }

  function clearCommanderPicker() {
    setCommanderResults([])
    setCommanderSearchError('')
    setCommanderSearchLoading(false)
    setSelectedCommanderCard(null)
    setSelectedAdditionalCommandZoneCard(null)
    setActiveCommanderPicker('primary')
  }

  // User edits clear the selected card so saves only use a deliberate Scryfall result.
  function handleCommanderInputChange(value: string) {
    setActiveCommanderPicker('primary')
    setCommanderResults([])
    setCommanderSearchError('')
    setCommanderSearchLoading(false)
    setFormState({ ...formState, commander: value })

    if (selectedCommanderCard && selectedCommanderCard.name !== value.trim()) {
      setSelectedCommanderCard(null)
    }
  }

  function handleAdditionalCommandZoneInputChange(value: string) {
    setActiveCommanderPicker('additional')
    setFormState({ ...formState, additionalCommandZoneCard: value })
    if (selectedAdditionalCommandZoneCard && selectedAdditionalCommandZoneCard.name !== value.trim()) {
      setSelectedAdditionalCommandZoneCard(null)
    }
  }

  function selectCommander(card: CommanderCard) {
    const otherCard = activeCommanderPicker === 'additional' ? selectedCommanderCard : selectedAdditionalCommandZoneCard
    const combinedColors = ['W', 'U', 'B', 'R', 'G'].filter(color =>
      card.colorIdentity.includes(color) || Boolean(otherCard?.colorIdentity.includes(color)))
    const matchingColorIdentity = getCommanderColorIdentityLookup({ ...card, colorIdentity: combinedColors }, colorIdentities)

    if (activeCommanderPicker === 'additional') {
      setSelectedAdditionalCommandZoneCard(card)
      setFormState({ ...formState, additionalCommandZoneCard: card.name,
        colorIdentityId: matchingColorIdentity?.id ?? formState.colorIdentityId })
    } else {
      setSelectedCommanderCard(card)
      setFormState({ ...formState, commander: card.name,
        colorIdentityId: matchingColorIdentity?.id ?? formState.colorIdentityId })
    }
    setCommanderSearchLoading(false)
    setCommanderResults([])
    setCommanderSearchError('')
  }

  async function handleAuthSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAuthError('')
    setLoading(true)

    const formData = new FormData(event.currentTarget)
    const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/register'
    const payload =
      authMode === 'login'
        ? {
            usernameOrEmail: String(formData.get('usernameOrEmail') ?? ''),
            password: String(formData.get('password') ?? ''),
          }
        : {
            name: String(formData.get('name') ?? ''),
            username: String(formData.get('username') ?? ''),
            email: String(formData.get('email') ?? ''),
            password: String(formData.get('password') ?? ''),
          }

    try {
      const authResponse = await apiRequest<AuthResponse>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      })

      // Confirm the browser accepted the cookie before showing private views.
      try {
        await apiRequest('/api/auth/me')
      } catch {
        throw new Error('Your session could not be confirmed. Allow cookies for this site and try signing in again.')
      }
      openAccount(authResponse.username)
      setSessionNotice('')
      setCurrentView(postLoginView ?? 'decks')
      setPostLoginView(null)
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Authentication failed.')
    } finally {
      setLoading(false)
    }
  }

  async function signOut() {
    if (leaveEditor.current && !leaveEditor.current()) return
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' })
      leaveEditor.current = null
      window.location.reload()
    } catch {
      setSessionNotice('Sign-out could not be confirmed. Check your connection and try again.')
    }
  }

  function startEditing(deck: Deck) {
    setEditingDeckId(deck.deckId)
    setCurrentView('deck-form')
    clearCommanderPicker()
    setFormState({
      deckName: deck.deckName,
      commander: deck.commandZoneCards?.find(card => card.role === 'commander')?.name ?? deck.commander,
      additionalCommandZoneCard: deck.commandZoneCards?.find(card => card.role === 'background')?.name ??
        deck.commandZoneCards?.filter(card => card.role === 'commander')[1]?.name ?? '',
      additionalCommandZoneRole: deck.commandZoneCards?.some(card => card.role === 'background') ? 'background' : 'commander',
      companion: deck.companion ?? '',
      bracket: deck.bracket,
      colorIdentityId: deck.colorIdentityId,
      archetypeId: deck.archetypeId,
      wins: deck.wins,
      losses: deck.losses,
      description: deck.description ?? '',
    })
  }

  function resetDeckForm() {
    setEditingDeckId(null)
    clearCommanderPicker()
    setFormState({
      ...initialFormState,
      colorIdentityId: colorIdentities[0]?.id || 0,
    })
  }

  async function handleDeckSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!username) {
      goToView('login')
      return
    }

    setActionError('')
    const trimmedCommander = formState.commander.trim()
    const originalCommander = editingDeckId
      ? decks.find((deck) => deck.deckId === editingDeckId)?.commander
      : null
    const commanderIsSelected = selectedCommanderCard?.name === trimmedCommander
    const originalPrimary = editingDeckId
      ? decks.find((deck) => deck.deckId === editingDeckId)?.commandZoneCards?.find(card => card.role === 'commander')?.name
      : null
    const commanderIsUnchanged = editingDeckId !== null && (originalPrimary === trimmedCommander || originalCommander === trimmedCommander)
    const originalAdditional = editingDeckId
      ? decks.find((deck) => deck.deckId === editingDeckId)?.commandZoneCards?.filter(card => card.role === formState.additionalCommandZoneRole)[1]?.name
        ?? decks.find((deck) => deck.deckId === editingDeckId)?.commandZoneCards?.find(card => card.role === 'background')?.name
      : null
    const additionalIsSelected = !formState.additionalCommandZoneCard.trim()
      || selectedAdditionalCommandZoneCard?.name === formState.additionalCommandZoneCard.trim()
      || (editingDeckId !== null && originalAdditional === formState.additionalCommandZoneCard.trim())

    if ((!commanderIsSelected && !commanderIsUnchanged) || !additionalIsSelected) {
      setActionError('Select a commander from the Scryfall results before saving.')
      return
    }

    const payload: DeckUpsertRequest = {
      deckName: formState.deckName.trim(),
      commander: selectedCommanderCard?.name ?? trimmedCommander,
      commandZoneCards: [
        { name: selectedCommanderCard?.name ?? trimmedCommander, role: 'commander' },
        ...(formState.additionalCommandZoneCard.trim() ? [{
          name: selectedAdditionalCommandZoneCard?.name ?? formState.additionalCommandZoneCard.trim(),
          role: formState.additionalCommandZoneRole,
        }] : []),
      ],
      companion: formState.companion.trim() || null,
      bracket: formState.bracket,
      colorIdentityId: formState.colorIdentityId,
      archetypeId: formState.archetypeId,
      wins: formState.wins,
      losses: formState.losses,
      description: formState.description,
    }

    if (submittingDeck) return
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    const addCards = !editingDeckId && submitter?.value !== 'deck-only'
    setSubmittingDeck(true)
    try {
      const deck = await apiRequest<Deck>(editingDeckId ? `/api/decks/${editingDeckId}` : '/api/decks', {
        method: editingDeckId ? 'PUT' : 'POST', body: JSON.stringify(payload),
      })
      setDecks(previous => [deck, ...previous.filter(item => item.deckId !== deck.deckId)])
      resetDeckForm()
      setDecklistDeck(addCards ? deck : null)
      setCurrentView('decks')
      // A refresh failure must not invite another submission of an already-created deck.
      await Promise.all([apiRequest<DeckStats>('/api/stats/decks').then(setStats), refreshPublicStats()])
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to save the deck.')
    } finally {
      setSubmittingDeck(false)
    }
  }

  // Updates only the visible match record while preserving the deck's saved details.
  async function updateDeckRecord(deck: Deck, nextWins: number, nextLosses: number) {
    if (!username) {
      goToView('login')
      return false
    }

    const wins = Math.max(0, nextWins)
    const losses = Math.max(0, nextLosses)

    if (wins === deck.wins && losses === deck.losses) {
      return false
    }

    const payload: DeckUpsertRequest = {
      deckName: deck.deckName,
      commander: deck.commandZoneCards?.find(card => card.role === 'commander')?.name ?? deck.commander,
      commandZoneCards: deck.commandZoneCards?.length ? deck.commandZoneCards : [{ name: deck.commander, role: 'commander' }],
      companion: deck.companion,
      bracket: deck.bracket,
      colorIdentityId: deck.colorIdentityId,
      archetypeId: deck.archetypeId,
      wins,
      losses,
      description: deck.description ?? '',
    }

    setActionError('')
    setRecordUpdatingDeckId(deck.deckId)

    try {
      await apiRequest<Deck>(`/api/decks/${deck.deckId}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      })
      await Promise.all([loadDashboardData(), refreshPublicStats()])
      return true
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to update the deck record.')
      return false
    } finally {
      setRecordUpdatingDeckId(null)
    }
  }

  async function logDeckGame(deck: Deck, result: 'win' | 'loss') {
    const didUpdate =
      result === 'win'
        ? await updateDeckRecord(deck, deck.wins + 1, deck.losses)
        : await updateDeckRecord(deck, deck.wins, deck.losses + 1)

    if (didUpdate) {
      setLoggingDeckId(null)
    }
  }

  async function deleteDeck(deckId: number) {
    if (!username || !confirm('Delete this deck?')) {
      return
    }

    setActionError('')
    try {
      await apiRequest<void>(`/api/decks/${deckId}`, { method: 'DELETE' })
      await Promise.all([loadDashboardData(), refreshPublicStats()])
      if (editingDeckId === deckId) {
        resetDeckForm()
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to delete deck.')
    }
  }

  function clearDeckFilters() {
    setDeckSearch('')
    setBracketFilter('')
    setColorFilter('')
    setArchetypeFilter('')
    setDeckSort('updated')
  }

  function renderHomeView() {
    return (
      <>
        <section className="panel hero-panel" aria-labelledby="home-heading">
          <div className="panel-heading">
            <span className="eyebrow">Public Deck Index</span>
            <h2 id="home-heading">See what the table is building.</h2>
            <p>
              Explore public Commander trends, or build your own decklist from photos and pasted card names.
            </p>
          </div>

          <button className="button-primary home-deck-action" onClick={openCreateDeckForm}>
            {decks.length ? 'Create a deck' : 'Create your first deck'}
          </button>

          {publicStatsError && (
            <p className="error-text public-error" role="alert">
              {publicStatsError}
            </p>
          )}

          <div className="stats-grid" aria-label="Site-wide deck overview">
            <article className="stat-card accent-red">
              <span className="stat-label">Total Decks</span>
              <strong>{publicStatsLoading ? '-' : publicStats?.totalDecks ?? 0}</strong>
              <span className="stat-note">Submitted by all users</span>
            </article>
            <article className="stat-card accent-green">
              <span className="stat-label">Deck Builders</span>
              <strong>{publicStatsLoading ? '-' : publicStats?.totalUsers ?? 0}</strong>
              <span className="stat-note">Users with saved decks</span>
            </article>
            <article className="stat-card accent-purple">
              <span className="stat-label">Commanders</span>
              <strong>{publicStatsLoading ? '-' : publicStats?.totalCommanders ?? 0}</strong>
              <span className="stat-note">Unique submitted leaders</span>
            </article>
            <article className="stat-card accent-blue">
              <span className="stat-label">Games Logged</span>
              <strong>{publicStatsLoading ? '-' : publicStats?.totalGames ?? 0}</strong>
              <span className="stat-note">Wins and losses combined</span>
            </article>
          </div>
        </section>

        <section className="panel" aria-labelledby="top-commanders-heading">
          <div className="panel-heading compact">
            <span className="eyebrow">Most Submitted</span>
            <h2 id="top-commanders-heading">Top Commanders</h2>
            <p>The commanders appearing most often across submitted decks.</p>
          </div>

          {publicStatsLoading ? (
            <p className="muted-text">Loading top commanders...</p>
          ) : (publicStats?.topCommanders.length ?? 0) === 0 ? (
            <div className="empty-state">
              <strong>No commanders submitted yet.</strong>
              <p>Once users add decks, the most popular commanders will appear here.</p>
            </div>
          ) : (
            <ol className="top-commanders-list">
              {publicStats?.topCommanders.map((item, index) => {
                const commanderCard = topCommanderCards[item.commander]

                return (
                  <li key={item.commander}>
                    <span className="rank-number">{index + 1}</span>
                    {commanderCard?.thumbnailUrl ? (
                      <img
                        className="top-commander-image"
                        src={commanderCard.thumbnailUrl}
                        alt={getCommanderImageAlt(commanderCard)}
                      />
                    ) : (
                      <span className="top-commander-placeholder" aria-hidden="true">
                        {item.commander.charAt(0)}
                      </span>
                    )}
                    <span className="top-commander-name">
                      <span>{item.commander}</span>
                      {commanderCard && (
                        <small>{getCommanderDisplayColorIdentityCode(commanderCard, colorIdentities)}</small>
                      )}
                    </span>
                    <strong>{item.deckCount} submitted</strong>
                  </li>
                )
              })}
            </ol>
          )}
        </section>
      </>
    )
  }

  function renderDeckListView() {
    const normalizedSearch = deckSearch.trim().toLowerCase()
    const bracketOptions = Array.from(new Set(decks.map((deck) => deck.bracket))).sort(
      (first, second) => first - second,
    )
    const hasDeckFilters = Boolean(
      deckSearch || bracketFilter || colorFilter || archetypeFilter || deckSort !== 'updated',
    )

    // Keeps the deck library scannable without changing the API-backed deck data.
    const filteredDecks = decks
      .filter((deck) => {
        const matchesSearch =
          !normalizedSearch ||
          [
            deck.deckName,
            deck.commander,
            ...(deck.commandZoneCards ?? []).map(card => card.name),
            deck.companion ?? '',
            `Bracket ${deck.bracket}`,
            getColorIdentityLabel(deck),
            deck.archetypeName ?? 'Unassigned',
          ]
            .join(' ')
            .toLowerCase()
            .includes(normalizedSearch)
        const matchesBracket = !bracketFilter || String(deck.bracket) === bracketFilter
        const matchesColor = !colorFilter || String(deck.colorIdentityId) === colorFilter
        const deckArchetypeValue = deck.archetypeId === null ? 'unassigned' : String(deck.archetypeId)
        const matchesArchetype = !archetypeFilter || deckArchetypeValue === archetypeFilter

        return matchesSearch && matchesBracket && matchesColor && matchesArchetype
      })
      .sort((first, second) => {
        if (deckSort === 'name') {
          return first.deckName.localeCompare(second.deckName)
        }

        if (deckSort === 'win-rate') {
          return (
            getDeckWinRateValue(second) - getDeckWinRateValue(first) ||
            getDeckTotalGames(second) - getDeckTotalGames(first) ||
            first.deckName.localeCompare(second.deckName)
          )
        }

        if (deckSort === 'games') {
          return (
            getDeckTotalGames(second) - getDeckTotalGames(first) ||
            getDeckWinRateValue(second) - getDeckWinRateValue(first) ||
            first.deckName.localeCompare(second.deckName)
          )
        }

        return new Date(second.updatedAt).getTime() - new Date(first.updatedAt).getTime()
      })

    return (
      <>
        <section className="panel deck-library-panel" aria-labelledby="deck-list-heading">
          <div className="panel-heading compact page-heading-row deck-library-heading">
            <div>
              <span className="eyebrow">Library</span>
              <h2 id="deck-list-heading">Your Decks</h2>
              <p>Manage and track your Commander decks.</p>
            </div>
            <button className="button-primary deck-create-button" onClick={openCreateDeckForm}>
              + New Deck
            </button>
          </div>

          {decks.length > 0 && <form
            className="deck-toolbar"
            role="search"
            aria-label="Filter saved decks"
            onSubmit={(event) => event.preventDefault()}
          >
            <label className="deck-toolbar-field deck-search-field">
              <span className="sr-only">Search decks</span>
              <input
                value={deckSearch}
                onChange={(event) => setDeckSearch(event.target.value)}
                placeholder="Search decks..."
                type="search"
              />
            </label>

            <label className="deck-toolbar-field">
              <span className="sr-only">Filter by bracket</span>
              <select
                value={bracketFilter}
                onChange={(event) => setBracketFilter(event.target.value)}
              >
                <option value="">All brackets</option>
                {bracketOptions.map((bracket) => (
                  <option key={bracket} value={bracket}>
                    Bracket {bracket}
                  </option>
                ))}
              </select>
            </label>

            <label className="deck-toolbar-field">
              <span className="sr-only">Filter by color identity</span>
              <select value={colorFilter} onChange={(event) => setColorFilter(event.target.value)}>
                <option value="">All colors</option>
                {colorIdentities.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.code ? `${item.code} - ${item.name}` : item.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="deck-toolbar-field">
              <span className="sr-only">Filter by archetype</span>
              <select
                value={archetypeFilter}
                onChange={(event) => setArchetypeFilter(event.target.value)}
              >
                <option value="">All archetypes</option>
                <option value="unassigned">Unassigned</option>
                {archetypes.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="deck-toolbar-field">
              <span className="sr-only">Sort decks</span>
              <select
                value={deckSort}
                onChange={(event) => setDeckSort(event.target.value as DeckSortOption)}
              >
                <option value="updated">Recently updated</option>
                <option value="name">Name A-Z</option>
                <option value="win-rate">Best win rate</option>
                <option value="games">Most games played</option>
              </select>
            </label>

            {hasDeckFilters && (
              <button type="button" className="button-text deck-clear-filters" onClick={clearDeckFilters}>
                Clear
              </button>
            )}
          </form>}

          {decks.length === 0 ? (
            <div className="empty-state">
              <strong>No decks yet.</strong>
              <p>Choose a commander, then scan a photo or paste your cards. You can also start with game tracking alone.</p>
            </div>
          ) : filteredDecks.length === 0 ? (
            <div className="empty-state">
              <strong>No decks match those filters.</strong>
              <p>Try a broader search or clear the current filters.</p>
              <button type="button" className="button-secondary" onClick={clearDeckFilters}>
                Clear Filters
              </button>
            </div>
          ) : (
            <>
              <p className="deck-results-summary">
                Showing {filteredDecks.length} of {decks.length} decks
              </p>
              <div className="deck-card-grid" aria-label="Saved Commander decks">
                {filteredDecks.map((deck) => {
                  const isUpdatingRecord = recordUpdatingDeckId === deck.deckId

                  return (
                    <article className="deck-card" key={deck.deckId}>
                      <div className="deck-card-top">
                        <div className="deck-card-title-group">
                          <h3>{deck.deckName}</h3>
                          <p>{deck.commandZoneCards?.length
                            ? deck.commandZoneCards.map(card => `${card.name}${card.role === 'background' ? ' (Background)' : ''}`).join(' + ')
                            : deck.commander}</p>
                          {deck.companion && <small>Companion · {deck.companion}</small>}
                        </div>
                        <strong className="deck-card-record">
                          {deck.wins}-{deck.losses}
                        </strong>
                      </div>

                      <div className="deck-badge-row" aria-label={`${deck.deckName} details`}>
                        <span className="badge">Bracket {deck.bracket}</span>
                        <span className="badge badge-color">{getColorIdentityLabel(deck)}</span>
                        <span className="badge">{deck.archetypeName ?? 'Unassigned'}</span>
                      </div>

                      <div className="deck-card-meta">
                        <p>
                          <span>Decklist</span>
                          <strong>{deck.cardCount == null ? 'View cards' : deck.cardCount ? `${deck.cardCount} cards` : 'No cards added'}</strong>
                        </p>
                        <p>{getDeckWinRate(deck)} win rate</p>
                        <p>Updated {formatUpdatedAt(deck.updatedAt)}</p>
                      </div>

                      <div className="deck-card-actions">
                        <button
                          className="button-secondary deck-log-button"
                          onClick={() => setLoggingDeckId(deck.deckId)}
                          disabled={isUpdatingRecord}
                          aria-label={`Log a game for ${deck.deckName}`}
                        >
                          {isUpdatingRecord ? 'Logging...' : 'Log Game'}
                        </button>
                        <button className="button-secondary" onClick={() => setDecklistDeck(deck)}>{deck.cardCount === 0 ? 'Add cards' : 'View decklist'}</button>
                        <button className="button-text" onClick={() => startEditing(deck)}>
                          Edit
                        </button>
                        <details className="deck-overflow-menu">
                          <summary aria-label={`More actions for ${deck.deckName}`} title="More actions">
                            ...
                          </summary>
                          <div className="deck-overflow-panel" role="menu">
                            <button
                              type="button"
                              className="overflow-danger"
                              role="menuitem"
                              onClick={() => deleteDeck(deck.deckId)}
                            >
                              Delete Deck
                            </button>
                          </div>
                        </details>
                      </div>
                    </article>
                  )
                })}
              </div>
            </>
          )}
        </section>

        {loggingDeck && (
          <div
            className="modal-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setLoggingDeckId(null)
              }
            }}
          >
            <section
              className="log-game-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="log-game-heading"
            >
              <div className="log-game-heading">
                <span className="eyebrow">Log Game</span>
                <h2 id="log-game-heading">{loggingDeck.deckName}</h2>
                <p>{loggingDeck.commandZoneCards?.length
                  ? loggingDeck.commandZoneCards.map(card => `${card.name}${card.role === 'background' ? ' (Background)' : ''}`).join(' + ')
                  : loggingDeck.commander}</p>
              </div>

              <div className="log-record-summary">
                <span>Current record</span>
                <strong>
                  {loggingDeck.wins}-{loggingDeck.losses}
                </strong>
                <small>{getDeckWinRate(loggingDeck)} win rate</small>
              </div>

              <div className="log-game-actions">
                <button
                  className="button-primary"
                  onClick={() => logDeckGame(loggingDeck, 'win')}
                  disabled={recordUpdatingDeckId === loggingDeck.deckId}
                >
                  Log Win
                </button>
                <button
                  className="button-secondary"
                  onClick={() => logDeckGame(loggingDeck, 'loss')}
                  disabled={recordUpdatingDeckId === loggingDeck.deckId}
                >
                  Log Loss
                </button>
                <button className="button-text" onClick={() => setLoggingDeckId(null)}>
                  Cancel
                </button>
              </div>
            </section>
          </div>
        )}
      </>
    )
  }

  function renderDeckFormView() {
    return (
      <section className="panel" aria-labelledby="deck-form-heading">
        <div className="panel-heading compact page-heading-row">
          <div>
            <span className="eyebrow">Deck File</span>
            <h2 id="deck-form-heading">{editingDeckId ? 'Edit Deck' : 'Create a deck'}</h2>
            <p>{editingDeckId ? 'Update your deck details and game record.' : 'Choose your commander, then add cards from a photo or a pasted list.'}</p>
          </div>
          <button className="button-secondary" onClick={() => goToView('decks')}>
            Back to Decks
          </button>
        </div>

        <form onSubmit={handleDeckSubmit} className="deck-form">
          <label>
            <span>Deck Name</span>
            <input
              value={formState.deckName}
              onChange={(event) => setFormState({ ...formState, deckName: event.target.value })}
              required
              maxLength={120}
            />
          </label>
          <div className="commander-picker full-width">
            <label>
              <span>Commander</span>
              <input
                value={formState.commander}
                onChange={(event) => handleCommanderInputChange(event.target.value)}
                required
                maxLength={120}
                autoComplete="off"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={commanderResults.length > 0}
                aria-controls="commander-results"
              />
            </label>

            <label>
              <span>Second command-zone card (optional)</span>
              <input value={formState.additionalCommandZoneCard}
                onFocus={() => setActiveCommanderPicker('additional')}
                onChange={(event) => handleAdditionalCommandZoneInputChange(event.target.value)}
                maxLength={120} autoComplete="off" />
            </label>
            <label>
              <span>Second card role</span>
              <select value={formState.additionalCommandZoneRole}
                onChange={(event) => setFormState({ ...formState, additionalCommandZoneRole: event.target.value as 'commander' | 'background' })}>
                <option value="commander">Commander</option>
                <option value="background">Background</option>
              </select>
            </label>
            <label>
              <span>Companion (optional)</span>
              <input value={formState.companion}
                onChange={(event) => setFormState({ ...formState, companion: event.target.value })}
                maxLength={120} autoComplete="off" placeholder="Card with the companion ability" />
            </label>

            {commanderSearchLoading && (
              <p className="muted-text commander-status">Searching Scryfall...</p>
            )}

            {commanderSearchError && (
              <p className="error-text commander-error" role="alert">
                {commanderSearchError}
              </p>
            )}

            {commanderResults.length > 0 && (
              <div
                id="commander-results"
                className="commander-results"
                role="listbox"
                aria-label="Commander search results"
              >
                {commanderResults.map((card) => (
                  <button
                    key={card.id}
                    type="button"
                    className="commander-result"
                    role="option"
                    onClick={() => selectCommander(card)}
                  >
                    <img src={card.thumbnailUrl} alt={getCommanderImageAlt(card)} />
                    <span>
                      <strong>{card.name}</strong>
                      <small>{card.typeLine}</small>
                    </span>
                    <span className="badge badge-color">
                      {getCommanderDisplayColorIdentityCode(card, colorIdentities)}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {selectedCommanderCard && (
              <article className="commander-preview" aria-label="Selected commander">
                <img
                  src={selectedCommanderCard.imageUrl}
                  alt={getCommanderImageAlt(selectedCommanderCard)}
                />
                <div>
                  <span className="eyebrow">Selected Commander</span>
                  <h3>{selectedCommanderCard.name}</h3>
                  <p className="commander-type-line">{selectedCommanderCard.typeLine}</p>
                  {selectedCommanderCard.oracleText && <p>{selectedCommanderCard.oracleText}</p>}
                  <a href={selectedCommanderCard.scryfallUrl} target="_blank" rel="noreferrer">
                    View on Scryfall
                  </a>
                </div>
              </article>
            )}
          </div>
          <label>
            <span>Bracket</span>
            <input
              type="number"
              min={1}
              max={5}
              value={formState.bracket}
              onChange={(event) => setFormState({ ...formState, bracket: Number(event.target.value) })}
              required
            />
          </label>
          <label>
            <span>Color Identity</span>
            <select
              value={formState.colorIdentityId}
              onChange={(event) =>
                setFormState({ ...formState, colorIdentityId: Number(event.target.value) })
              }
              required
            >
              {colorIdentities.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.code ? `${item.code} - ${item.name}` : item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Archetype</span>
            <select
              value={formState.archetypeId ?? ''}
              onChange={(event) =>
                setFormState({
                  ...formState,
                  archetypeId: event.target.value ? Number(event.target.value) : null,
                })
              }
            >
              <option value="">Unassigned</option>
              {archetypes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className="full-width">
            <span>Description</span>
            <textarea
              value={formState.description}
              onChange={(event) => setFormState({ ...formState, description: event.target.value })}
              rows={3}
              maxLength={5000}
            />
          </label>

          <div className="form-actions full-width">
            <button type="submit" className="button-primary" disabled={submittingDeck}>
              {submittingDeck ? 'Saving…' : editingDeckId ? 'Update Deck' : 'Create & add cards'}
            </button>
            {!editingDeckId && <button type="submit" value="deck-only" className="button-secondary" disabled={submittingDeck}>Create deck only</button>}
            {editingDeckId && (
              <button type="button" className="button-secondary" onClick={resetDeckForm}>
                Cancel Edit
              </button>
            )}
          </div>
        </form>
      </section>
    )
  }

  function renderStatsView() {
    const totalDecks = stats?.totalDecks ?? 0
    const bracketChartItems: ChartDatum[] = (stats?.bracketBreakdown ?? [])
      .slice()
      .sort((first, second) => first.bracket - second.bracket)
      .map((item, index) => ({
        label: `Bracket ${item.bracket}`,
        value: item.deckCount,
        accent: bracketChartColors[index % bracketChartColors.length],
      }))
    const colorChartItems: ChartDatum[] = (stats?.colorUsage ?? []).map((item, index) => {
      const colorCode = item.colorCode || 'C'

      return {
        label: `${item.colorName} (${colorCode})`,
        value: item.deckCount,
        accent: getColorIdentityAccent(colorCode, index),
      }
    })
    const totalColorUses = getChartTotal(colorChartItems)
    const archetypeChartItems: ChartDatum[] = (stats?.archetypeBreakdown ?? [])
      .slice()
      .sort((first, second) => second.deckCount - first.deckCount)
      .map((item, index) => ({
        label: item.archetypeName || 'Unassigned',
        value: item.deckCount,
        accent: getChartAccent(index),
      }))

    return (
      <section className="panel" aria-labelledby="stats-heading">
        <div className="panel-heading compact">
          <span className="eyebrow">Personal Intel</span>
          <h2 id="stats-heading">Your Deck Statistics</h2>
          <p>Private performance and deck-building trends for your saved Commander decks.</p>
        </div>

        <div className="stats-grid private-overview" aria-label="Personal deck overview">
          <article className="stat-card accent-red">
            <span className="stat-label">Decks</span>
            <strong>{stats?.totalDecks ?? 0}</strong>
            <span className="stat-note">Saved lists</span>
          </article>
          <article className="stat-card accent-green">
            <span className="stat-label">Wins</span>
            <strong>{stats?.totalWins ?? 0}</strong>
            <span className="stat-note">Recorded games</span>
          </article>
          <article className="stat-card accent-purple">
            <span className="stat-label">Losses</span>
            <strong>{stats?.totalLosses ?? 0}</strong>
            <span className="stat-note">Recorded games</span>
          </article>
          <article className="stat-card accent-blue">
            <span className="stat-label">Win Rate</span>
            <strong>{stats?.overallWinRate ?? 0}%</strong>
            <span className="stat-note">{totalGames} games tracked</span>
          </article>
        </div>

        <div className="stats-charts">
          <article className="stat-chart-card">
            <div className="chart-card-heading">
              <h3>Bracket Spread</h3>
              <span>{totalDecks} decks</span>
            </div>
            <BreakdownBarChart items={bracketChartItems} emptyMessage="No bracket data yet." />
          </article>

          <article className="stat-chart-card">
            <div className="chart-card-heading">
              <h3>Color Mix</h3>
              <span>{colorChartItems.length} colors</span>
            </div>
            <BreakdownDonutChart
              items={colorChartItems}
              emptyMessage="No color usage data yet."
              centerLabel="Uses"
              ariaLabel={`Color mix chart covering ${totalColorUses} color uses across saved decks`}
            />
          </article>

          <article className="stat-chart-card wide">
            <div className="chart-card-heading">
              <h3>Archetype Profile</h3>
              <span>{archetypeChartItems.length} archetypes</span>
            </div>
            <BreakdownBarChart items={archetypeChartItems} emptyMessage="No archetype data yet." />
          </article>
        </div>
      </section>
    )
  }

  function renderAuthView() {
    return (
      <section className="auth-panel" aria-labelledby="auth-heading">
        <img className="brand-logo" src="/site-logo-full.png" alt="My Deck Manager" />
        <span className="eyebrow">{postLoginView ? 'Login Required' : 'Private Deck Dashboard'}</span>
        <h2 id="auth-heading">{authMode === 'login' ? 'Login to continue' : 'Create your account'}</h2>
        <p>
          {postLoginView === 'deck-form' ? 'Sign in to create your deck, then scan or paste its cards.' : postLoginView
            ? `Sign in to open your ${postLoginView}.`
            : 'Sign in to manage your decks, records, and private collection trends.'}
        </p>

        <form onSubmit={handleAuthSubmit} className="form-grid">
          {authMode === 'register' && (
            <>
              <label>
                <span>Name</span>
                <input name="name" required minLength={2} maxLength={120} />
              </label>
              <label>
                <span>Username</span>
                <input name="username" required minLength={3} maxLength={60} />
              </label>
              <label>
                <span>Email</span>
                <input name="email" type="email" required maxLength={254} />
              </label>
            </>
          )}

          {authMode === 'login' && (
            <label>
              <span>Username or Email</span>
              <input name="usernameOrEmail" required />
            </label>
          )}

          <label>
            <span>Password</span>
            <input name="password" type="password" required minLength={8} />
          </label>

          {authError && (
            <p className="error-text" role="alert">
              {authError}
            </p>
          )}

          <button type="submit" className="button-primary" disabled={loading}>
            {loading ? 'Working...' : authMode === 'login' ? 'Login' : 'Create Account'}
          </button>
        </form>

        <button
          className="button-text auth-toggle"
          onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}
        >
          {authMode === 'login' ? 'Need an account? Register' : 'Already have an account? Login'}
        </button>
      </section>
    )
  }

  return (
    <main className="app-shell dashboard-shell">
      <header className="top-bar">
        <div className="brand-lockup">
          <img src="/site-logo-compass.png" alt="" aria-hidden="true" />
          <div>
            <span className="eyebrow">My Deck Manager</span>
            <h1>Deck Dashboard</h1>
            <p>{username ? `Welcome back, ${username}.` : 'Public stats are open to everyone.'}</p>
          </div>
        </div>

        <nav className="top-actions" aria-label="Primary">
          <button
            className={`nav-button ${currentView === 'home' ? 'is-active' : ''}`}
            aria-current={currentView === 'home' ? 'page' : undefined}
            onClick={() => goToView('home')}
          >
            Home
          </button>
          <button
            className={`nav-button ${currentView === 'decks' ? 'is-active' : ''}`}
            aria-current={currentView === 'decks' ? 'page' : undefined}
            onClick={() => goToView('decks')}
          >
            Decks
          </button>
          <button
            className={`nav-button ${currentView === 'collection' ? 'is-active' : ''}`}
            aria-current={currentView === 'collection' ? 'page' : undefined}
            onClick={() => goToView('collection')}
          >
            Collection
          </button>
          <button
            className={`nav-button ${currentView === 'stats' ? 'is-active' : ''}`}
            aria-current={currentView === 'stats' ? 'page' : undefined}
            onClick={() => goToView('stats')}
          >
            My stats
          </button>
          {username ? (
            <button className="button-secondary" onClick={signOut}>
              Sign Out
            </button>
          ) : (
            <button
              className={`button-secondary ${currentView === 'login' ? 'is-active' : ''}`}
              onClick={openLogin}
            >
              Login
            </button>
          )}
        </nav>
      </header>
      {sessionNotice && <p role="alert">{sessionNotice}</p>}

      {actionError && (
        <p className="error-text dashboard-error" role="alert">
          {actionError}
        </p>
      )}

      {currentView === 'home' && renderHomeView()}
      {currentView === 'login' && renderAuthView()}
      {currentView === 'decks' && (decklistDeck && username
        ? <DecklistEditor key={decklistDeck.deckId} deck={decklistDeck} leaveGuardRef={leaveEditor} onClose={() => goToView('decks')}
            onCollection={() => goToView('collection', decklistDeck.deckId)}
            onSaved={count => setDecks(previous => previous.map(deck =>
              deck.deckId === decklistDeck.deckId ? { ...deck, cardCount: count } : deck))} />
        : renderDeckListView())}
      {currentView === 'deck-form' && renderDeckFormView()}
      {currentView === 'collection' && username && <CollectionView key={username}
        initialDeckId={collectionDeckId}
        onAddCards={() => decks.length ? goToView('decks') : openCreateDeckForm()}
        onOpenDeck={async id => {
          try {
            const deck = decks.find(item => item.deckId === id) ?? await apiRequest<Deck>(`/api/decks/${id}`)
            goToView('decks')
            setDecklistDeck(deck)
          } catch (error) {
            setActionError(error instanceof Error ? error.message : 'Unable to open this deck.')
          }
        }} />}
      {currentView === 'stats' && renderStatsView()}
    </main>
  )
}

export default App
