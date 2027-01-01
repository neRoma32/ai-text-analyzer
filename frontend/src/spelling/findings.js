export function finding(document, scan, index, end, details) {
  return {
    documentId: document.id, revision: document.revision,
    offset: scan.positions[index], length: scan.positions[end] - scan.positions[index],
    original: scan.text.slice(index, end), severity: 'error',
    suggestions: [], suggestionState: 'deferred', ...details,
  }
}

export function fromLanguageTool(document, text, matches) {
  const chars = Array.from(text)
  return matches.map(m => ({
    ...m, documentId: document.id, revision: document.revision, language: 'uk',
    source: 'LanguageTool', ruleId: m.rule_id || m.ruleId || 'LT_UNSPECIFIED',
    original: chars.slice(m.offset, m.offset + m.length).join(''),
    severity: 'error', suggestionState: m.suggestions?.length ? 'ready' : 'empty',
    suggestions: m.suggestions || [],
  }))
}

// One problem can have multiple sources. Keep independent overlapping problems.
export function mergeFindings(matches) {
  const unique = new Map()
  for (const item of matches) {
    const key = JSON.stringify([item.documentId, item.revision, item.offset, item.length,
      item.original, item.language, item.category, item.category === 'Орфографія' ? '' : item.message])
    const first = unique.get(key)
    if (!first) {
      unique.set(key, { ...item })
      continue
    }
    first.sources = [...new Set([...(first.sources || [first.source]), item.source])]
    first.suggestions = [...new Set([...first.suggestions, ...item.suggestions])]
    if (first.suggestions.length) first.suggestionState = 'ready'
  }
  return [...unique.values()].sort((a, b) => a.offset - b.offset || b.length - a.length)
}
