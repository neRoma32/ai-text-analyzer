// Run through python -m tests.browser with P21_FRAMES=after.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { writeFileSync, mkdirSync } = require('node:fs')
const { setTimeout: wait } = require('node:timers/promises')
const { chromium } = require('playwright-core')

const offline = process.argv.includes('--offline')
const ui = 'http://127.0.0.1:' + (process.env.P21_PORT || '5173')
const api = 'http://127.0.0.1:8000'
const baseline = process.env.P21_FRAMES === 'before'
const out = process.env.P21_DIR || join(__dirname, '../../.local-artifacts/p21/manual')
mkdirSync(out, { recursive: true })
const sample = 'Я люблю україньську мову, програмуваня та матиматику.'
const targets = ['програмуваня', 'матиматику']

// Independent plain-text mirror. Compare the actual rendered underline with the
// range for each tracked occurrence, including while a response is in flight.
function begin(field, { words, name }) {
  const layer = field.nextElementSibling
  const mirror = layer.cloneNode(false)
  mirror.style.visibility = 'hidden'
  layer.after(mirror)
  const row = { name, frames: 0, changed: 0, missing: 0, wrong: 0, invisible: 0,
    geometry: 0, focus: 0, scroll: 0, selection: 0, height: 0, maxDelta: 0 }
  const initial = field.value
  const height = field.clientHeight
  const position = () => [field.selectionStart, field.selectionEnd, field.selectionDirection]
  let previous
  let locked
  let raf
  function sampleFrame() {
    const value = field.value
    if (previous !== value) {
      mirror.textContent = value
      previous = value
    }
    mirror.scrollTop = field.scrollTop
    row.frames++
    if (value !== initial) row.changed++
    if (document.activeElement !== field && (value !== initial || locked)) row.focus++
    if (locked) {
      if (locked.scroll !== field.scrollTop) row.scroll++
      if (String(locked.selection) !== String(position())) row.selection++
    }
    if (field.clientHeight !== height) row.height++
    const viewport = field.getBoundingClientRect()
    const byStart = new Map()
    let index = 0
    for (const child of layer.childNodes) {
      if (child.nodeName === 'MARK') byStart.set(index, child)
      index += child.textContent.length
    }
    const flags = new Set()
    if (layer.textContent !== value || field.scrollTop !== layer.scrollTop || !field.isConnected) flags.add('wrong')
    for (const word of words) {
      const start = value.indexOf(word)
      if (start === -1 || start !== value.lastIndexOf(word)) throw new Error('Ambiguous frame fixture')
      const mark = byStart.get(start)
      if (!mark) {
        flags.add('missing')
        if ([...byStart.values()].some(el => el.textContent === word)) flags.add('wrong')
        continue
      }
      if (mark.textContent !== word) flags.add('wrong')
      const style = getComputedStyle(mark)
      const rect = mark.getBoundingClientRect()
      if (!mark.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
          !style.textDecorationLine.includes('underline') || style.textDecorationColor === 'rgba(0, 0, 0, 0)' ||
          rect.width <= 0 || rect.height <= 0 || rect.top < viewport.top || rect.bottom > viewport.bottom ||
          rect.left < viewport.left || rect.right > viewport.right ||
          rect.top < 0 || rect.bottom > innerHeight) flags.add('invisible')
      const range = document.createRange()
      range.setStart(mirror.firstChild, start)
      range.setEnd(mirror.firstChild, start + word.length)
      const expected = range.getBoundingClientRect()
      const delta = Math.max(...['top', 'left', 'bottom', 'right'].map(k => Math.abs(expected[k] - rect[k])))
      row.maxDelta = Math.max(row.maxDelta, delta)
      if (delta >= 1.5) {
        flags.add('geometry')
        row.outlier ??= { word, mark: rect.toJSON(), mirror: expected.toJSON() }
      }
    }
    for (const flag of flags) row[flag]++
    raf = requestAnimationFrame(sampleFrame)
  }
  window.lockPosition = () => {
    locked = { selection: position(), scroll: field.scrollTop }
    row.lockedAt = row.frames
  }
  window.finishFrames = () => {
    cancelAnimationFrame(raf)
    mirror.remove()
    return row
  }
  raf = requestAnimationFrame(sampleFrame)
}

async function run(browser, engine) {
  const page = await browser.newPage({ viewport: { width: 1480, height: 1000 } })
  page.setDefaultTimeout(18000)
  const errors = []
  const posts = []
  const rows = []
  const serverReplies = []
  const report = { engine, baseline, chrome: browser.version(), rows, posts, serverReplies, errors }
  const save = () => writeFileSync(join(out, engine + '.json'), JSON.stringify(report, null, 2))
  const shot = name => page.screenshot({ path: join(out, engine + '-' + name + '.png'), caret: 'hide' })
  page.on('pageerror', error => errors.push(error.message))
  const restored = sample + ' З історії.'
  await page.addInitScript(inputText => {
    localStorage.setItem('textAnalyzerHistory_analyze_p21', JSON.stringify([
      { id: 'fixture', inputText, timestamp: '2027-01-02T00:00:00Z', mode: 'analyze' },
    ]))
    localStorage.setItem('textAnalyzer_currentUser', JSON.stringify({ id: 'p21', username: 'Демо' }))
    const stats = window.stats = { workers: 0, checks: [], suggestions: [], replies: [] }
    window.Worker = class extends Worker {
      constructor(...args) { super(...args); stats.workers++ }
      postMessage(message) {
        const list = message.suggestion ? stats.suggestions : stats.checks
        list.push({ id: message.id, start: performance.now() })
        super.postMessage(message)
      }
      set onmessage(callback) {
        super.onmessage = event => {
          const { id, suggestions } = event.data
          const list = suggestions ? stats.suggestions : stats.checks
          const job = list.findLast(x => x.id === id)
          job.ms = performance.now() - job.start
          const delay = window.onceDelay ?? (suggestions ? 0 : 240)
          window.onceDelay = null
          setTimeout(() => {
            stats.replies.push(id)
            callback(event)
          }, delay)
        }
      }
    }
  }, restored)
  let delayServer = 240
  let onHeldResponse
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.method() === 'POST') posts.push(url.pathname)
    if (![ui, api].includes(url.origin) || (engine === 'browser' && req.method() === 'POST')) {
      errors.push('Unexpected network request')
      return route.abort()
    }
    if (offline && url.origin === api) return route.abort()
    // Optionally isolate this test server from other suites on port 8000.
    if (url.origin === api && process.env.P21_API_PORT) url.port = process.env.P21_API_PORT
    if (req.method() === 'POST' && url.pathname === '/api/v1/check/fast') {
      const id = posts.length
      const delay = delayServer
      const response = await route.fetch({ url: url.href })
      onHeldResponse?.({ index: id, request: req })
      onHeldResponse = null
      report.rules ??= (await response.json()).mistakes.map(m => m.rule_id)
      await wait(delay)
      await route.fulfill({ response })
      serverReplies.push(id)
      return
    }
    return route.continue({ url: url.href })
  })
  const field = page.getByPlaceholder('Введіть текст...')
  const marks = page.locator('mark')
  const status = { waitFor: () => page.waitForFunction(browser =>
    (browser ? /Позначок: \d+/ : /Помилок: \d+/).test(document.querySelector('main').textContent), engine === 'browser') }
  const button = name => page.getByRole('button', { name, exact: true })
  const probe = () => page.evaluate(() => window.stats)
  const count = async () => engine === 'browser' ? (await probe()).checks.length : posts.length
  const select = (start, end = start, direction = 'forward') => field.evaluate((el, args) => {
    el.focus({ preventScroll: true })
    el.setSelectionRange(...args)
  }, [start, end, direction])
  const open = async (word, occurrence = 0) => {
    const value = await field.inputValue()
    const index = occurrence ? value.lastIndexOf(word) : value.indexOf(word)
    assert.ok(index >= 0)
    await select(index + 1)
    await page.keyboard.press('Alt+ArrowDown')
    await page.getByRole('dialog', { name: 'Виправлення' }).locator('strong', { hasText: word }).waitFor()
  }
  const setup = async text => {
    await field.fill(text)
    await status.waitFor()
    await field.scrollIntoViewIfNeeded()
  }
  const frames = async (name, action, words = targets, range = false) => {
    const prior = await marks.allTextContents()
    for (const word of words) assert.ok(prior.includes(word), name + ': missing initial ' + word + ' in ' + prior)
    const calls = await count()
    const old = await field.inputValue()
    await field.evaluate(begin, { words, name })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const start = Date.now()
    await action()
    assert.notEqual(await field.inputValue(), old, name)
    if (range) {
      const from = (await field.inputValue()).indexOf(words[0])
      await select(from, from + 4, 'backward')
    }
    await page.evaluate(() => window.lockPosition())
    if (name === 'enter') await shot('during')
    await status.waitFor()
    await wait(80)
    const row = await page.evaluate(() => window.finishFrames())
    row.elapsedMs = Date.now() - start
    row.requests = await count() - calls
    rows.push(row)
    save()
    console.log(row.name, row.frames, row.missing, row.wrong, row.focus, row.scroll, row.geometry, row.invisible)
    assert.ok(row.frames >= 5 && row.changed >= 3 && row.frames - row.lockedAt >= 3, name)
    assert.equal(row.requests, 1, name)
    for (const word of words) assert.ok((await marks.allTextContents()).includes(word), name)
    if (name === 'enter') await shot('settled')
  }
  try {
    await page.goto(ui)
    const engineSelect = page.getByLabel('Рушій правопису')
    await engineSelect.selectOption(engine)
    await setup(sample)
    await shot('initial')
    const caret = sample.indexOf('мову')
    await select(caret)
    await frames('enter', () => field.press('Enter'))
    await frames('backspace', () => field.press('Backspace'))
    await select(sample.indexOf('україньську') + 3)
    await frames('inside', () => page.keyboard.insertText('а'))
    await select(0)
    await frames('multiline', () => page.keyboard.insertText('🙂 Ґанок. Є І Ї.\n\nП’ять, пʼять.\n'), targets, true)
    await setup('Це помилкка. ' + sample)
    await open('помилкка')
    await button('помилка').waitFor()
    await frames('correction', () => button('помилка').click())
    report.caretAfterCorrection = await field.evaluate(el => el.selectionStart)
    if (!baseline) assert.equal(report.caretAfterCorrection, 'Це помилка'.length)
    if (engine === 'browser') {
      const durations = []
      for (let i = 0; i < 2; i++) {
        const start = await page.evaluate(() => performance.now())
        await open('програмуваня')
        await button('програмування').waitFor()
        durations.push(await page.evaluate(() => performance.now()) - start)
        await page.keyboard.press('Escape')
      }
      report.reopen = durations
      if (!baseline) assert.equal((await probe()).suggestions.length, 2)
      report.probe = await probe()
      save()
    }
    if (!baseline) {
      await frames('undo-correction', () => field.press('Control+z'))
      assert.equal(await field.inputValue(), 'Це помилкка. ' + sample)
      await frames('redo-correction', () => field.press('Control+y'))
      assert.equal(await field.inputValue(), 'Це помилка. ' + sample)
      await open(targets[0])
      await frames('next-correction', () => button('програмування').click(), [targets[1]])
      assert.equal(await field.evaluate(el => el.selectionStart),
        (await field.inputValue()).indexOf('програмування') + 'програмування'.length)
      await setup(sample)
      await select(0)
      await frames('first', () => page.keyboard.insertText('🙂 '))
      report.native = await require('./editor.cjs').geometry(page, 'emoji and punctuation', targets[1], true)
      await frames('undo', () => field.press('Control+z'))
      await frames('redo', () => field.press('Control+y'))
      await select(0)
      await frames('delete', () => field.press('Delete'))
      await select(0, 3)
      await frames('delete-selection', () => field.press('Backspace'))
      await select(1, 5, 'backward')
      await frames('replace', () => page.keyboard.insertText('Це текст. '))
      await select(0)
      await frames('blank-lines', async () => {
        for (let i = 0; i < 3; i++) await field.press('Enter')
      })
      await select(0, 3)
      // Keep the host clipboard untouched. Exercise the real keyboard events
      // with a private test buffer and native textarea deletions/insertions.
      await field.evaluate(el => {
        el.addEventListener('cut', event => {
          event.preventDefault()
          window.cutText = el.value.slice(el.selectionStart, el.selectionEnd)
          document.execCommand('delete')
        }, { once: true })
        el.addEventListener('paste', event => {
          event.preventDefault()
          document.execCommand('insertText', false, '🙂\r\nCafe\u0301\nп\'ять ' + window.cutText)
        }, { once: true })
      })
      await frames('cut', () => field.press('Control+x'))
      assert.equal(await page.evaluate(() => window.cutText), '\n\n\n')
      await frames('paste', () => field.press('Control+v'))
      assert.ok((await field.inputValue()).startsWith('🙂\nCafe\u0301'))
      await setup(sample + ' Текст.')
      await select((await field.inputValue()).length - 1)
      await frames('last', () => page.keyboard.insertText('и🙂'))
      await select(0)
      await frames('rapid', () => field.pressSequentially('This is a speling test. ', { delay: 9 }))
      const session = await page.context().newCDPSession(page)
      await frames('composition', async () => {
        await session.send('Input.imeSetComposition', { text: 'Ї', selectionStart: 1, selectionEnd: 1 })
        await wait(900)
        await session.send('Input.insertText', { text: 'Їжак. ' })
      })
      await session.detach()
      const paragraph = 'Ми читаємо книжку.\n'
      const prefix = paragraph.repeat(130)
      await setup(prefix + sample + '\n' + paragraph.repeat(130))
      await select(prefix.length + caret)
      const top = await field.evaluate(el => {
        el.scrollTop = (el.scrollHeight - el.clientHeight) / 2
        return el.scrollTop
      })
      assert.ok(top > 0)
      await wait(120)
      await frames('long', () => field.press('Enter'), targets, true)
      report.longLength = Array.from(await field.inputValue()).length
      assert.ok(report.longLength >= 4900 && report.longLength <= 5000)
      await shot('long')
      assert.equal(await field.evaluate(el => el.scrollTop), top)
      await open(targets[0])
      await frames('long-correction', () => button('програмування').click(), [targets[1]])
      assert.equal(await field.evaluate(el => el.scrollTop), top)
      await setup(sample)
      await select(caret)
      await frames('merge', () => field.press('Backspace'))
      await frames('split', () => field.press('Space'))
      await select(0)
      await frames('mixed', () => page.keyboard.insertText('This is a speling test. https://example.com/a\n'))
      assert.equal(await field.inputValue(), 'This is a speling test. https://example.com/a\n' + sample)
      report.frameRequests = rows.reduce((sum, row) => sum + row.requests, 0)
      assert.equal((await probe()).workers, engine === 'browser' ? 1 : 0)
      await button('Очистити').first().click()
      const typo = 'помилкка'
      const correction = button('помилка')
      const dialog = page.getByRole('dialog', { name: 'Виправлення' })
      await setup('Це помилкка. Ще одна помилкка.')
      await open(typo)
      await button('Ігнорувати один раз').click()
      assert.deepEqual(await marks.allTextContents(), [typo])
      await select(0, 'Це помилкка. '.length)
      await field.press('Backspace')
      assert.deepEqual(await marks.allTextContents(), [typo])
      await status.waitFor()
      await open(typo)
      await button('Ігнорувати всі входження').click()
      await setup('Це помилкка. Ще одна помилкка.')
      assert.equal(await marks.count(), 0)
      await button('Очистити').first().click()
      await setup('Це помилкка. ' + sample)
      await open(typo)
      await correction.evaluate(el => { window.oldButton = el })
      await field.fill('Це текст. Ще одна помилкка.')
      await page.evaluate(() => window.oldButton.click())
      await status.waitFor()
      assert.equal(await field.inputValue(), 'Це текст. Ще одна помилкка.')
      assert.equal(await dialog.count(), 0)
      await button('Очистити').first().click()
      if (engine === 'browser') {
        const language = page.getByLabel('Мова перевірки')
        const delayNext = () => page.evaluate(() => { window.onceDelay = 1600 })
        const held = () => page.waitForFunction(() => window.onceDelay === null)
        const delivered = id => page.waitForFunction(n => window.stats.replies.includes(n), id)
        await setup('Це помилкка. ' + sample)
        await delayNext()
        await open(typo)
        await held()
        const slow = (await probe()).suggestions.at(-1).id
        await open(targets[0])
        await button('програмування').waitFor()
        const fast = (await probe()).suggestions.at(-1).id
        await delivered(slow)
        const { replies } = await probe()
        assert.ok(replies.indexOf(fast) >= 0 && replies.indexOf(fast) < replies.indexOf(slow))
        assert.equal(await dialog.locator('strong').textContent(), targets[0])
        assert.equal(await correction.count(), 0)
        await page.keyboard.press('Escape')
        await delayNext()
        await open(targets[1])
        await held()
        const waiting = (await probe()).suggestions.at(-1).id
        await field.fill('Це помилкка. ' + sample.replace(targets[1], 'математику'))
        await status.waitFor()
        await delivered(waiting)
        assert.equal(await dialog.count(), 0)
        assert.ok(!(await marks.allTextContents()).includes(targets[1]))

        // Personal dictionary updates retain unrelated findings and flush suggestions.
        const requests = async () => (await probe()).suggestions.length
        const reopen = async () => {
          const calls = await requests()
          await open(typo)
          await correction.waitFor()
          assert.equal(await requests() - calls, 1)
          await page.keyboard.press('Escape')
        }
        await open(typo)
        await button('Додати до словника').click()
        assert.ok((await marks.allTextContents()).includes(targets[0]))
        await status.waitFor()
        assert.ok(!(await marks.allTextContents()).includes(typo))
        await button('Мої слова').click()
        await button('Вилучити ' + typo).click()
        await button('Закрити словник').click()
        await status.waitFor()
        await reopen()
        await language.selectOption('uk')
        await status.waitFor()
        await reopen()
        await button(offline ? 'Локальний режим' : 'Демонстраційний режим').click()
        await page.getByRole('checkbox').check()
        await button('Застосувати').click()
        await status.waitFor()
        await reopen()

        await delayNext()
        await field.fill('This is a speling test. Це помилкка.')
        await held()
        const uk = (await probe()).checks.at(-1).id
        await language.selectOption('en')
        await status.waitFor()
        await delivered(uk)
        assert.deepEqual(await marks.allTextContents(), ['speling'])
        await language.selectOption('auto')
        await status.waitFor()
        await delayNext()
        await field.fill('Це помилкка. ' + sample)
        await held()
        const prior = (await probe()).checks.at(-1).id
        await page.getByTitle(restored, { exact: true }).click()
        assert.equal(await marks.count(), 0)
        await status.waitFor()
        await delivered(prior)
        assert.equal(await field.inputValue(), restored)
        assert.deepEqual(await marks.allTextContents(), ['україньську', ...targets])
        await delayNext()
        await field.fill('Це помилкка.')
        await held()
        const cleared = (await probe()).checks.at(-1).id
        await button('Очистити').first().click()
        await delivered(cleared)
        assert.equal(await field.inputValue(), '')
        assert.equal(await marks.count(), 0)
        assert.equal((await probe()).workers, 1)
      } else {
        // Invert two real HTTP replies and then switch in both directions mid-request.
        const holdServer = async text => {
          delayServer = 2400
          const held = new Promise(resolve => { onHeldResponse = resolve })
          await field.fill(text)
          return held
        }
        const pending = await holdServer('Це помилкка. ' + sample)
        delayServer = 0
        await setup('Це текст.')
        await (await pending.request.response()).finished()
        await wait(100)
        assert.deepEqual(serverReplies.slice(-2), [pending.index + 1, pending.index])
        assert.equal(await marks.count(), 0)
        const server = await holdServer('Це помилкка.')
        await engineSelect.selectOption('browser')
        await page.waitForFunction(() => document.querySelector('main').textContent.includes('Позначок:'))
        await (await server.request.response()).finished()
        await wait(100)
        assert.deepEqual(await marks.allTextContents(), [typo])
        await open(typo)
        assert.match(await dialog.textContent(), /Hunspell/)
        await page.keyboard.press('Escape')
        await page.evaluate(() => { window.onceDelay = 2500 })
        await field.fill(sample)
        await page.waitForFunction(() => window.onceDelay === null)
        const late = (await probe()).checks.at(-1).id
        delayServer = 0
        await engineSelect.selectOption('lt')
        await status.waitFor()
        await page.waitForFunction(n => window.stats.replies.includes(n), late)
        await open(targets[0])
        assert.match(await dialog.textContent(), /LanguageTool/)
        assert.equal(page.workers().length, 0)
      }
      report.stalePassed = true
      report.final = await probe()
    }
    assert.deepEqual(errors, [])
    if (engine === 'browser') assert.deepEqual(posts, [])
    if (baseline) assert.ok(rows.some(row => row.missing > 0), 'initial defect not detected')
    else for (const row of rows) {
      for (const key of ['missing', 'wrong', 'invisible', 'geometry', 'focus', 'scroll', 'selection', 'height']) {
        assert.equal(row[key], 0, JSON.stringify(row))
      }
    }
  } catch (error) {
    await shot('failure')
    throw error
  } finally {
    save()
    await page.close()
  }
}

;(async () => {
  assert.equal(process.env.ALLOW_CLOUD_AI, 'false')
  const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
  try {
    await run(browser, 'browser')
    if (!offline) await run(browser, 'lt')
  } finally {
    await browser.close()
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1 })
