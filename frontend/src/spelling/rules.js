import { finding } from './findings.js'
import { wordKey } from './language.js'

const rules = {
  EXTRA_SPACE: ['Пунктуація', 'Між словами достатньо одного пробілу.'],
  BEFORE_SIGN: ['Пунктуація', 'Приберіть пробіл перед розділовим знаком.'],
  AFTER_SIGN: ['Пунктуація', 'Після знака потрібен пробіл.'],
  DOUBLE_SIGN: ['Пунктуація', 'Перевірте повтор розділового знака.'],
  REPEAT: ['Повтори слів', 'Можливий випадковий повтор слова.'],
  DASH: ['Стилістика', 'Між частинами речення доречне тире.'],
}

export function formalChecks(document, scan) {
  const { plain, tokens, text } = scan
  const results = []
  function report(ruleId, index, end, suggestion, language = 'und') {
    const [category, message] = rules[ruleId]
    results.push(finding(document, scan, index, end, {
      ruleId, category, message, language, source: 'rules',
      severity: ['DASH', 'REPEAT'].includes(ruleId) ? 'advice' : 'error',
      suggestions: [suggestion], suggestionState: 'ready',
    }))
  }

  for (const m of plain.matchAll(/(?<=[\p{L}\p{M}]) {2,}(?=\p{L})/gu)) {
    report('EXTRA_SPACE', m.index, m.index + m[0].length, ' ')
  }
  for (const m of plain.matchAll(/(?<=[\p{L}\p{M}\d»)]) +([,.;:!?])/gu)) {
    report('BEFORE_SIGN', m.index, m.index + m[0].length, m[1])
  }
  const abbreviations = new Set(tokens.filter(t => t.abbreviation).map(t => t.end))
  for (const m of plain.matchAll(/(?<=[\p{L}\p{M}\d»)])[,.;:!?](?=\p{L})/gu)) {
    if (m[0] === '.' && (abbreviations.has(m.index) || /\d/u.test(plain[m.index - 1]))) continue
    report('AFTER_SIGN', m.index, m.index + 1, m[0] + ' ')
  }
  for (const m of plain.matchAll(/([,;])\1+/gu)) {
    report('DOUBLE_SIGN', m.index, m.index + m[0].length, m[1])
  }
  for (const m of plain.matchAll(/(?<=\p{L}) - (?=\p{L})/gu)) {
    report('DASH', m.index, m.index + 3, ' — ')
  }
  for (let i = 1; i < tokens.length; i++) {
    const a = tokens[i - 1]
    const b = tokens[i]
    const key = wordKey(a.word)
    if (a.language === 'und' || key !== wordKey(b.word) ||
        ['that', 'had', 'так', 'дуже', 'ледве', 'тихо', 'very'].includes(key) ||
        !/^ +$/.test(plain.slice(a.end, b.index))) continue
    report('REPEAT', a.index, b.end, text.slice(a.index, a.end), a.language)
  }
  return results
}
