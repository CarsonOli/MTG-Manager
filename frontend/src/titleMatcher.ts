// Index printed English titles once, so scanning a line never requires a network lookup.
function words(text: string) {
  return text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) ?? []
}

// Dice similarity over character pairs tolerates individual OCR substitutions and dropped letters.
function similarity(left: string, right: string) {
  if (left === right) return 1
  if (Math.abs(left.length - right.length) > Math.max(left.length, right.length) * 0.25) return 0
  const pairs = new Map<string, number>()
  for (let i = 1; i < left.length; i++) {
    const pair = left.slice(i - 1, i + 1)
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1)
  }
  let shared = 0
  for (let i = 1; i < right.length; i++) {
    const pair = right.slice(i - 1, i + 1)
    const count = pairs.get(pair) ?? 0
    if (count) { shared++; pairs.set(pair, count - 1) }
  }
  return (2 * shared) / (left.length + right.length - 2)
}

export function createTitleMatcher(names: Iterable<string>) {
  const exact = new Map<string, string>()
  const multiwordByLength = new Map<number, string[]>()
  const byWord = new Map<string, Set<string>>()
  for (const name of names) {
    const tokens = words(name)
    const key = tokens.join(' ')
    exact.set(key, name)
    if (tokens.length > 1) {
      const length = tokens.join('').length
      if (!multiwordByLength.has(length)) multiwordByLength.set(length, [])
      multiwordByLength.get(length)!.push(key)
    }
    for (const token of tokens) {
      if (token.length < 3) continue
      if (!byWord.has(token)) byWord.set(token, new Set())
      byWord.get(token)!.add(key)
    }
  }
  return (line: string, focusedStrip = false) => {
    const tokens = words(line)
    if (!tokens.length || tokens.length > 16) return null
    // Strip short OCR debris from frames and mana symbols at the edges of title bars.
    const spans: string[] = []
    for (let first = 0; first <= Math.min(2, tokens.length - 1); first++) {
      if (first && tokens[first - 1].length > 2) break
      for (let end = tokens.length; end > first && end >= tokens.length - 3; end--) {
        if (end < tokens.length && tokens[end].length > 3) break
        const span = tokens.slice(first, end).join(' ')
        const matched = exact.get(span)
        if (matched) return { name: matched, score: 1 }
        spans.push(span)
      }
    }
    if (focusedStrip) {
      // In a cropped title bar the mana cost sometimes appears as a trailing alphanumeric blob.
      for (let end = tokens.length - 1; end >= Math.max(2, tokens.length - 3); end--) {
        const suffix = tokens.slice(end).join('')
        const name = exact.get(tokens.slice(0, end).join(' '))
        if (name && suffix.length <= 9 && /\d/.test(suffix)) return { name, score: 0.98 }
      }
      // OCR can fuse several words into one. Allow a single substituted glyph only if
      // exactly one multiword title has that spelling and length in the current catalog.
      for (const span of spans) {
        if (span.includes(' ') || span.length < 8) continue
        let unique: string | undefined
        for (const key of multiwordByLength.get(span.length) ?? []) {
          const compact = key.replaceAll(' ', '')
          let differences = 0
          for (let i = 0; i < span.length && differences <= 1; i++) {
            if (compact[i] !== span[i]) differences++
          }
          if (differences > 1) continue
          if (unique) { unique = undefined; break }
          unique = key
        }
        if (unique) return { name: exact.get(unique)!, score: 0.95 }
      }
    }
    // Only distinctive shared words generate fuzzy candidates. Common rules text produces many false hits.
    const candidates = new Set<string>()
    for (const token of tokens) {
      const titles = byWord.get(token)
      if (titles && titles.size <= 200) for (const title of titles) candidates.add(title)
    }
    let best = '', score = 0, runnerUp = 0
    for (const title of candidates) {
      if (title.length < 8) continue
      const value = Math.max(...spans.map(span => similarity(span, title)))
      if (value > score) { runnerUp = score; score = value; best = title }
      else runnerUp = Math.max(runnerUp, value)
    }
    return score >= 0.83 && score - runnerUp >= 0.055 ? { name: exact.get(best)!, score } : null
  }
}

// Require surrounding prose before rejecting a weak second match below a card's artwork.
export function bodyTextRepeatsTitle(line: string, title: string) {
  const tokens = words(line)
  const titleWords = new Set(words(title))
  return tokens.some(token => token.length >= 4 && titleWords.has(token)) &&
    tokens.filter(token => token.length >= 3 && !titleWords.has(token)).length >= 2
}
