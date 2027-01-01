// API рахує кодові точки, а slice та selectionStart у DOM — одиниці UTF-16.
export function editorMistakes(text, matches, ignored) {
  if (!matches?.length) return []
  const boundaries = [0]
  for (const char of text) boundaries.push(boundaries.at(-1) + char.length)

  const visible = []
  const valid = matches.filter(m => Number.isInteger(m?.offset) && Number.isInteger(m.length)
    && m.offset >= 0 && m.length > 0 && m.offset + m.length < boundaries.length)
  valid.sort((a, b) => a.offset - b.offset || b.length - a.length)
  for (const match of valid) {
    const start = boundaries[match.offset]
    const end = boundaries[match.offset + match.length]
    const word = text.slice(start, end)
    const key = JSON.stringify([word, match.category, match.message])
    if (ignored.some(item => item.key === key && (item.all || item.start === start))) continue
    const item = { ...match, start, end, key, word }
    // Keep independent conflicts selectable without duplicating text in the overlay.
    const previous = visible.at(-1)
    if (previous && start < previous.end) {
      if (match.ruleId) (previous.related ??= []).push(item)
    } else visible.push(item)
  }
  return visible
}

// Зберігаємо разове ігнорування тільки для незміненого входження.
// Позиція курсора допомагає розрізнити однакові слова поруч.
export function moveIgnored(items, before, after, caret) {
  if (!after.trim()) return []
  if (!items.length || before === after) return items
  const delta = after.length - before.length
  let left = 0
  const limit = caret ?? after.length
  while (left < limit && left < before.length && before[left] === after[left]) left++
  let right = before.length
  const suffixStart = caret ?? left
  while (right > 0 && right + delta > suffixStart && before[right - 1] === after[right + delta - 1]) right--
  left = Math.min(left, right)
  return items.flatMap(item => {
    if (item.all || item.end <= left) return [item]
    if (item.start < right) return []
    return [{ ...item, start: item.start + delta, end: item.end + delta }]
  })
}
