const scryfallBaseUrl = 'https://api.scryfall.com'
const colorOrder = ['W', 'U', 'B', 'R', 'G']

type ColorIdentityLookup = {
  code?: string
}

type ScryfallImageUris = {
  small?: string
  normal?: string
  art_crop?: string
}

type ScryfallCardFace = {
  name: string
  oracle_text?: string
  image_uris?: ScryfallImageUris
}

type ScryfallCard = {
  id: string
  name: string
  type_line: string
  oracle_text?: string
  color_identity: string[]
  image_uris?: ScryfallImageUris
  card_faces?: ScryfallCardFace[]
  scryfall_uri: string
}

type ScryfallListResponse = {
  data?: ScryfallCard[]
}

export type CommanderCard = {
  id: string
  name: string
  typeLine: string
  oracleText: string
  colorIdentity: string[]
  imageUrl: string
  thumbnailUrl: string
  scryfallUrl: string
}

// Keeps user text safely inside a quoted Scryfall search value.
function quoteScryfallValue(value: string) {
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

// Scryfall returns two-faced card images on card_faces, so image lookup needs a fallback chain.
function getCardImageUris(card: ScryfallCard) {
  return card.image_uris ?? card.card_faces?.find((face) => face.image_uris)?.image_uris
}

// Converts Scryfall's card shape into the smaller commander shape the UI needs.
function mapCommanderCard(card: ScryfallCard): CommanderCard | null {
  const images = getCardImageUris(card)
  const oracleText =
    card.oracle_text ?? card.card_faces?.map((face) => face.oracle_text).filter(Boolean).join('\n\n') ?? ''

  if (!images?.normal && !images?.small) {
    return null
  }

  return {
    id: card.id,
    name: card.name,
    typeLine: card.type_line,
    oracleText,
    colorIdentity: card.color_identity,
    imageUrl: images.normal ?? images.small ?? '',
    thumbnailUrl: images.small ?? images.normal ?? '',
    scryfallUrl: card.scryfall_uri,
  }
}

// Searches legal legendary creatures so newly saved deck commanders use Scryfall's exact card names.
export async function searchCommanderCards(query: string, signal?: AbortSignal) {
  const trimmedQuery = query.trim()

  if (trimmedQuery.length < 2) {
    return []
  }

  const searchQuery = `name:${quoteScryfallValue(trimmedQuery)} t:legendary t:creature legal:commander`
  const params = new URLSearchParams({
    q: searchQuery,
    unique: 'cards',
    order: 'name',
  })

  const response = await fetch(`${scryfallBaseUrl}/cards/search?${params.toString()}`, { signal })

  if (response.status === 404) {
    return []
  }

  if (!response.ok) {
    throw new Error('Scryfall search is unavailable right now.')
  }

  const payload = (await response.json()) as ScryfallListResponse
  return (payload.data ?? []).map(mapCommanderCard).filter((card): card is CommanderCard => card !== null)
}

// Looks up existing saved commander names for public top-commander images.
export async function getCommanderCardByExactName(name: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ exact: name })
  const response = await fetch(`${scryfallBaseUrl}/cards/named?${params.toString()}`, { signal })

  if (response.status === 404) {
    return null
  }

  if (!response.ok) {
    throw new Error('Scryfall card lookup is unavailable right now.')
  }

  return mapCommanderCard((await response.json()) as ScryfallCard)
}

// Normalizes color codes so Scryfall's order and the database's display order compare by color set.
export function normalizeColorIdentityCode(colorIdentityCode: string) {
  const uppercaseCode = colorIdentityCode.toUpperCase()
  const normalizedCode = colorOrder.filter((color) => uppercaseCode.includes(color)).join('')

  return normalizedCode || 'C'
}

// Matches Scryfall color identity ordering to a stable WUBRG/C code for comparisons.
export function getCommanderColorIdentityCode(card: CommanderCard) {
  return normalizeColorIdentityCode(card.colorIdentity.join(''))
}

// Finds the local lookup record even when its display code uses guild/shard/clan ordering.
export function getCommanderColorIdentityLookup<T extends ColorIdentityLookup>(
  card: CommanderCard,
  colorIdentities: T[],
) {
  const commanderColorCode = getCommanderColorIdentityCode(card)

  return colorIdentities.find(
    (item) => item.code && normalizeColorIdentityCode(item.code) === commanderColorCode,
  )
}

// One catalog download checks an entire photograph, including repeated cards.
let nameCatalog: Map<string, string> | undefined
export async function getCardNameCatalog(signal: AbortSignal) {
  if (nameCatalog) return nameCatalog
  const response = await fetch(`${scryfallBaseUrl}/catalog/card-names`, { signal })
  if (!response.ok) throw new Error('Card-name lookup is unavailable.')
  const { data } = await response.json() as { data: string[] }
  nameCatalog = new Map(data.map(name => [name.toLowerCase(), name]))
  return nameCatalog
}

export type CollectionMetadata = {
  name: string
  identity: string
  manaValue: number
  image: string
}

export function cardNameKey(name: string) {
  return name.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('’', "'")
}

// Cache public catalog data only. Ownership and quantities always come from the signed-in account.
const collectionCatalog = new Map<string, CollectionMetadata | null>()

export async function getCollectionMetadata(names: string[], signal: AbortSignal) {
  const requested = new Map(names.map(name => [cardNameKey(name), name]))
  const pending = [...requested].filter(([key]) => !collectionCatalog.has(key))
  for (let i = 0; i < pending.length; i += 75) {
    // Scryfall accepts 75 identifiers per request and asks clients to pace successive requests.
    if (i) await new Promise(resolve => setTimeout(resolve, 120))
    signal.throwIfAborted()
    const batch = pending.slice(i, i + 75)
    const response = await fetch(`${scryfallBaseUrl}/cards/collection`, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifiers: batch.map(([, name]) => ({ name })) }),
    })
    if (!response.ok) throw new Error('Card details could not be loaded from Scryfall.')
    type CatalogCard = ScryfallCard & {
      cmc: number
    }
    const payload: { data: CatalogCard[]; not_found?: { name: string }[] } = await response.json()
    const matches = new Map<string, CollectionMetadata>()
    const faces = new Map<string, CollectionMetadata>()
    for (const card of payload.data) {
      const images = getCardImageUris(card)
      const metadata = { name: card.name, identity: normalizeColorIdentityCode(card.color_identity.join('')),
        manaValue: card.cmc, image: images?.normal ?? images?.small ?? '' }
      matches.set(cardNameKey(card.name), metadata)
      for (const face of card.card_faces ?? []) faces.set(cardNameKey(face.name), metadata)
    }
    const missing = new Set(payload.not_found?.map(item => cardNameKey(item.name)) ?? [])
    for (const [key] of batch) {
      collectionCatalog.set(key, missing.has(key) ? null : matches.get(key) ?? faces.get(key) ?? null)
    }
  }
  return new Map([...requested.keys()].map(key => [key, collectionCatalog.get(key) ?? null]))
}
