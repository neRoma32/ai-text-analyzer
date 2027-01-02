import assert from 'node:assert/strict'
import test from 'node:test'
import { checkBrowser, suggestionCache } from '../src/spelling/check.js'
import { changedSpan, moveFindings } from '../src/spelling/edits.js'
import { scan } from '../src/spelling/language.js'
import { fromLanguageTool } from '../src/spelling/findings.js'
import { editorMistakes, moveIgnored } from '../src/services/mistakes.js'

const doc = { id: 1, revision: 42 }
const allUnknown = { request: ({ groups }) => ({ unknown: groups }) }
const personal = { uk: new Set(), en: new Set() }
const findings = async text => (await checkBrowser(allUnknown, doc, text, 'auto', personal)).mistakes
const words = items => items.filter(m => m.source === 'Hunspell').map(m => m.original)

test('shift by code points, validate the document, old text and entire new token', async () => {
  const text = 'Ґедзь, Єнот Іван Їжак. 🙂 speling'
  const items = await findings(text)
  const after = '🙂🙂 ' + text.replace('Ґедзь', 'Ґедз')
  const moved = moveFindings(items, text, after, 10, { id: 1, revision: 43 })
  assert.deepEqual(words(moved), ['Єнот', 'Іван', 'Їжак', 'speling'])
  assert.ok(moved.every(m => m.revision === 43))
  assert.equal(moved.at(-1).offset, items.at(-1).offset + 2)
  assert.equal(editorMistakes(after, moved, []).at(-1).start, after.indexOf('speling'))
  assert.deepEqual(moveFindings(items, text, after, 10, { id: 2 }), [])
  assert.deepEqual(moveFindings([{ ...items[1], original: 'Іван' }], text, after, 10, doc), [])
  assert.deepEqual(moveFindings(items, text, text + 'a'.repeat(5000), 0, doc), [])
})

test('word boundaries, combining marks, apostrophes, splitting and merging', async () => {
  const text = 'bad word дім'
  const items = await findings(text)
  for (const separator of ['', '-', '‑', 'ʼ', '’', "'", '\u0301']) {
    const after = text.replace(' ', separator)
    assert.deepEqual(words(moveFindings(items, text, after, 3 + separator.length, doc)), ['дім'])
  }
  for (const [after, expected] of [
    ['b ad word дім', ['word', 'дім']], ['abad word дім', ['word', 'дім']],
    ['bad word\u0301 дім', ['bad', 'дім']], ['bad🙂word дім', ['bad', 'word', 'дім']],
    ['bad word.com дім', ['bad', 'дім']], ['bad word@test.com дім', ['bad', 'дім']],
    ['bad word() дім', ['bad', 'дім']], ['bad, word дім', ['bad', 'word', 'дім']],
  ]) assert.deepEqual(words(moveFindings(items, text, after, undefined, doc)), expected, after)
  for (const raw of ['п’ять', 'пʼять', "п'ять", 'і\u0308жак']) {
    assert.deepEqual(words(moveFindings(await findings(raw), raw, '🙂 ' + raw, 3, doc)), [raw])
  }
})

test('only confirmed formal rules survive, including adjacent punctuation and repetitions', async () => {
  const before = 'Слово слово,текст. Там  пробіл.'
  const items = await findings(before)
  const after = 'Слово слово, текст. Там  пробіл.'
  const rules = list => list.filter(m => m.source === 'rules').map(m => m.ruleId)
  assert.deepEqual(rules(items), ['REPEAT', 'AFTER_SIGN', 'EXTRA_SPACE'])
  const moved = moveFindings(items, before, after, 13, doc)
  assert.deepEqual(rules(moved), ['REPEAT', 'EXTRA_SPACE'])
  assert.deepEqual(rules(moveFindings(moved, after, after.replace('слово', 'слова'), 11, doc)), ['EXTRA_SPACE'])
})

test('LanguageTool spelling survives nearby edits, contextual advice invalidates neighbours', () => {
  const text = 'Раз. Два. Три. Тут. П’ять. Далі. Кінець.'
  const list = fromLanguageTool(doc, text, ['Раз', 'Два', 'Три', 'Тут', 'П’ять', 'Далі', 'Кінець']
    .map(w => ({ rule_id: 'CONTEXT', offset: text.indexOf(w), length: w.length })))
  list.push({ ...list[2], ruleId: 'MORFOLOGIK_RULE_UK_UA' })
  const moved = moveFindings(list, text, text.replace('Тут', 'Там'), 18, doc)
  assert.deepEqual(moved.map(m => m.original), ['Раз', 'Два', 'Далі', 'Кінець', 'Три'])
  const joined = moveFindings(list, text, text.replace('Три. Тут', 'ТриТут'), 13, doc)
  assert.deepEqual(joined.map(m => m.original), ['Раз', 'Далі', 'Кінець'])
})

test('caret disambiguates deleting or inserting identical occurrences, including an emoji', async () => {
  const first = '🙂 bad. '
  const before = first.repeat(3)
  const items = editorMistakes(before, await findings(before), [])
  for (let i = 0; i < items.length; i++) {
    const caret = first.length * i
    const after = first.repeat(2)
    const moved = moveIgnored(items, before, after, caret)
    assert.equal(moved.length, 2)
    assert.deepEqual(moveIgnored([items[i]], before, after, caret), [])
    assert.deepEqual(moved.map(m => m.start), [3, 3 + first.length])
    assert.equal(moveIgnored([items[i]], before, first + before, caret + first.length)[0].start,
      items[i].start + first.length)
  }
  assert.deepEqual(moveIgnored(items, before, first.repeat(2)), [])
})

test('seeded edits retain only ranges confirmed by independent full rechecks', async () => {
  let seed = 21
  const integer = limit => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed % limit
  }
  let text = '🙂 Hello,світ. Їжак. Test test. Bad bad. '
  let items = await findings(text)
  const insertions = ['', ' ', '.', '🙂', '\n', 'я', 'aa ', '🙂 bad ', 'bad ', '’', ' - ', '\u0301']
  let kept = 0
  for (let n = 0; n < 1200; n++) {
    const chars = Array.from(text)
    const start = integer(chars.length + 1)
    const cut = integer(Math.min(5, chars.length - start + 1))
    const part = insertions[integer(insertions.length)]
    const prefix = chars.slice(0, start).join('') + part
    const after = prefix + chars.slice(start + cut).join('')
    if (after === text) continue
    const span = changedSpan(chars, Array.from(after), Array.from(prefix).length)
    assert.ok(span.left <= span.right && span.left >= 0 && span.right <= chars.length)
    const moved = moveFindings(items, text, after, prefix.length, doc)
    kept += moved.length
    items = await findings(after)
    const keys = new Set(items.map(m => JSON.stringify(m)))
    for (const m of moved) assert.ok(keys.has(JSON.stringify(m)), 'step ' + n)
    text = after
  }
  assert.ok(kept > 1000)
})

test('cache is bounded, case-sensitive and scoped to language, dictionary, document and engine', async () => {
  let calls = 0
  const cache = suggestionCache({ request: async () => ({ suggestions: [String(++calls)] }) })
  const item = (await findings('п’ять'))[0]
  const result = await cache.lookup(item)
  const hit = await cache.lookup({ ...item, revision: 93, offset: 15, original: "п'ять" })
  assert.deepEqual(hit.suggestions, result.suggestions)
  assert.equal(hit.offset, 15)
  assert.equal(hit.revision, 93)
  for (const change of [{ language: 'en' }, { dictionary: 'v2' }, { documentId: 23 }, { original: 'П’ять' }]) {
    await cache.lookup({ ...item, ...change })
  }
  assert.equal(calls, 5)
  const contextual = { ...item, source: 'LanguageTool', suggestions: ['other'] }
  assert.equal(await cache.lookup(contextual), contextual)
  for (let i = 0; i < 70; i++) {
    await cache.lookup({ ...item, original: 'err' + i })
    assert.ok(cache.size <= 64)
  }
  assert.equal(cache.size, 64)
  await cache.lookup(item)
  assert.equal(calls, 76)
  cache.clear()
  assert.equal(cache.size, 0)
})

test('concurrent lookups share work, late errors cannot evict a newer hit, failures retry', async () => {
  const pending = []
  const cache = suggestionCache({ request: () => new Promise(resolve => pending.push(resolve)) })
  const item = (await findings('speling'))[0]
  const first = cache.lookup(item)
  const second = cache.lookup(item)
  assert.equal(pending.length, 1)
  cache.clear()
  const latest = cache.lookup(item)
  pending[1]({ suggestions: [] })
  assert.equal((await latest).suggestionState, 'empty')
  pending[0]({ error: 'worker' })
  assert.equal((await first).suggestionState, 'error')
  assert.equal((await second).suggestionState, 'error')
  assert.equal((await cache.lookup(item)).suggestionState, 'empty')
  cache.clear()
  const failure = cache.lookup(item)
  pending[2]({ error: 'closed' })
  await failure
  assert.equal(cache.size, 0)
  const retry = cache.lookup(item)
  pending[3]({ suggestions: ['spelling'] })
  assert.equal((await retry).suggestionState, 'ready')
})

test('protected domains, email and dotted code retain the offsets of adjacent words', () => {
  const text = 'speling a.b.c.dev/path user+test@sub.example.org foo.bar.run(x) помилкка'
  const parsed = scan(text)
  assert.deepEqual(parsed.tokens.map(t => t.word), ['speling', 'помилкка'])
  assert.equal(parsed.tokens[1].index, text.indexOf('помилкка'))
})
