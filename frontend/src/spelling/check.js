import { normalizeWord, dictionaries, scan, wordKey } from './language.js'
import { finding, mergeFindings } from './findings.js'
import { formalChecks } from './rules.js'

const failures = {
  unsupported: 'Для Hunspell потрібні Worker, WASM і захищене з’єднання або localhost.',
  wasm: 'Не вдалося запустити Hunspell WASM.',
  worker: 'Збій Worker правопису.',
  timeout: 'Час очікування Hunspell вичерпано.',
  closed: 'Перевірку закрито.',
}

export async function checkBrowser(client, document, text, language, personal) {
  const parsed = scan(text)
  const matches = formalChecks(document, parsed)
  const words = parsed.tokens.filter(t => !t.skip && (language === 'auto' || t.language === language)
    && !personal[t.language].has(wordKey(t.word)))
  const groups = {}
  for (const token of words) (groups[token.language] ??= new Set()).add(token.word)
  const languages = Object.keys(groups)
  for (const lang of languages) groups[lang] = [...groups[lang]]

  const { unknown, error } = languages.length ? await client.request({ groups }) : { unknown: {} }
  const unavailable = languages.filter(lang => !unknown?.[lang])
  const misses = Object.fromEntries(languages.map(lang => [lang, new Set(unknown?.[lang])]))
  for (const token of words) {
    const { language: lang, index, end, word } = token
    if (!misses[lang].has(word)) continue
    const dictionary = dictionaries[lang]
    matches.push(finding(document, parsed, index, end, {
      source: 'Hunspell', ruleId: 'UNKNOWN_WORD', category: 'Орфографія',
      message: 'Слова немає у словнику. Перевірте написання або додайте власний термін.',
      language: lang, dictionary: dictionary.name + ' ' + dictionary.version,
    }))
  }
  const message = error ? failures[error] : unavailable.length
    ? 'Не завантажено словник ' + unavailable.map(lang => dictionaries[lang].name).join(', ') + '.'
    : null
  return {
    mistakes: mergeFindings(matches),
    spelling: { source: 'browser', code: message ? 'partial' : 'ok',
      checked: languages.filter(lang => !unavailable.includes(lang)),
      skipped: parsed.tokens.filter(t => t.skip || (language !== 'auto' && t.language !== language)).length,
      message: message && message + ' Формальні правила діють.' },
  }
}

// Store only context-free Worker results. A hit reuses no offsets, revisions
// or references to the previously selected occurrence.
export function suggestionCache(client) {
  const entries = new Map()
  async function lookup(match) {
    if (match.source !== 'Hunspell') return match
    const key = JSON.stringify([match.documentId, match.source, match.language,
      match.dictionary, normalizeWord(match.original)])
    let pending = entries.get(key)
    if (pending) entries.delete(key)
    else {
      pending = suggest(client, match).then(({ suggestions, suggestionState }) => ({
        suggestions, suggestionState,
      }))
      if (entries.size >= 64) entries.delete(entries.keys().next().value)
    }
    entries.set(key, pending)
    try {
      const data = await pending
      if (data.suggestionState === 'error' && entries.get(key) === pending) entries.delete(key)
      return { ...match, ...data }
    } catch (error) {
      if (entries.get(key) === pending) entries.delete(key)
      throw error
    }
  }
  return { lookup, clear: () => entries.clear(), get size() { return entries.size } }
}

export async function suggest(client, match) {
  const { suggestions = [], error } = await client.request({
    suggestion: { language: match.language, word: normalizeWord(match.original) },
  })
  return { ...match, suggestions, suggestionState: error ? 'error' : suggestions.length ? 'ready' : 'empty' }
}
