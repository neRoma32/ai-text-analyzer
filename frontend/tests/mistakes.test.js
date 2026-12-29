import test from 'node:test'
import assert from 'node:assert/strict'
import { editorMistakes, moveIgnored } from '../src/services/mistakes.js'

const match = (offset, length, message = 'Перевірте слово') => ({ offset, length, message })
const pair = [match(0, 3), match(4, 3)]
const text = 'bad bad'

test('API code points become UTF-16 boundaries once, including emoji in the match', () => {
  const source = '🙂🙂a\u0301\tA🙂B\u00a0'
  const [range] = editorMistakes(source, [match(5, 3)], [])
  assert.deepEqual([range.start, range.end, range.word], [7, 11, 'A🙂B'])
  assert.equal(source.slice(0, range.start) + 'OK' + source.slice(range.end), '🙂🙂a\u0301\tOK\u00a0')
})

test('invalid, duplicate, nested and intersecting ranges leave adjacent words intact', () => {
  const ranges = [match(4, 3), match(0, 2), match(0, 3), match(1, 1), match(0, 3),
    match(2, 3), match(-1, 2), match(0, 0), match(3, -1), match(3.5, 1), match(6, 2)]
  assert.deepEqual(editorMistakes(text, ranges, []).map(m => m.word), ['bad', 'bad'])
  assert.deepEqual(editorMistakes('abcd', [match(0, 2), match(2, 2)], []).map(m => m.word), ['ab', 'cd'])
})

test('ignoring one occurrence survives an edit before it and a new check', () => {
  const [, ignored] = editorMistakes(text, pair, [])
  const moved = moveIgnored([ignored], text, '🙂 ' + text, 3)
  assert.deepEqual(editorMistakes('🙂 ' + text, [match(2, 3), match(6, 3)], moved).map(m => m.start), [3])
  assert.deepEqual(moveIgnored(moved, '🙂 ' + text, text, 0), [ignored])
  assert.deepEqual(moveIgnored([ignored], text, 'bad bed', 6), [])
})

test('deleting either of two identical words preserves only the surviving occurrence', () => {
  const items = editorMistakes(text, pair, [])
  assert.equal(moveIgnored([items[0]], text, 'bad', 0).length, 0)
  assert.equal(moveIgnored([items[1]], text, 'bad', 0)[0].start, 0)
  assert.equal(moveIgnored([items[0]], text, 'bad', 3)[0].start, 0)
  assert.equal(moveIgnored([items[1]], text, 'bad', 3).length, 0)
})

test('ignore all is case and message sensitive and resets on clear', () => {
  const [first] = editorMistakes(text, pair, [])
  const ignored = [{ ...first, all: true }]
  assert.deepEqual(editorMistakes(text, pair, ignored), [])
  assert.equal(editorMistakes('Bad bad', pair, ignored)[0].word, 'Bad')
  assert.equal(editorMistakes(text, [match(0, 3, 'Other')], ignored).length, 1)
  assert.deepEqual(moveIgnored(ignored, text, ''), [])
})
