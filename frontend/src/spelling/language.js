export const dictionaries = {
  uk: { name: 'uk_UA', version: '6.8.6',
    aff: 'c5b8cfac769087dce500d26480bbbf4ff9f3375e6af8849c17001c20b5d5e3b7',
    dic: '101d91b32bc514b5aeb39f8ebbdb41121924f09819f7fe6eb4741365f147b9d8' },
  en: { name: 'en_US', version: '2026.02.25',
    aff: '526e1dc32d1c0e8806dd72809c017b5546f2104b08b9424a4c47311aca526cca',
    dic: 'ab012ae86ce4b46b60db5b150869288de9c4a87bc747911764e582125b1b961e' },
}

const alphabet = {
  uk: /^[а-щьюяєіїґ]+(?:['-][а-щьюяєіїґ]+)*$/iu,
  en: /^[a-z]+(?:['-][a-z]+)*$/i,
}
const terms = new Set(['AI', 'API', 'FastAPI', 'GitHub', 'Python', 'React', 'JavaScript',
  'TypeScript', 'WebAssembly', 'WASM', 'HTML', 'CSS', 'JSON', 'SQL', 'URL', 'PDF', 'DOCX', 'TXT'])
const short = /^(?:стор|рис|табл|див|ім|вул|рр?|грн|Dr|Mr|Mrs|Ms|Prof|etc|vs)$/i
const units = /^(?:км|см|мм|м|кг|г|мг|л|мл|мс|с|год|хв|грн|km|cm|mm|kg|mg|ms|ml|px)$/i

export const normalizeWord = word => word.normalize('NFC').replace(/[’ʼ]/gu, "'").replace(/[‐‑]/gu, '-')
export const wordKey = word => normalizeWord(word).toLowerCase()

export function languageOf(word) {
  const value = normalizeWord(word)
  if (alphabet.uk.test(value)) return 'uk'
  if (alphabet.en.test(value)) return 'en'
  return 'und'
}

export function personalWord(raw, language) {
  if (typeof raw !== 'string') return null
  const value = normalizeWord(raw.trim())
  return value.length <= 80 && dictionaries[language] && languageOf(value) === language ? value : null
}

// Replace protected spans without shifting RegExp indices (UTF-16).
export function scan(text) {
  const mask = value => '\u0000'.repeat(value.length)
  const plain = text
    .replace(/\x60{3}[\s\S]*?\x60{3}|\x60[^\n\x60]+\x60|^(?:\s*(?:const|let|var|def|import|function|return)\s+|.*(?:=>|===)).*$/gm, mask)
    .replace(/(?:https?:\/\/|www\.)[^\s]+|(?<![\w.+-])[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?<![a-z0-9-])(?<![a-z0-9-]\.)(?:[a-z0-9-]+\.)+(?:com|net|org|ua|io|dev|edu)\b(?:\/\S*)?/gi, mask)
    .replace(/(?<!\w\.)\b\w+(?:\.\w+)*\([^()\n]*\)|(?:\p{Lu}\.){2,}|(?:e\.g\.|i\.e\.)/gu, mask)
  const positions = [0]
  let cp = 0
  for (const char of text) {
    if (char.length === 2) positions.push(cp)
    positions.push(++cp)
  }
  const tokens = []
  for (const match of plain.matchAll(/[\p{L}\p{M}\d_]+(?:['’ʼ‐‑-][\p{L}\p{M}\d_]+)*/gu)) {
    const [raw] = match
    const index = match.index
    const end = index + raw.length
    const word = normalizeWord(raw)
    const language = languageOf(word)
    const abbreviation = plain[end] === '.' && (short.test(word) || /^\p{Lu}$/u.test(word))
    const skip = language === 'und' || abbreviation || terms.has(word) || word.length > 80 ||
      (units.test(word) && /\d\s*$/u.test(plain.slice(Math.max(0, index - 6), index)))
    tokens.push({ word, language, index, end, skip, abbreviation })
  }
  return { text, plain, positions, tokens }
}
