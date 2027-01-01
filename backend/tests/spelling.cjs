// Run with Vite on loopback. No backend required. Only synthetic profiles and documents.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const ui = 'http://127.0.0.1:' + (process.env.P19_PORT || '5173')
const out = process.env.P19_DIR || join(__dirname, '../../.local-artifacts/p19')
mkdirSync(out, { recursive: true })

async function heap(session, url) {
  const info = (await session.send('Target.getTargets')).targetInfos
    .find(target => target.type === 'worker' && target.url === url)
  if (!info) return null
  const { sessionId } = await session.send('Target.attachToTarget', { targetId: info.targetId })
  let sequence = 0
  async function send(method, params = {}) {
    const id = ++sequence
    const answer = new Promise(resolve => {
      function receive(event) {
        if (event.sessionId !== sessionId) return
        const msg = JSON.parse(event.message)
        if (msg.id !== id) return
        session.off('Target.receivedMessageFromTarget', receive)
        resolve(msg.result)
      }
      session.on('Target.receivedMessageFromTarget', receive)
    })
    await session.send('Target.sendMessageToTarget', {
      sessionId, message: JSON.stringify({ id, method, params }),
    })
    return Promise.race([answer, wait(1500, null)])
  }
  const result = await send('Runtime.getHeapUsage')
  const prototype = await send('Runtime.evaluate', { expression: 'WebAssembly.Memory.prototype' })
  if (result && prototype?.result.objectId) {
    const memories = await send('Runtime.queryObjects', { prototypeObjectId: prototype.result.objectId })
    if (memories?.objects.objectId) {
      const sizes = await send('Runtime.callFunctionOn', {
        objectId: memories.objects.objectId,
        functionDeclaration: 'function() { return this.map(m => m.buffer.byteLength) }',
        returnByValue: true,
      })
      result.wasmBytes = sizes?.result.value
    }
  }
  await session.send('Target.detachFromTarget', { sessionId })
  return result
}

async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 920 }, hasTouch: true })
  page.setDefaultTimeout(9000)
  const errors = []
  const illegal = []
  const downloads = []
  let fault = ''
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.method() === 'GET' && ['modes', 'usage'].some(name =>
      url.href === 'http://127.0.0.1:8000/api/v1/' + name)) return route.abort()
    if (req.method() !== 'GET' || url.origin !== ui || req.postData() || /помилкка|speling/.test(decodeURI(url.href))) {
      illegal.push(req.method() + ' ' + url.origin)
      return route.abort()
    }
    if (url.pathname.startsWith('/spell/')) downloads.push(url.pathname)
    if (fault === 'dictionary' && url.pathname.endsWith('uk_UA.dic')) return route.fulfill({ body: 'invalid' })
    if (fault === 'wasm' && /hunspell/i.test(url.pathname)) return route.abort()
    return route.continue()
  })
  await page.addInitScript(() => {
    localStorage.setItem('textAnalyzer_currentUser', JSON.stringify({ id: 'synthetic', username: 'Демо' }))
    window.probe = { workers: 0, stopped: 0, checks: [], suggestions: [], replies: [] }
    const stats = window.probe
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options)
        stats.workers++
        window.currentWorker = this
      }
      postMessage(payload) {
        const bucket = payload.suggestion ? stats.suggestions : stats.checks
        bucket.push({ id: payload.id, sent: performance.now() })
        super.postMessage(payload)
      }
      set onmessage(listener) {
        super.onmessage = event => {
          const { id, suggestions } = event.data
          const entry = (suggestions ? stats.suggestions : stats.checks).find(x => x.id === id)
          if (entry) entry.duration = performance.now() - entry.sent
          const delay = window.delayNext || 0
          window.delayNext = 0
          setTimeout(() => {
            stats.replies.push(id)
            listener(event)
          }, delay)
        }
      }
      terminate() { stats.stopped++; super.terminate() }
    }
  })
  const cdp = await page.context().newCDPSession(page)
  const report = { chrome: browser.version(), timings: [], memory: {} }
  const field = page.getByPlaceholder('Введіть текст...')
  const engine = page.getByLabel('Рушій правопису')
  const language = page.getByLabel('Мова перевірки')
  const marks = page.locator('mark')
  const buttons = name => page.getByRole('button', { name, exact: true })
  const shot = name => page.screenshot({ path: join(out, 'p19-' + name + '.png'), animations: 'disabled' })
  const status = page.getByText(/^Позначок:/)
  const probe = () => page.evaluate(() => window.probe)
  const check = async (text, expected, label) => {
    await field.evaluate(el => {
      el.addEventListener('input', () => {
        const start = performance.now()
        window.rendered = null
        const observer = new MutationObserver(() => {
          if (!document.querySelector('main').textContent.includes('Позначок:')) return
          window.rendered = performance.now() - start
          observer.disconnect()
        })
        observer.observe(document.querySelector('main'), { subtree: true, childList: true, characterData: true })
      }, { once: true })
    })
    await field.fill(text)
    await page.waitForFunction(() => window.rendered !== null)
    const ui = await page.evaluate(() => window.rendered)
    if (expected) assert.deepEqual(await marks.allTextContents(), expected, label)
    const stats = await probe()
    report.timings.push({ label, length: Array.from(text).length, ui,
      worker: stats.checks.at(-1)?.duration, marks: await marks.count() })
  }
  const memory = async label => {
    report.memory[label] = { page: await cdp.send('Runtime.getHeapUsage'),
      worker: page.workers().length ? await heap(cdp, page.workers()[0].url()) : null }
  }
  const open = async index => {
    await field.evaluate((el, pos) => { el.focus(); el.setSelectionRange(pos, pos) }, index)
    await page.keyboard.press('Alt+ArrowDown')
    await page.getByRole('dialog', { name: 'Виправлення' }).waitFor()
  }
  const uk = '🙂 Це помилкка після емодзі.'
  const en = 'This is a simple sentense with a speling mistake.'
  const mixed = 'Я створюю програму для text analysis та автоматичної перевірки правопису.\n' +
    '🙂 Це помилкка. This is a speling mistake.\nКиїв - столиця України. Дякую , друже!'
  try {
    await page.goto(ui)
    await field.waitFor()
    assert.equal(await engine.inputValue(), 'browser')
    assert.equal((await probe()).workers, 0)
    assert.equal(downloads.length, 0)
    await memory('empty')
    await check(uk, ['помилкка'], 'uk cold')
    assert.equal(page.workers().length, 1)
    assert.deepEqual([...downloads].sort(), ['/spell/uk_UA.aff', '/spell/uk_UA.dic'])
    await memory('uk')
    await shot('uk')
    await check(uk + ' ', ['помилкка'], 'uk warm')
    await open(8)
    await buttons('помилка').waitFor()
    await shot('correction')
    await buttons('помилка').click()
    assert.equal(await field.inputValue(), uk.replace('помилкка', 'помилка') + ' ')
    await status.waitFor()
    await check(en, ['sentense', 'speling'], 'en cold')
    await shot('en')
    await memory('both')
    await check(mixed, ['помилкка', 'speling', ' - ', ' ,'], 'mixed')
    await shot('mixed')
    await language.selectOption('uk')
    await status.waitFor()
    assert.deepEqual(await marks.allTextContents(), ['помилкка', ' - ', ' ,'])
    await language.selectOption('en')
    await status.waitFor()
    assert.deepEqual(await marks.allTextContents(), ['speling', ' - ', ' ,'])
    await language.selectOption('auto')
    await status.waitFor()
    await check('Speling і Speling.', ['Speling', 'Speling'], 'ignore')
    await open(1)
    await buttons('Ігнорувати один раз').click()
    assert.equal(await marks.count(), 1)
    await open(12)
    await buttons('Ігнорувати всі входження').click()
    assert.equal(await marks.count(), 0)
    await field.fill('')
    assert.equal(await page.evaluate(() => localStorage.getItem('textAnalyzerWords:synthetic')), null)
    await check('Мовотестик , приклад.', ['Мовотестик', ' ,'], 'personal')
    await open(1)
    await buttons('Додати до словника').click()
    await status.waitFor()
    assert.deepEqual(await marks.allTextContents(), [' ,'])
    await buttons('Мої слова').click()
    await buttons('Вилучити Мовотестик').waitFor()
    await shot('personal')
    await buttons('Закрити словник').click()
    await page.getByTitle('Змінити тему').click()
    await check(mixed, ['помилкка', 'speling', ' - ', ' ,'], 'dark')
    await shot('dark')
    await page.setViewportSize({ width: 390, height: 844 })
    await buttons('Як працює правопис').tap()
    await page.getByRole('dialog').getByRole('link').waitFor()
    await buttons('Закрити').tap()
    await buttons('Як працює правопис').press('Enter')
    await page.getByRole('dialog').waitFor()
    await page.keyboard.press('Escape')
    await field.scrollIntoViewIfNeeded()
    const box = await marks.first().boundingBox()
    await page.touchscreen.tap(box.x + 4, box.y + 5)
    await buttons('помилка').waitFor()
    await shot('mobile')
    assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth + 1))
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1360, height: 920 })
    await field.fill('')
    const before = (await probe()).checks.length
    await field.pressSequentially('This is a speling mistake.', { delay: 12 })
    await status.waitFor()
    assert.equal((await probe()).checks.length - before, 1)
    await field.press('Home')
    await page.keyboard.insertText('🙂\n')
    await status.waitFor()
    assert.deepEqual(await marks.allTextContents(), ['speling'])
    await field.press('Backspace')
    await status.waitFor()
    assert.deepEqual(await marks.allTextContents(), ['speling'])
    for (const size of [100, 1000, 5000]) {
      for (const sample of ['Це текст. ', 'Це слово. ', 'Це книга. ']) {
        await check(sample.repeat(size / 10), [], size + ' warm')
      }
    }
    const different = Array.from({ length: 1000 }, (_, n) =>
      'q' + n.toString(26).padStart(3, '0').split('').map(c => String.fromCharCode(97 + parseInt(c, 26))).join(''))
    await check(different.join(' ') + '.', null, 'distinct')
    assert.ok(await marks.count() > 900)
    await check('еррр\n'.repeat(1000), null, 'heavy')
    assert.equal(await marks.count(), 1000)
    await memory('heavy')
    assert.equal((await probe()).workers, 1)
    assert.equal(downloads.length, 4)
    report.resources = downloads.slice()
    report.probe = await probe()
    assert.ok(report.probe.suggestions.length <= 5)
    console.log('measurements', report.timings, report.memory)
    writeFileSync(join(out, 'metrics.json'), JSON.stringify(report, null, 2))

    // Let a previous worker reply arrive after a different language or document.
    const delay = async () => {
      await page.evaluate(() => { window.delayNext = 1150 })
      await field.fill(uk)
      await page.waitForFunction(() => !window.delayNext)
    }
    await delay()
    await language.selectOption('en')
    await status.waitFor()
    await wait(1200)
    assert.equal(await marks.count(), 0)
    await field.fill('')
    await language.selectOption('auto')
    await delay()
    await buttons('Очистити').first().click()
    await check(en, ['sentense', 'speling'], 'new document')
    await wait(1200)
    assert.deepEqual(await marks.allTextContents(), ['sentense', 'speling'])
    await page.evaluate(() => { window.delayNext = 1000 })
    await open(18)
    await page.waitForFunction(() => !window.delayNext)
    await check(uk, ['помилкка'], 'stale suggestion')
    await wait(1000)
    assert.equal(await page.getByRole('dialog').count(), 0)
    await buttons('Перевірити текст').click()
    await page.getByText(/Браузерна перевірка ·/).waitFor()
    await field.fill('')
    await engine.selectOption('lt')
    await wait(200)
    assert.equal((await probe()).stopped, 1)
    assert.equal(page.workers().length, 0)
    await page.reload()
    await check('Мовотестик.', [], 'personal reload')
    await buttons('Мої слова').click()
    await buttons('Вилучити Мовотестик').click()
    await buttons('Закрити словник').click()
    await status.waitFor()
    assert.deepEqual(await marks.allTextContents(), ['Мовотестик'])
    await buttons('Локальний режим').click()
    await page.getByRole('checkbox').check()
    await buttons('Застосувати').click()
    const saved = await page.evaluate(() => JSON.stringify(localStorage))
    await buttons('Мої слова').click()
    await page.getByLabel('Нове слово').fill('Мовотестик')
    await buttons('Додати').click()
    await buttons('Закрити словник').click()
    await status.waitFor()
    assert.equal(await marks.count(), 0)
    await buttons('Перевірити текст').click()
    await page.getByText(/Браузерна перевірка ·/).waitFor()
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), saved)
    for (fault of ['dictionary', 'wasm', 'unsupported', 'crash']) {
      await page.reload()
      await field.waitFor()
      if (fault === 'unsupported') await page.evaluate(() => { window.Worker = undefined })
      if (fault === 'crash') {
        await check(en, ['sentense', 'speling'], 'before crash')
        await page.evaluate(() => window.currentWorker.dispatchEvent(new Event('error')))
      }
      await field.fill('Це  помилкка.')
      await buttons('Повторити').waitFor()
      assert.deepEqual(await marks.allTextContents(), ['  '], fault)
      const count = (await probe()).workers
      await field.fill('Ось  помилкка.')
      await status.waitFor()
      assert.equal((await probe()).workers, count)
      if (fault === 'dictionary') {
        fault = ''
        await buttons('Повторити').click()
        await status.waitFor()
        assert.deepEqual(await marks.allTextContents(), ['  ', 'помилкка'])
      }
      console.log('fault handled', fault || 'dictionary')
    }
    await page.reload()
    await field.waitFor()
    await page.evaluate(() => {
      const save = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('textAnalyzerWords:')) throw new DOMException('quota')
        return save.call(this, key, value)
      }
    })
    await buttons('Мої слова').click()
    await page.getByLabel('Нове слово').fill('Мовотестик')
    await buttons('Додати').click()
    await page.getByText(/Сховище недоступне/).waitFor()
    await buttons('Закрити словник').click()
    await check('Мовотестик.', [], 'no storage')
    assert.deepEqual(illegal, [])
    assert.deepEqual(errors, [])
    console.log('P19 OK. No text requests, no POST, no external origins.')
  } catch (err) {
    await shot('failure')
    console.log('Failure', fault, await marks.count(), downloads, errors, illegal)
    throw err
  }
}

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
  try { await run(browser) } finally { await browser.close() }
})().catch(error => { console.error(error.stack); process.exitCode = 1 })
