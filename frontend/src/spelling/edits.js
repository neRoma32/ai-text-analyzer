import { scan } from './language.js'
import { formalChecks } from './rules.js'

// Single replacement [left, right). Work in the caller's units: code points
// for findings, DOM offsets for the textarea's occurrence exclusions.
export function changedSpan(before, after, caret) {
  const delta = after.length - before.length
  const limit = Math.min(before.length, after.length)
  let prefix = 0
  let suffix = 0
  while (prefix < limit && before[prefix] === after[prefix]) prefix++
  while (suffix < limit && before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++
  const right = before.length - suffix
  if (prefix + suffix <= limit) return { left: prefix, right, delta }

  // Multiple equally good alignments (e.g. deleting either "bad " in
  // "bad bad "). Without a reliable caret discard the entire ambiguous part.
  if (!Number.isInteger(caret) || caret < right + delta || caret > prefix + Math.max(delta, 0)) {
    return { left: Math.min(right, right + delta), right: prefix - Math.min(delta, 0), delta }
  }
  const end = caret - delta
  return { left: Math.min(end, caret), right: end, delta }
}

function context(chars, start, end) {
  // Discard the edited sentences and one neighbour on each side. Treat a
  // punctuation run as one boundary, and inspect both the old and new text.
  function edge(index, step) {
    let boundaries = 0
    let separator = false
    while (index >= 0 && index < chars.length) {
      const current = /[.!?…\n]/u.test(chars[index])
      if (current && !separator && ++boundaries === 2) return index
      separator = current
      index += step
    }
    return index
  }
  return { left: edge(start - 1, -1) + 1, right: edge(end, 1) + 1 }
}

const ruleKey = m => [m.ruleId, m.offset, m.length].join('/')

export function moveFindings(matches, before, after, caret, document) {
  if (!matches.length || !after.trim()) return []
  const old = Array.from(before)
  const next = Array.from(after)
  if (next.length > 5000) return []
  const parsed = scan(after)
  const { left, right, delta } = changedSpan(old, next, parsed.positions[caret])
  const words = new Map()
  for (const token of parsed.tokens) {
    if (!token.skip) words.set(parsed.positions[token.index], token)
  }
  let rules, oldContext, newContext
  const kept = []
  for (const m of matches) {
    if (m.documentId !== document.id || !Number.isInteger(m.offset) || !Number.isInteger(m.length) ||
        m.offset < 0 || m.length <= 0 || m.offset + m.length > old.length) continue
    const end = m.offset + m.length
    if (end > left && m.offset < right) continue
    const offset = end <= left ? m.offset : m.offset + delta
    if (old.slice(m.offset, end).join('') !== m.original ||
        next.slice(offset, offset + m.length).join('') !== m.original) continue
    const moved = { ...m, revision: document.revision, offset }
    if (m.source === 'rules') {
      // Revalidate cheap local predicates, including neighbours and repeats.
      rules ??= new Map(formalChecks(document, parsed).map(item => [ruleKey(item), item]))
      const fresh = rules.get(ruleKey(moved))
      if (fresh) kept.push(fresh)
      continue
    }
    if (m.source === 'Hunspell' ||
        (m.source === 'LanguageTool' && m.ruleId === 'MORFOLOGIK_RULE_UK_UA')) {
      const token = words.get(offset)
      if (token?.language !== m.language || parsed.positions[token.end] !== offset + m.length) continue
    } else {
      oldContext ??= context(old, left, right)
      newContext ??= context(next, left, right + delta)
      if ((end > oldContext.left && m.offset < oldContext.right) ||
          (offset + m.length > newContext.left && offset < newContext.right)) continue
    }
    kept.push(moved)
  }
  return kept
}
