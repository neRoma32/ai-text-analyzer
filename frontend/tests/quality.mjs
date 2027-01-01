// node --conditions=browser tests/quality.mjs <read-only research folder>
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadModule, HUNSPELL_VERSION } from '@farscrl/hunspell-wasm'
import { checkBrowser, suggest } from '../src/spelling/check.js'
import { dictionaries, normalizeWord } from '../src/spelling/language.js'

const read = name => JSON.parse(readFileSync(join(process.argv[2], name + '.json')))
const cases = read('suite')
assert.equal(cases.length, 95)
const controls = {}
for (const lang of ['uk', 'en']) {
  for (const prefix of ['', 'perf-', 'formal-']) Object.assign(controls, read(prefix + 'lt-' + lang).results)
}
assert.equal(Object.keys(controls).length, 95)
assert.equal(HUNSPELL_VERSION, '1.7.3')
const factory = await loadModule()
const engines = {}
for (const [lang, { name }] of Object.entries(dictionaries)) {
  const paths = ['aff', 'dic'].map(ext => {
    const file = name + '.' + ext
    return factory.mountBuffer(readFileSync(new URL('../public/spell/' + file, import.meta.url)), file)
  })
  engines[lang] = factory.create(...paths)
  paths.forEach(factory.unmount)
}
const client = {
  request({ groups, suggestion }) {
    if (suggestion) return { suggestions: engines[suggestion.language].suggest(suggestion.word).slice(0, 5) }
    const unknown = {}
    for (const [lang, words] of Object.entries(groups)) unknown[lang] = words.filter(w => !engines[lang].spell(w))
    return { unknown }
  },
}
for (const [text, words] of [
  ['Сьогодні я працюю над проєктом AI Text Analyzer, який використовує Python, FastAPI та React.', []],
  ['Я створюю програму для text analysis та автоматичної перевірки правопису.', []],
  ['🙂 І. П. Коваль знайшов помилкку. This is a speling mistake.', [['помилкку', 'помилку'], ['speling', 'spelling']]],
  ['Ґанок, Європа, Іван, Їжак, пʼять. Python API and GitHub. We recieved a mesage у текссті.',
    [['recieved', 'received'], ['mesage', 'message'], ['текссті', 'тексті']]],
]) {
  const expected = words.map(([word, value]) => {
    const start = Array.from(text.slice(0, text.indexOf(word))).length
    return [start, start + word.length, value]
  })
  cases.push({ id: cases.length + 1, kind: 'mixed', text, expected })
}

const report = {}
for (const { id, kind, text, expected } of cases) {
  const group = ['spell', 'clean'].includes(kind) ? 'spelling'
    : ['grammar', 'style', 'mixed'].includes(kind) ? kind : 'formal'
  const { mistakes } = await checkBrowser(client, { id, revision: 0 }, text, 'auto', { uk: new Set(), en: new Set() })
  const combined = []
  for (const m of mistakes) {
    const choices = m.source === 'Hunspell' ? (await suggest(client, m)).suggestions : m.suggestions
    combined.push([m.offset, m.offset + m.length, choices, m.source])
  }
  for (const engine of ['Hunspell', 'rules', 'combined', 'LanguageTool']) {
    if (engine === 'LanguageTool' && !controls[id]) continue
    const items = engine === 'LanguageTool' ? [...controls[id]] :
      combined.filter(m => engine === 'combined' || m[3] === engine)
    const row = (report[group] ??= {})[engine] ??= { tp: 0, fn: 0, fp: 0, exact: 0, first: 0, top5: 0, normalized: 0, extra: [] }
    const chars = Array.from(text)
    const edit = (a, b, s) => [...chars.slice(0, a), s, ...chars.slice(b)].join('')
    for (const [x, y, goal] of expected) {
      const k = items.findIndex(([a, b]) => ['spelling', 'mixed'].includes(group)
        ? a === x && b === y : Math.max(a, x) < Math.min(b, y))
      if (k < 0) { row.fn++; continue }
      const [[a, b, suggestions]] = items.splice(k, 1)
      const values = suggestions.slice(0, 5).map(s => edit(a, b, s))
      row.tp++
      if (a === x && b === y) row.exact++
      if (values[0] === edit(x, y, goal)) row.first++
      if (values.includes(edit(x, y, goal))) row.top5++
      if (values.map(normalizeWord).includes(normalizeWord(edit(x, y, goal)))) row.normalized++
    }
    row.fp += items.length
    for (const [a, b] of items) row.extra.push([id, chars.slice(a, b).join('')])
  }
}
Object.values(engines).forEach(engine => engine.dispose())
console.log(JSON.stringify(report, null, 2))
assert.equal(report.spelling.combined.tp, 32)
assert.equal(report.mixed.combined.tp, 5)
