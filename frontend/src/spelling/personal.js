import { personalWord, wordKey } from './language.js'

export function readPersonal(user, privacy) {
  const key = user && !privacy ? 'textAnalyzerWords:' + user : null
  const words = { uk: [], en: [] }
  if (key) {
    try {
      const stored = JSON.parse(localStorage.getItem(key) || '{}')
      for (const lang of ['uk', 'en']) {
        const list = stored[lang] ?? []
        const valid = list.map(word => personalWord(word, lang)).filter(Boolean)
        words[lang] = [...new Map(valid.map(word => [wordKey(word), word])).values()]
      }
    } catch {
      return { key, words, temporary: true }
    }
  }
  return { key, words, temporary: !key }
}

export function editPersonal(state, language, raw, remove = false) {
  const word = personalWord(raw, language)
  if (!word) return { error: 'Введіть одне слово обраною мовою до 80 символів.' }
  const list = state.words[language]
  const rest = list.filter(entry => wordKey(entry) !== wordKey(word))
  if (!remove && rest.length !== list.length) return { error: 'Таке слово вже є.' }
  const words = { ...state.words, [language]: remove ? rest : [...list, word] }
  let temporary = state.temporary
  if (!temporary) {
    try {
      localStorage.setItem(state.key, JSON.stringify(words))
    } catch {
      temporary = true
    }
  }
  return { ...state, words, temporary }
}

export function personalKeys({ words }) {
  return Object.fromEntries(['uk', 'en'].map(lang => [lang, new Set(words[lang].map(wordKey))]))
}
