import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { editorMistakes } from '../src/services/mistakes.js'
import { dictionaries, scan, personalWord } from '../src/spelling/language.js'
import { formalChecks } from '../src/spelling/rules.js'
import { fromLanguageTool, mergeFindings } from '../src/spelling/findings.js'
import { checkBrowser, suggest } from '../src/spelling/check.js'
import { readPersonal, editPersonal, personalKeys } from '../src/spelling/personal.js'
import { createClient } from '../src/spelling/client.js'

const document = { id: 'one', revision: 15 }
const rules = text => formalChecks(document, scan(text))
for (const [rule, input, good] of [
  ['EXTRA_SPACE', 'Це  текст', 'Це текст'],
  ['BEFORE_SIGN', 'Дякую , друже!', 'Дякую, друже!'],
  ['AFTER_SIGN', 'Текст,в якому', 'Текст, в якому'],
  ['DOUBLE_SIGN', 'Please,, wait', 'Please, wait'],
  ['DASH', 'Київ - столиця', 'Київ — столиця'],
  ['REPEAT', 'Ми ми працюємо.', 'Ми працюємо.'],
]) {
  test(rule + ' has an exact replacement and a negative example', () => {
    const [m] = editorMistakes(input, rules(input), [])
    assert.equal(m.ruleId, rule)
    assert.equal(input.slice(0, m.start) + m.suggestions[0] + input.slice(m.end), good)
    assert.deepEqual(rules(good), [])
  })
}

test('technical notation, dates, initials, intentional repeats and lists', () => {
  const text = '1. Ціна 12,50 грн 01.01.2027, 12:30.\n- Київ\nІ.П. Коваль. U.S. e.g. 12.5 km\n' +
    'a.b+file@test.org https://test.ua/a,b!x Тихо-тихо. She had had enough. I know that that works.\n' +
    'const v = f(a,b);\nfoo(x,y) \x60a,b\x60'
  assert.deepEqual(rules(text), [])
  assert.deepEqual(scan('API І. П. FastAPI ґанок пʼять Їжа X10 a@b.io Привітt ы ё α 🙂').tokens
    .filter(t => !t.skip).map(t => t.word), ['ґанок', "п'ять", 'Їжа'])
})

test('two pinned dictionaries match release checksums', () => {
  for (const d of Object.values(dictionaries)) {
    for (const ext of ['aff', 'dic']) {
      const data = readFileSync(new URL('../public/spell/' + d.name + '.' + ext, import.meta.url))
      assert.equal(createHash('sha256').update(data).digest('hex'), d[ext])
    }
  }
})

test('personal words are explicit, partitioned, validated and optional', () => {
  const storage = new Map()
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key), setItem: (k, v) => storage.set(k, v),
  } })
  try {
    const state = editPersonal(readPersonal('a', false), 'uk', ' Пʼять ')
    assert.ok(editPersonal(state, 'uk', 'п’ять').error)
    assert.equal(personalWord('і\u0308жа', 'uk'), 'їжа')
    for (const raw of ['abc', ' ', 'x y', '12', 'а'.repeat(81), null]) assert.equal(personalWord(raw, 'uk'), null)
    assert.deepEqual(readPersonal('a', false).words.uk, ["П'ять"])
    assert.deepEqual(readPersonal('b', false).words.uk, [])
    for (const guest of [readPersonal(null, false), readPersonal('a', true)]) {
      assert.ok(editPersonal(guest, 'en', 'Name').temporary)
    }
    assert.deepEqual(readPersonal('a', false).words.en, [])
    assert.deepEqual(editPersonal(state, 'uk', 'пʼять', true).words.uk, [])
    Object.defineProperty(globalThis, 'localStorage', { get() { throw new Error() } })
    assert.ok(editPersonal(readPersonal('a', false), 'uk', 'Тест').temporary)
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
  }
})

test('language selection and personal dictionary never suppress formal issues', async () => {
  const client = { request: ({ groups }) => ({ unknown: groups }) }
  const keys = personalKeys(editPersonal(readPersonal(null, false), 'uk', 'Словоо'))
  const check = async (text, lang) => (await checkBrowser(client, document, text, lang, keys)).mistakes
  const text = '🙂\nСловоо словоо , спелл Speling'
  const items = await check(text, 'auto')
  assert.deepEqual(items.map(m => m.ruleId), ['REPEAT', 'BEFORE_SIGN', 'UNKNOWN_WORD', 'UNKNOWN_WORD'])
  assert.equal(items.at(-1).suggestionState, 'deferred')
  for (const [reply, state] of [[{ suggestions: ['Spelling'] }, 'ready'], [{ suggestions: [] }, 'empty'], [{ error: 'wasm' }, 'error']]) {
    const resolved = await suggest({ request: () => reply }, items.at(-1))
    assert.equal(resolved.suggestionState, state)
    assert.equal(resolved.dictionary, 'en_US 2026.02.25')
    assert.equal(resolved.original, 'Speling')
  }
  assert.equal((await check(text, 'uk')).at(-1).original, 'спелл')
  assert.equal((await check(text, 'en')).at(-1).original, 'Speling')
  assert.deepEqual(await check('', 'auto'), [])
  assert.equal((await check('🙂'.repeat(4996) + 'oops', 'auto'))[0].offset, 4996)
  assert.equal((await check('bad '.repeat(1250), 'auto')).filter(m => m.source === 'Hunspell').length, 1250)
})

test('wire contract, conflicting suggestions, nested and partial ranges', () => {
  const text = '🙂\nМи ми тут.'
  const [m] = rules(text)
  const lt = fromLanguageTool(document, text, [{ ...m, suggestions: ['Ми', 'ми'] }])[0]
  const [api] = fromLanguageTool(document, text, [{ rule_id: 'TEST_RULE', offset: 2, length: 2 }])
  assert.equal(api.ruleId, 'TEST_RULE')
  assert.equal(api.original, 'Ми')
  const items = mergeFindings([m, lt, { ...m, offset: 2, length: 2, message: 'nested' },
    { ...m, offset: 5, length: 5, message: 'overlap' }])
  assert.deepEqual(JSON.parse(JSON.stringify(items)), items)
  assert.equal(items.length, 3)
  assert.deepEqual(items[0].suggestions, ['Ми', 'ми'])
  assert.deepEqual(items[0].sources, ['rules', 'LanguageTool'])
  assert.equal(items[0].revision, 15)
  assert.equal(items[0].offset, 2)
  const [mark] = editorMistakes(text, items, [])
  assert.equal(mark.word, 'Ми ми')
  assert.equal(mark.start, 3)
  assert.equal(mark.related.length, 2)
})

test('one worker, reversed replies, crash, no retry until reset, cleanup', async () => {
  let count = 0
  let closed = 0
  const worker = { terminate() { closed++ }, postMessage() {} }
  const client = createClient(() => { count++; return worker })
  const one = client.request({})
  const two = client.request({})
  worker.onmessage({ data: { id: 2 } })
  worker.onmessage({ data: { id: 1 } })
  assert.deepEqual(await Promise.all([one, two]), [{ id: 1 }, { id: 2 }])
  const three = client.request({})
  worker.onerror()
  assert.equal((await three).error, 'worker')
  assert.equal((await client.request({})).error, 'worker')
  assert.equal(count, 1)
  client.stop()
  const next = client.request({})
  client.stop()
  assert.equal((await next).error, 'closed')
  assert.equal(closed, 2)
})
