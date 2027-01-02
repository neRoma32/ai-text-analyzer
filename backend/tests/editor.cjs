const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

const dir = process.env.P11_SCREENSHOT_DIR
const emoji = '🙂 Це помилкка після емодзі.'
const multi = 'Помилкка на початку.\nДругий рядок із помилккою.\n\nЩе одна помилкка після порожнього рядка.'
const typo = 'помилкка'

async function shot(page, name) {
  if (!dir) return
  await page.mouse.move(0, 0)
  await wait(420)
  await page.screenshot({ path: path.join(dir, name + '.png'), animations: 'disabled', caret: 'hide' })
}

async function selectionRows(page) {
  const png = await page.screenshot({ caret: 'hide' })
  return page.evaluate(async data => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]))
    const { width, height } = image
    const ctx = new OffscreenCanvas(width, height).getContext('2d')
    ctx.drawImage(image, 0, 0)
    const pixels = ctx.getImageData(0, 0, width, height).data
    const result = []
    for (let y = 0; y < height; y++) {
      let left = width, right = 0
      for (let x = 0; x < width; x++) {
        const i = 4 * (y * width + x)
        if (pixels[i] > 235 && pixels[i+1] < 20 && pixels[i+2] > 235) {
          left = Math.min(left, x)
          right = x + 1
        }
      }
      if (left < right) result.push([left * innerWidth / width, right * innerWidth / width, y * innerHeight / height])
    }
    return result
  }, png.toString('base64'))
}

// Еталон — пікселі нативного виділення textarea. Вимірюємо їх незалежно від шару React.
async function geometry(page, name, word, last = false) {
  const editor = page.locator('textarea.editor-sync-text')
  const style = await page.addStyleTag({ content:
    'textarea.editor-sync-text::selection { background: #ff00ff !important; color: #ff00ff !important }' })
  await page.mouse.move(0, 0)
  const info = await editor.evaluate((field, { word, last }) => {
    const start = last ? field.value.lastIndexOf(word) : field.value.indexOf(word)
    field.scrollIntoView({ block: 'center' })
    field.focus({ preventScroll: true })
    field.setSelectionRange(start, start + word.length)
    const layer = field.nextElementSibling
    const marks = layer.querySelectorAll('mark')
    const target = last ? marks[marks.length - 1] : marks[0]
    const rects = [...target.getClientRects()].map(r => [r.left, r.right, r.top, r.bottom])
    const range = document.createRange()
    let line = 0
    rects[0].push(start)
    for (let i = 0; i < word.length && line + 1 < rects.length; i++) {
      range.setStart(target.firstChild, i)
      range.setEnd(target.firstChild, i + 1)
      if (range.getBoundingClientRect().top >= rects[line + 1][2]) {
        rects[line++].push(start + i)
        rects[line].push(start + i)
      }
    }
    rects[line].push(start + word.length)
    const metrics = el => {
      const css = getComputedStyle(el)
      return [el.clientWidth, el.scrollWidth, el.scrollTop, el.scrollHeight, css.font,
        css.padding, css.boxSizing, css.wordBreak, css.overflowWrap, css.whiteSpace, css.borderWidth]
    }
    return { start, actual: target.textContent, rects, field: metrics(field), layer: metrics(layer) }
  }, { word, last })
  await wait(100)
  const rows = []
  const edges = []
  for (const [x, right, y, bottom, from, to] of info.rects) {
    // Chrome домальовує відступ після виділеного перенесення. Виділяємо один рядок за раз.
    await editor.evaluate((field, [a, b]) => field.setSelectionRange(a, b), [from, to])
    const pixels = await selectionRows(page)
    assert.ok(pixels.length, name + ': selection outside viewport')
    const row = pixels.find(r => Math.abs(r[2] - (y + bottom) / 2) < 1)
    assert.ok(row, name + ': unexpected line')
    assert.ok(pixels.at(-1)[2] - pixels[0][2] < 30, name + ': selection wraps differently')
    rows.push(...pixels)
    edges.push([x - row[0], right - row[1]])
  }
  await style.evaluate(el => el.remove())
  await editor.evaluate(field => field.setSelectionRange(field.selectionStart, field.selectionStart))
  assert.equal(info.actual, word, name)
  assert.deepEqual(info.field, info.layer, name)
  assert.equal(info.field[0], info.field[1], name + ': horizontal overflow')
  assert.ok(edges.every(edge => edge && edge.every(x => Math.abs(x) < 1.5)), name + JSON.stringify(edges))
  console.log(name, 'lines', edges.length, 'max error', Math.max(...edges.flat().map(Math.abs)).toFixed(2))
  return { name, ...info, edges, nativeTop: rows[0], nativeBottom: rows.at(-1) }
}

module.exports = async ({ page, post, sample, stable }) => {
  const editor = page.locator('textarea.editor-sync-text')
  const layer = page.locator('div.editor-sync-text')
  const marks = layer.locator('mark')
  const dialog = page.getByRole('dialog', { name: 'Виправлення' })
  const results = []
  const fast = 'check/fast'

  async function measure(name, word = typo, last = false) {
    results.push(await geometry(page, name, word, last))
    if (dir) writeFileSync(path.join(dir, 'measurements.json'), JSON.stringify(results, null, 2))
  }
  async function check(text) {
    const data = await post(page, fast, () => editor.fill(text))
    assert.equal(data.components.spellcheck.source, 'local')
    await page.locator('mark').first().waitFor()
    await wait(180)
    assert.equal(await layer.textContent(), await editor.inputValue())
    return data
  }
  const template = await check(sample)
  assert.deepEqual(await marks.allTextContents(), [typo, 'текссті', 'україньську'])
  await measure('start')
  const markBox = await marks.first().boundingBox()
  const mid = markBox.y + markBox.height / 2
  await page.mouse.move(markBox.x + 1, mid)
  await page.mouse.down()
  await page.mouse.move(markBox.x + markBox.width - 1, mid, { steps: 6 })
  await page.mouse.up()
  assert.equal(await editor.evaluate(f => f.value.slice(f.selectionStart, f.selectionEnd)), typo)
  await editor.press('ArrowRight')
  await shot(page, '01-short')
  await check(emoji)
  await measure('emoji')
  await shot(page, '02-emoji')
  await post(page, fast, async () => {
    await editor.press('Control+Home')
    await page.keyboard.insertText('Тест ')
  })
  assert.equal(await editor.inputValue(), 'Тест ' + emoji)
  await measure('insert')
  await post(page, fast, async () => {
    await editor.evaluate(field => field.setSelectionRange(0, 5))
    await editor.press('Backspace')
  })
  assert.equal(await editor.inputValue(), emoji)
  await measure('delete')
  // Буфер лише в цьому профілі. Системний буфер не читаємо й не змінюємо.
  await page.evaluate(value => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: async () => value, writeText: async text => { window.copied = text } },
    })
  }, multi.replaceAll('\n', '\r\n'))
  await page.getByRole('button', { name: 'Копіювати', exact: true }).first().click()
  assert.equal(await page.evaluate(() => window.copied), emoji)
  await editor.fill('')
  await post(page, fast, () => page.getByRole('button', { name: 'Вставити', exact: true }).click())
  await page.evaluate(() => { delete navigator.clipboard })
  assert.equal(await editor.inputValue(), multi)
  await marks.last().waitFor()
  await measure('paragraphs', typo, true)
  await shot(page, '03-lines')
  await page.setViewportSize({ width: 390, height: 844 })
  await wait(450)
  await measure('resize', typo, true)
  await shot(page, '04-mobile')
  await check('Я люблю українську мову. Це помилкка.')
  await hover(0, typo)
  if (dir) await page.screenshot({ path: path.join(dir, '07-mobile-popover.png'), caret: 'hide' })
  await page.mouse.move(0, 0)
  await dialog.waitFor({state:'hidden'})
  const long = ('Я люблю українську мову. Це чудова мова. '.repeat(4) + '\n').repeat(18) + 'Це помилкка.'
  await check(long)
  await editor.evaluate(field => { field.scrollTop = field.scrollHeight })
  await wait(200)
  await measure('scroll', typo, true)
  await shot(page, '05-scroll')
  await page.setViewportSize({ width: 1366, height: 768 })
  await wait(500)
  await editor.evaluate(field => { field.scrollTop = field.scrollHeight })
  await wait(200)
  await measure('rewrap', typo, true)
  await shot(page, '06-wide')
  await stable('edits and resize', ...Array(7).fill(fast))
  const settings = await page.context().newPage()
  const session = await page.context().newCDPSession(page)
  await settings.goto('chrome://settings/appearance', { waitUntil: 'domcontentloaded' })
  await page.bringToFront()
  try {
    for (const factor of [0.8, 1, 1.25, 1.5]) {
      await settings.evaluate(f => chrome.settingsPrivate.setDefaultZoom(f), factor)
      await wait(500)
      const { cssVisualViewport } = await session.send('Page.getLayoutMetrics')
      assert.ok(Math.abs(cssVisualViewport.zoom - factor) < 0.001)
      assert.equal(cssVisualViewport.scale, 1)
      await editor.evaluate(field => { field.scrollTop = field.scrollHeight })
      await wait(150)
      await measure('zoom-' + factor, typo, true)
    }
  } finally {
    await settings.evaluate(() => chrome.settingsPrivate.setDefaultZoom(1))
    await settings.close()
    await wait(500)
  }
  await stable('zoom')
  await page.setViewportSize({ width: 1600, height: 1000 })
  await wait(500)
  await check(emoji)
  async function hover(index, word) {
    const mark = page.locator('mark').nth(index)
    await mark.waitFor()
    const box = await mark.boundingBox()
    await page.mouse.move(0, 0)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await dialog.locator('strong', { hasText: word }).waitFor()
    assert.equal(await dialog.locator('strong').textContent(), word)
    assert.ok(await dialog.evaluate(el => {
      const rect = el.getBoundingClientRect()
      return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight
    }))
  }
  await hover(0, typo)
  if (dir) await page.screenshot({ path: path.join(dir,'popover.png'), caret: 'hide' })
  await post(page, 'check/fast', () => dialog.getByRole('button', {name:'помилка', exact:true}).click())
  assert.equal(await editor.inputValue(), emoji.replace(typo, 'помилка'))
  await shot(page, 'applied')
  const button = name => page.getByRole('button', { name, exact: true })
  await post(page, fast, () => button('Скасувати').click())
  assert.equal(await editor.inputValue(), emoji)
  await measure('undo')
  await editor.evaluate(field => field.setSelectionRange(6, 6))
  await editor.press('Alt+ArrowDown')
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await editor.evaluate(field => document.activeElement === field))
  await editor.press('Shift+End')
  assert.equal(await editor.evaluate(f => f.value.slice(f.selectionStart, f.selectionEnd)), emoji.slice(6))
  await button('Асистент: ВИМК').click()
  await wait(400)
  await measure('assistant')
  await button('Панель інструментів та історія').click()
  await page.getByTitle('Змінити тему').click()
  await wait(500)
  await measure('sidebar')
  await shot(page, '08-dark')
  await page.getByTitle('Змінити тему').click()
  await button('Панель інструментів та історія').click()
  await wait(400)
  await button('Асистент: УВІМК').click()
  await stable('correction, undo and panels', fast, fast, fast)

  // Перевірка одного входження, сусіднього слова і повторного запиту.
  const repeated = 'Це помилкка. Ще одна помилкка.'
  await check(repeated)
  assert.deepEqual(await marks.allTextContents(), [typo, typo])
  await hover(1, typo)
  await button('Ігнорувати один раз').click()
  assert.equal(await marks.count(), 1)
  await measure('ignore-once')
  await post(page, fast, async () => {
    await editor.press('Control+Home')
    await page.keyboard.insertText('🙂 ')
  })
  await measure('ignore-shift')
  assert.equal(await marks.count(), 1)
  await post(page, 'check', () => button('Перевірити текст').click())
  await wait(400)
  assert.equal(await marks.count(), 1)
  await hover(0, typo)
  await button('Ігнорувати всі входження').click()
  await marks.first().waitFor({state:'hidden'})
  await post(page, fast, () => editor.fill(repeated + ' Це помилкка.'))
  assert.equal(await marks.count(), 0)
  await post(page, fast, () => page.getByTitle('🙂 ' + repeated, { exact: true }).click())
  await marks.nth(1).waitFor()
  await measure('history', typo, true)
  await hover(0, typo)
  await button('Ігнорувати всі входження').click()
  await marks.first().waitFor({state:'hidden'})
  const upload = file => post(page, 'analyze/file', () => page.locator('#hidden-file-input').setInputFiles(file))
  const txt = text => ({ name: 'Тест.txt', mimeType: 'text/plain', buffer: Buffer.from(text) })
  for (const file of [txt('🙂 Це помилкка.'), 'editor.docx', 'editor.pdf']) {
    const data = await upload(file)
    if (typeof file === 'string') await button('Текст').click()
    await marks.first().waitFor()
    assert.equal(await editor.inputValue(), data.original_text)
    await measure(typeof file === 'string' ? file : 'TXT', typo, true)
  }
  await stable('ignore, history and imports', fast, fast, 'check', fast, fast,
    'analyze/file', 'analyze/file', 'analyze/file')

  for (const text of ['ї'.repeat(4999), 'ї'.repeat(4999) + '🙂', 'ї'.repeat(4999) + '🙂🙂', '🙂'.repeat(5002)]) {
    const count = Array.from(text).length
    const data = await upload(txt(text))
    assert.equal(data.total_chars, count)
    assert.equal(data.omitted_chars, Math.max(0, count - 5000))
    assert.equal(await editor.inputValue(), Array.from(text).slice(0, 5000).join(''))
    const warning = page.getByText('Документ оброблено частково')
    await warning.waitFor({ state: count > 5000 ? 'visible' : 'hidden' })
    if (count > 5000) assert.ok((await warning.locator('..').innerText()).includes('залишилося ' + (count - 5000) + '.'))
    assert.ok(await button('Перевірити текст').isEnabled())
  }
  await button('Очистити').first().click()
  assert.equal(await editor.inputValue(), '')
  assert.equal(await marks.count(), 0)
  await stable('unicode limits', ...Array(4).fill('analyze/file'))

  // Керовані відповіді для правил, які не гарантує uk-UA.
  const issue = (offset, length, suggestion = 'OK') =>
    ({ offset, length, suggestions: [suggestion], category: 'Тест', message: 'Перевірте слово' })
  let next = []
  await page.route('**/check/fast', async route => {
    const json = { ...template, mistakes: next, corrected_text: route.request().postDataJSON().text }
    await route.fulfill({ json })
  })
  const overlap = [issue(0, 3), issue(0, 3), issue(1, 1), issue(2, 3), issue(4, 3, 'better'),
    issue(-2, 2), issue(1, 0), issue(1, -1), issue(0.5, 1), issue(80, 2), issue(5, 30)]
  next = overlap
  await check('bad bad')
  assert.deepEqual(await marks.allTextContents(), ['bad', 'bad'])
  await hover(1, 'bad')
  next = [issue(0, 3)]
  await post(page, fast, () => button('better').click())
  assert.equal(await editor.inputValue(), 'bad better')
  assert.deepEqual(await marks.allTextContents(), ['bad'])
  await hover(0, 'bad')
  next = []
  await post(page, fast, () => button('OK').click())
  assert.equal(await editor.inputValue(), 'OK better')
  assert.equal(await marks.count(), 0)

  next = [issue(0, 3), issue(3, 4, 'good')]
  await check('badword')
  await hover(0, 'bad')
  await hover(1, 'word')
  next = [issue(0, 3)]
  await post(page, fast, () => button('good').click())
  assert.equal(await editor.inputValue(), 'badgood')
  await hover(0, 'bad')
  const late = post(page, fast, () => editor.fill('bad old'))
  await dialog.waitFor({ state: 'hidden' })
  await late
  await stable('overlap and neighbours', ...Array(6).fill(fast))

  await page.setViewportSize({ width: 390, height: 844 })
  await wait(500)
  const url = 'https://example.invalid/' + 'abcdefghij'.repeat(16)
  for (const word of ['Longword'.repeat(20), url]) {
    next = [issue(5, word.length)]
    await check('Text ' + word + ' end.')
    await measure(word === url ? 'url' : 'long word', word)
    assert.ok(results.at(-1).rects.length > 1)
    const [left, right, top, bottom] = results.at(-1).rects[1]
    await page.mouse.move((left + right) / 2, (top + bottom) / 2)
    await dialog.locator('strong').waitFor()
    assert.equal(await dialog.locator('strong').textContent(), word)
    await page.mouse.move(0, 0)
    await dialog.waitFor({state:'hidden'})
  }
  const prefix = "🙂🙂\tCafe\u0301\u00a0об’єкт, п'ять\n\n"
  next = [issue(Array.from(prefix).length, 3)]
  await check(prefix + 'bad🙂')
  await measure('combined', 'bad')
  await stable('wrap and unicode', fast, fast, fast)

  // Попередня відповідь приходить після кількох змін і новішої відповіді.
  await page.unroute('**/check/fast')
  let release
  const pending = new Promise(resolve => { release = resolve })
  await page.route('**/check/fast', async route => {
    const response = await route.fetch()
    await pending
    await route.fulfill({ response })
  }, { times: 1 })
  const old = page.waitForRequest(request => request.url().endsWith('/check/fast') && request.method() === 'POST')
  await editor.fill(sample)
  const request = await old
  await post(page, fast, async () => {
    await editor.fill('Це')
    await editor.fill('Це нове')
    await editor.fill(emoji)
  })
  release()
  await request.response()
  await stable('late response', fast, fast)
  assert.equal(await editor.inputValue(), emoji)
  assert.deepEqual(await marks.allTextContents(), [typo])
  await measure('late response')
  await hover(0, typo)
  await post(page, fast, () => button('помилка').click())
  assert.equal(await editor.inputValue(), emoji.replace(typo, 'помилка'))
  await stable('final correction', fast)
}

module.exports.geometry = geometry
