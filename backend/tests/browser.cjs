// Запускається модулем tests.browser з тимчасової папки із синтетичними файлами.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { chromium } = require('playwright-core')

const ui = 'http://127.0.0.1:5173'
const api = 'http://127.0.0.1:8000'
const sample = 'Це помилкка у текссті. Я люблю україньську мову.'

function observeRequests(page) {
  const requests = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.origin === api && request.method() === 'POST') {
      requests.push(url.pathname.replace(/^\/api\/v1\//, ''))
    }
  })
  return async (step, ...expected) => {
    // Спостерігаємо довше за обидва debounce (800 і 2000 мс).
    const completed = requests.length
    await wait(2300)
    console.log(step, requests.join(', ') || 'no POST', 'extra:', requests.length - completed)
    assert.equal(requests.length, completed, step + ': unexpected POST while idle')
    assert.deepEqual(requests, expected, step)
    requests.length = 0
  }
}

async function capture(page, name) {
  const dir = process.env.TEST_SCREENSHOT_DIR
  if (!dir) return
  await page.locator('main').screenshot({
    path: path.join(dir, name + '.png'), animations: 'disabled', caret: 'hide',
  })
}

async function post(page, path, action) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === api + '/api/v1/' + path && r.request().method() === 'POST'),
    action(),
  ])
  assert.equal(response.status(), 200, path)
  return response.json()
}

async function signIn(page) {
  const email = 'p03@example.invalid'
  const password = randomUUID()
  await page.goto(ui)
  await page.waitForURL(ui + '/login')
  await page.getByRole('link', { name: 'Забули пароль?' }).click()
  await page.waitForURL(ui + '/forgot-password')
  await page.locator('a[href="/login"]').click()
  await page.waitForURL(ui + '/login')
  await page.getByRole('link', { name: 'Зареєструватися' }).click()
  await page.waitForURL(ui + '/register')
  await page.locator('#username').fill('Тест P03')
  await page.getByPlaceholder('you@example.com').fill(email)
  await page.getByPlaceholder('Мінімум 6 символів').fill(password)
  await page.getByPlaceholder('Повторіть пароль').fill(password)
  await page.getByRole('button', { name: 'Зареєструватися' }).click()
  await page.waitForURL(ui + '/login')
  await page.getByPlaceholder('you@example.com').fill(email)
  await page.locator('input[type=password]').fill(password)
  await page.getByRole('button', { name: 'Увійти' }).click()
  await page.waitForURL(ui + '/')
  console.log('Registration and login OK')
}

async function analyze(page, stable) {
  const editor = page.getByPlaceholder('Введіть текст...')
  const fast = await post(page, 'check/fast', () => editor.fill(sample))
  const typo = fast.mistakes.find(m => sample.slice(m.offset, m.offset + m.length) === 'помилкка')
  assert.ok(typo.suggestions.length)
  const mark = page.locator('mark').filter({ hasText: 'помилкка' })
  await mark.waitFor()
  const box = await mark.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.getByRole('dialog', { name: 'Виправлення' }).getByText('помилкка', { exact: true }).waitFor()
  await page.getByRole('button', { name: typo.suggestions[0], exact: true }).waitFor()
  await page.mouse.move(0, 0)
  console.log('Fast check and suggestion OK')
  await stable('input', 'check/fast')

  await page.getByRole('button', { name: 'Асистент: ВИМК' }).click()
  const data = await post(page, 'check', () =>
    page.getByRole('button', { name: 'Перевірити текст' }).click())
  assert.match(data.result.style_improved, /стилістично оптимізовано/)
  for (const value of Object.values(data.ai_analysis)) {
    await page.getByText(value, { exact: true }).first().waitFor()
  }
  const history = page.getByTitle(sample, { exact: true })
  await history.waitFor()
  await stable('full analysis', 'check')
  await editor.fill('')
  // Після відновлення тексту перевірка запускається знову із затримкою.
  await post(page, 'check/fast', () => history.click())
  assert.equal(await editor.inputValue(), sample)
  await page.locator('mark').filter({ hasText: 'помилкка' }).waitFor()
  await stable('history', 'check/fast')
  const result = await post(page, 'describe', () =>
    page.getByRole('button', { name: 'Короткий опис', exact: true }).click())
  assert.match(result.processed_text, /^Цей текст присвячений/)
  await page.getByText(result.processed_text, { exact: true }).waitFor()
  await stable('description', 'describe')
  await capture(page, 'editor')
  const stats = page.getByRole('button', { name: /Статистика тексту/ })
  await stats.click()
  await snapshot(page, '01-demo')
  await stats.click()
  console.log('Analysis, history and mock description OK')

  for (const [name, ext] of [['Word', 'docx'], ['PDF', 'pdf']]) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name, exact: true }).click(),
    ])
    assert.equal(download.suggestedFilename(), 'AI_Report.' + ext)
    assert.equal(await download.failure(), null)
    if (ext === 'pdf') await download.saveAs('export.pdf')
  }
  await stable('downloads', 'report/word', 'report/pdf')
}

async function openFile(page, stable, name, text) {
  const data = await post(page, 'analyze/file', async () => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Файл', exact: true }).click(),
    ])
    await chooser.setFiles(name)
  })
  assert.equal(data.filename, name)
  assert.equal(data.original_text, text)
  if (name.endsWith('.docx')) {
    const docx = page.locator('.docx-render-container')
    for (const line of text.split('\n')) await docx.getByText(line, { exact: true }).first().waitFor()
  } else {
    await page.waitForFunction(() => {
      const canvas = document.querySelector('canvas')
      return canvas && canvas.width > 0 && getComputedStyle(canvas).opacity === '1'
    })
    const worker = page.workers().find(w => new URL(w.url()).pathname.includes('pdf.worker'))
    assert.ok(worker, 'PDF.js worker did not start')
    assert.equal(new URL(worker.url()).origin, ui)
    // Перевіряємо ділянки тексту й біле тло. Порожній canvas не пройде.
    const pixels = await page.locator('canvas').first().evaluate(canvas => {
      const { width, height } = canvas
      const { data } = canvas.getContext('2d').getImageData(0, 0, width, height)
      let ink = 0
      let paper = 0
      for (let i = 0; i < data.length; i += 4) {
        if (!data[i + 3]) continue
        if (Math.max(data[i], data[i + 1], data[i + 2]) < 160) ink++
        if (Math.min(data[i], data[i + 1], data[i + 2]) > 245) paper++
      }
      return { width, height, ink, paper }
    })
    console.log('PDF worker and canvas', pixels)
    assert.ok(pixels.ink > 50 && pixels.paper > pixels.width * pixels.height * 0.9)
    if (name === 'export.pdf') {
      assert.ok(pixels.ink > 1000)
      if (process.env.TEST_SCREENSHOT_DIR) {
        await page.locator('canvas').first().screenshot({
          path: path.join(process.env.TEST_SCREENSHOT_DIR, 'export.png'),
        })
      }
    } else {
      await capture(page, 'pdf')
    }
    await page.getByTitle('Збільшити', { exact: true }).click()
    await page.waitForFunction(width => {
      const canvas = document.querySelector('canvas')
      return canvas?.width > width && getComputedStyle(canvas).opacity === '1'
    }, pixels.width)
  }
  await page.getByRole('button', { name: 'Текст', exact: true }).click()
  assert.equal(await page.getByPlaceholder('Введіть текст...').inputValue(), text)
  await stable(name, 'analyze/file')
  assert.equal(await page.getByText(/^Цей текст присвячений/).count(), 0)
  console.log(name, 'preview and text OK')
}

async function modes(page, stable) {
  const editor = page.getByPlaceholder('Введіть текст...')
  const translate = page.getByRole('button', { name: 'Переклад', exact: true })
  assert.ok(await translate.isDisabled())
  await page.getByRole('button', { name: 'Очистити', exact: true }).click()
  await stable('clear')
  assert.equal(await editor.inputValue(), '')
  assert.equal(await page.locator('mark').count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Документ', exact: true }).count(), 0)
  const history = page.getByTitle(sample, { exact: true })
  await post(page, 'check/fast', () => history.first().click())
  await stable('restore after clear', 'check/fast')
  assert.equal(await editor.inputValue(), sample)
  const result = page.getByPlaceholder("Тут з'явиться результат...")
  const translation = await post(page, 'translate', () => translate.click())
  await stable('translate', 'translate')
  assert.equal(await result.inputValue(), translation.processed_text)
  assert.equal(await history.count(), 1)
  assert.equal(await page.locator('mark').count(), 0)

  // Імітуємо автокорекцію у відповіді локального mock.
  const corrected = 'Це помилка у тексті. Я люблю українську мову.'
  await page.route(api + '/api/v1/translate', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...await response.json(), corrected_text: corrected } })
  }, { times: 1 })
  const german = await post(page, 'translate', () => page.locator('select:enabled').selectOption('de'))
  await stable('change language + correction', 'translate')
  assert.equal(await result.inputValue(), german.processed_text)
  assert.equal(await editor.inputValue(), corrected)

  await post(page, 'check/fast', () =>
    page.getByRole('button', { name: 'Перевірка / Аналіз' }).click())
  await stable('back to analysis', 'check/fast')
  assert.equal(await editor.inputValue(), corrected)
  assert.equal(await history.count(), 2)
  assert.equal(await result.count(), 0)
}

// Повертаємо першу відповідь лише після наступної дії, без гонки з таймером.
async function delayedResponse(page, endpoint, start, replace, { overrides, file } = {}) {
  const url = api + '/api/v1/' + endpoint
  const release = Promise.withResolvers()
  await page.route(url, async route => {
    // У перехопленому Chrome multipart немає байтів файла. Передаємо ту ж фікстуру.
    const response = file
      ? await page.request.post(url, { headers: { Origin: ui }, multipart: { file } })
      : await route.fetch()
    await release.promise
    assert.equal(response.status(), 200, endpoint)
    await route.fulfill({ response, json: { ...await response.json(), ...overrides } })
  }, { times: 1 })
  const [request] = await Promise.all([
    page.waitForRequest(r => r.url() === url && r.method() === 'POST'),
    start(),
  ])
  try {
    await replace()
  } finally {
    release.resolve()
  }
  const response = await request.response()
  assert.equal(response.status(), 200)
  await response.finished()
}

async function lateResponses(page, stable) {
  const editor = page.getByPlaceholder('Введіть текст...')
  const clear = page.getByRole('button', { name: 'Очистити', exact: true }).first()
  const clean = 'Я люблю українську мову.'
  await delayedResponse(page, 'check/fast', () => editor.fill(sample), async () => {
    const latest = await post(page, 'check/fast', () => editor.fill(clean))
    assert.equal(latest.mistakes.length, 0)
  })
  await stable('reversed checks', 'check/fast', 'check/fast')
  assert.equal(await editor.inputValue(), clean)
  assert.equal(await page.locator('mark').count(), 0)

  await delayedResponse(page, 'translate',
    () => page.getByRole('button', { name: 'Переклад', exact: true }).click(),
    () => clear.click(), { overrides: { corrected_text: sample } })
  await stable('clear during translation', 'translate')
  assert.equal(await editor.inputValue(), '')
  assert.equal(await page.getByPlaceholder("Тут з'явиться результат...").inputValue(), '')

  const input = page.locator('#hidden-file-input')
  const file = {
    name: 'sample.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: readFileSync('second.docx'),
  }
  await delayedResponse(page, 'analyze/file', () => input.setInputFiles(file), async () => {
    await clear.click()
    await post(page, 'analyze/file', () => input.setInputFiles('sample.docx'))
    await page.getByRole('button', { name: 'Текст', exact: true }).click()
  }, { file })
  await stable('reopen during upload', 'analyze/file', 'analyze/file')
  assert.equal(await editor.inputValue(), 'Український текст. Ґґ Єє Іі Її')

  await post(page, 'analyze/file', () => input.setInputFiles({
    name: 'local.txt', mimeType: 'text/plain', buffer: Buffer.from(clean),
  }))
  await stable('local TXT', 'analyze/file')
  assert.equal(await editor.inputValue(), clean)
  assert.equal(await page.getByRole('button', { name: 'Документ', exact: true }).count(), 0)
}

async function transformedHistory(page, stable) {
  const editor = page.getByPlaceholder('Введіть текст...')
  const description = await post(page, 'describe', () =>
    page.getByRole('button', { name: 'Короткий опис', exact: true }).click())
  const oldResult = page.getByText(description.processed_text, { exact: true })
  await oldResult.waitFor()
  await post(page, 'check/fast', () =>
    page.getByRole('button', { name: 'Покращити текст' }).click())
  const improved = await editor.inputValue()
  assert.match(improved, /стилістично оптимізовано/)
  await stable('improve', 'describe', 'check', 'check/fast')
  await page.getByRole('button', { name: 'Очистити', exact: true }).click()
  await post(page, 'check/fast', () => page.getByTitle(improved, { exact: true }).click())
  await stable('restore improved text', 'check/fast')
  assert.equal(await editor.inputValue(), improved)
  assert.equal(await oldResult.count(), 0)
}

const modeButton = page => page.locator('main button[aria-haspopup="dialog"]').filter({ hasText: /режим|Хмарний ШІ/ })
const checkButton = page => page.getByRole('button', { name: 'Перевірити текст' })
const translator = page => page.getByRole('button', { name: 'Переклад', exact: true })
const analyzeMode = page => page.getByRole('button', { name: 'Перевірка / Аналіз' })
const editorField = page => page.getByPlaceholder('Введіть текст...')
const storage = page => page.evaluate(() => Object.entries(localStorage)
  .filter(([key]) => key.startsWith('textAnalyzerHistory_')).sort())

async function snapshot(page, name) {
  if (process.env.P07_SCREENSHOT_DIR) {
    await page.mouse.move(0, 0)
    await wait(350)
    await page.screenshot({ path: path.join(process.env.P07_SCREENSHOT_DIR, name + '.png'),
      animations: 'disabled', caret: 'hide' })
  }
}

async function chooseMode(page, name, privacy = false) {
  await modeButton(page).click()
  const dialog = page.getByRole('dialog')
  const checkbox = dialog.getByRole('checkbox')
  await checkbox.setChecked(privacy)
  await dialog.getByRole('radio', { name: new RegExp('^' + name) }).check()
  await dialog.getByRole('button', { name: 'Застосувати' }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await modeButton(page).innerText(), name)
}

async function privateAndHistory(page, stable) {
  const editor = editorField(page)
  const output = page.getByPlaceholder("Тут з'явиться результат...")
  const old = 'Запис із попередньої версії.'
  const secret = 'Синтетичний приватний текст. Це помилкка.'
  await page.evaluate(text => {
    const key = Object.keys(localStorage).find(k => k.startsWith('textAnalyzerHistory_analyze_'))
    const entries = JSON.parse(localStorage.getItem(key))
    entries.unshift({ id: 'legacy', inputText: text, mode: 'analyze',
      timestamp: new Date().toISOString(), aiAnalysis: { complexity: 'A2', style: 'Розмовний', tonality: 'Нейтральний' } })
    localStorage.setItem(key, JSON.stringify(entries))
  }, old)
  await page.reload()
  await page.getByLabel('Рушій правопису').selectOption('lt')
  await page.getByTitle(old).waitFor()
  await page.getByTitle(old).getByText('Походження невідоме').waitFor()
  await post(page, 'check/fast', () => page.getByTitle(old).click())
  await page.getByText('Аналіз · Походження невідоме').waitFor()
  await page.getByText('З історії · Походження невідоме').waitFor()
  await stable('legacy history', 'check/fast')
  await snapshot(page, '04-history')
  const before = await storage(page)
  await chooseMode(page, 'Демонстраційний режим', true)
  await post(page, 'check/fast', () => editor.fill(secret))
  await post(page, 'check', () => checkButton(page).click())
  await post(page, 'describe', () => page.getByRole('button', { name: 'Короткий опис', exact: true }).click())
  await post(page, 'translate', () => translator(page).click())
  await stable('private analysis and translation', 'check/fast', 'check', 'describe', 'translate')
  assert.deepEqual(await storage(page), before)
  assert.equal(await page.evaluate(text => [localStorage, sessionStorage]
    .some(store => JSON.stringify(store).includes(text)), secret), false)
  const item = page.getByTitle(sample, { exact: true }).first()
  await item.click()
  await stable('restore translation without resubmission')
  assert.match(await output.inputValue(), /mock translation/)
  await editor.fill(secret)
  await chooseMode(page, 'Локальний режим', true)
  await stable('cancel automatic translation')
  assert.equal(await output.inputValue(), '')
  await page.getByText('Переклад недоступний локально').waitFor()
  await chooseMode(page, 'Демонстраційний режим', true)
  await delayedResponse(page, 'translate', () => editor.fill(secret + ' Тест.'),
    () => chooseMode(page, 'Локальний режим', true))
  await stable('processing switch during translation', 'translate')
  assert.equal(await output.inputValue(), '')
  assert.deepEqual(await storage(page), before)
  await post(page, 'check/fast', () => analyzeMode(page).click())
  await delayedResponse(page, 'check', () => checkButton(page).click(),
    () => chooseMode(page, 'Демонстраційний режим', true), { overrides: {
      ai_analysis: { style: 'Застарілий результат', complexity: 'C2', tonality: 'Позитивний' },
    } })
  await page.locator('mark').first().waitFor()
  await stable('processing switch during check', 'check/fast', 'check', 'check/fast')
  assert.equal(await page.getByText('Застарілий результат').count(), 0)
  assert.deepEqual(await storage(page), before)
  await page.setViewportSize({ width: 390, height: 844 })
  await wait(400)
  await modeButton(page).focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await dialog.waitFor()
  assert.ok(await dialog.getByRole('checkbox').isChecked())
  assert.ok(await dialog.getByRole('radio', { name: /^Хмарний/ }).isDisabled())
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight))
  await snapshot(page, '03-privacy-narrow')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth))
  await snapshot(page, '05-editor-narrow')
  await page.setViewportSize({ width: 1600, height: 1000 })
}

async function importChecks(page, stable) {
  const editor = editorField(page)
  const choose = (name, text) => page.locator('#hidden-file-input').setInputFiles({
    name, buffer: Buffer.from(text), mimeType: 'application/octet-stream',
  })
  async function shot(name) {
    await page.mouse.move(0, 0)
    await wait(400)
    assert.ok(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth))
    if (process.env.P09_SCREENSHOT_DIR) {
      await page.screenshot({ path: path.join(process.env.P09_SCREENSHOT_DIR, name + '.png'),
        animations: 'disabled', caret: 'hide' })
    }
  }
  await choose('example.rtf', 'Example')
  await page.getByText(/Формат не підтримується/).waitFor()
  assert.equal(await editor.inputValue(), sample)
  await shot('01-format-light')
  await page.route(api + '/api/v1/document-limits', route => route.fulfill({
    json: { file_bytes: 1024, analysis_chars: 5000 }, headers: { 'Access-Control-Allow-Origin': ui },
  }), { times: 1 })
  await choose('test.txt', 'a'.repeat(1025))
  await page.getByText(/Файл завеликий/).waitFor()
  await shot('02-limit-light')
  await stable('format and size before upload')
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/analyze/file') && r.request().method() === 'POST'),
    choose('Зразок.pdf', '%PDF-1.7\\nbroken'),
  ])
  assert.equal(response.status(), 400)
  await page.getByText(/Файл пошкоджено/).waitFor()
  assert.equal(await editor.inputValue(), sample)
  await stable('damaged file keeps editor', 'analyze/file')
  await post(page, 'analyze/file', () => choose('Зразок.TXT', sample))
  assert.equal(await editor.inputValue(), sample)
  await stable('retry after error', 'analyze/file')
}

async function partialCheck(page, stable) {
  const input = page.locator('#hidden-file-input')
  const editor = editorField(page)
  const before = await storage(page)
  await chooseMode(page, 'Локальний режим', true)
  const long = 'Український текст для перевірки. '.repeat(175)
  const data = await post(page, 'analyze/file', () => input.setInputFiles({
    name: 'Документ.txt', buffer: Buffer.from(long), mimeType: 'text/plain',
  }))
  assert.equal(data.total_chars, long.length)
  assert.equal(data.omitted_chars, long.length - 5000)
  const warning = page.getByText('Документ оброблено частково')
  await warning.waitFor()
  assert.equal(await editor.inputValue(), long.slice(0, 5000))
  assert.ok((await warning.locator('..').innerText()).includes(String(data.omitted_chars)))
  await page.setViewportSize({ width: 390, height: 844 })
  await wait(500)
  assert.ok(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth))
  if (process.env.P09_SCREENSHOT_DIR) await page.screenshot({
    path: path.join(process.env.P09_SCREENSHOT_DIR, '04-truncated-narrow.png'), animations: 'disabled',
  })
  await page.setViewportSize({ width: 1600, height: 1000 })
  await wait(400)
  await page.getByRole('button', { name: 'Очистити', exact: true }).first().click()
  await warning.waitFor({ state: 'hidden' })
  assert.equal(await editor.inputValue(), '')
  await page.getByRole('button', { name: 'Скасувати', exact: true }).first().click()
  await warning.waitFor()
  assert.equal(await editor.inputValue(), long.slice(0, 5000))
  await page.getByRole('button', { name: 'Очистити', exact: true }).first().click()
  await warning.waitFor({ state: 'hidden' })
  assert.deepEqual(await storage(page), before)
  await chooseMode(page, 'Локальний режим')
  await stable('private truncated import and clear', 'analyze/file')
}

async function localWithoutKeys(page, stable) {
  const editor = editorField(page)
  assert.equal(await modeButton(page).innerText(), 'Локальний режим')
  await modeButton(page).click()
  assert.ok(await page.getByRole('radio', { name: /^Хмарний/ }).isDisabled())
  assert.ok(await page.getByRole('radio', { name: /^Демонстраційний/ }).isDisabled())
  await page.keyboard.press('Escape')
  const input = page.locator('#hidden-file-input')
  const fast = await post(page, 'analyze/file', () => input.setInputFiles({
    name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from(sample),
  }))
  assert.equal(fast.components.spellcheck.source, 'local')
  assert.ok(fast.spellcheck.mistakes.length >= 3)
  const data = await post(page, 'check', () => checkButton(page).click())
  assert.equal(data.ai_analysis, null)
  assert.equal(data.components.analysis.source, 'unavailable')
  assert.ok(await page.getByRole('button', { name: 'Короткий опис', exact: true }).isDisabled())
  assert.ok(await page.getByRole('button', { name: 'Скоротити' }).isDisabled())
  await post(page, 'check', () => checkButton(page).click())
  await stable('local TXT and repeated manual check', 'analyze/file', 'check', 'check')
  assert.equal(await page.getByTitle(sample, { exact: true }).count(), 1)
  assert.equal(await editor.inputValue(), sample)
  await page.getByTitle(sample, { exact: true }).getByText('LanguageTool · ШІ вимкнено').waitFor()
  await importChecks(page, stable)
  await page.getByTitle('Змінити тему').click()
  await page.locator('html.dark').waitFor()
  await snapshot(page, '02-local-dark')
  for (const [name, ext] of [['Word', 'docx'], ['PDF', 'pdf']]) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name, exact: true }).click(),
    ])
    await download.saveAs('local.' + ext)
    assert.equal(await download.failure(), null)
  }
  await stable('local downloads', 'report/word', 'report/pdf')
  const report = ['Звіт про перевірку тексту', 'Characters: ' + sample.length,
    'Words: ' + sample.split(' ').length, sample].join('\n')
  await openFile(page, stable, 'local.pdf', report)
  await openFile(page, stable, 'local.docx', report)
  if (process.env.P09_SCREENSHOT_DIR) await page.screenshot({
    path: path.join(process.env.P09_SCREENSHOT_DIR, '03-import-dark.png'), animations: 'disabled',
  })
  await openFile(page, stable, 'sample.docx', 'Український текст. Ґґ Єє Іі Її')
  await openFile(page, stable, 'sample.docx', 'Український текст. Ґґ Єє Іі Її')
  await page.getByRole('button', { name: 'Очистити', exact: true }).click()
  await partialCheck(page, stable)
  await translator(page).click()
  await editor.fill(sample)
  await page.getByText('Переклад недоступний локально').waitFor()
  await stable('local translation disabled')
}

async function checkBudget(page, stable, status) {
  const dialog = page.getByRole('dialog')
  const cloud = dialog.getByRole('radio', { name: /^Хмарний/ })
  const refresh = dialog.getByRole('button', { name: 'Оновити ліміт' })
  async function captureBudget(name) {
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
    if (!process.env.P08_SCREENSHOT_DIR) return
    await page.mouse.move(0, 0)
    await dialog.screenshot({ path: path.join(process.env.P08_SCREENSHOT_DIR, name + '.png'),
      animations: 'disabled', caret: 'hide' })
  }
  async function theme(dark) {
    if (await page.locator('html.dark').count() !== Number(dark)) {
      await page.getByTitle('Змінити тему').click()
    }
    await page.locator(dark ? 'html.dark' : 'html:not(.dark)').waitFor()
  }
  await theme(false)
  await modeButton(page).focus()
  await page.keyboard.press('Enter')
  await dialog.getByText('Запити ШІ сьогодні — 2 із 8').waitFor()
  await dialog.getByText(/Квота Google може відрізнятися/).waitFor()
  assert.ok(await cloud.isEnabled())
  await captureBudget('01-available-light')
  await page.keyboard.press('Escape')
  await theme(true)
  const midnight = new Date()
  midnight.setHours(24, 0, 0, 0)
  Object.assign(status, { code: 'budget', used: 8, retry_at: midnight.getTime() / 1000,
    message: 'Вичерпано локальний добовий ліміт запитів ШІ.' })
  await modeButton(page).click()
  await dialog.getByText(status.message).waitFor()
  await dialog.getByText('Запити ШІ сьогодні — 8 із 8').waitFor()
  assert.ok(await cloud.isDisabled())
  await captureBudget('02-budget-dark')
  Object.assign(status, { code: 'frequency', used: 3, retry_at: Math.floor(Date.now() / 1000) + 60,
    message: 'Досягнуто локального обмеження частоти запитів ШІ.' })
  await page.setViewportSize({ width: 390, height: 844 })
  await refresh.focus()
  await page.keyboard.press('Enter')
  await dialog.getByText(status.message).waitFor()
  await dialog.locator('time').waitFor()
  assert.ok(await cloud.isDisabled())
  await captureBudget('03-frequency-narrow')
  Object.assign(status, { code: 'tariff', used: null, limit: null, retry_at: null,
    message: 'Сервер не підтвердив безкоштовний тариф і перелік моделей.' })
  await refresh.click()
  await dialog.getByText(status.message).waitFor()
  assert.ok(await cloud.isDisabled())
  assert.equal(await dialog.locator('time').count(), 0)
  await captureBudget('04-unavailable-narrow')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 1600, height: 1000 })
  Object.assign(status, { code: null, used: 2, limit: 8, message: null })
  await stable('budget, frequency and unavailable cloud')
}

// Сервер має нуль ключів і відхилить будь-який реальний хмарний запит.
// Для інтерфейсу замінюємо тільки відповіді локального HTTP API.
async function cloudInterface(page, stable) {
  const base = api + '/api/v1/'
  const editor = editorField(page)
  const status = { used: 2, limit: 8, code: null, message: null, retry_at: null }
  let usageRequests = 0
  await page.route(base + 'usage', route => {
    assert.equal(route.request().method(), 'GET')
    assert.equal(route.request().postData(), null)
    usageRequests++
    return route.fulfill({ json: status, headers: { 'Access-Control-Allow-Origin': ui } })
  })
  await page.route(base + 'modes', route => route.fulfill({
    json: { default: 'local', mock: false, cloud: true },
    headers: { 'Access-Control-Allow-Origin': ui },
  }))
  await page.reload()
  await page.getByLabel('Рушій правопису').selectOption('lt')
  await modeButton(page).waitFor()
  await checkBudget(page, stable, status)
  assert.equal(usageRequests, 4)
  await chooseMode(page, 'Хмарний ШІ')
  await post(page, 'check/fast', () => editor.fill(sample))
  await translator(page).click()
  await page.getByLabel('Мова перекладу').selectOption('de')
  await stable('cloud typing and language change', 'check/fast')
  const send = page.getByRole('button', { name: 'Перекласти через Gemini' })
  const confirm = accept => page.once('dialog', async dialog => {
    assert.equal(dialog.type(), 'confirm')
    assert.match(dialog.message(), /Google Gemini/)
    if (accept) await dialog.accept()
    else await dialog.dismiss()
  })
  confirm(false)
  await send.click()
  await stable('declined consent')
  const translated = 'Kontrollierte Testantwort.'
  await page.route(base + 'translate', route => {
    const body = route.request().postDataJSON()
    assert.equal(body.cloud_consent, true)
    assert.equal(body.private, false)
    assert.equal(body.mode, 'cloud')
    return route.fulfill({
      headers: { 'Access-Control-Allow-Origin': ui },
      json: { mode: 'cloud', action: 'translate', processed_text: translated,
        status: 'ok', components: { translate: { source: 'cloud' } } },
    })
  })
  confirm(true)
  await post(page, 'translate', () => send.click())
  const output = page.getByPlaceholder("Тут з'явиться результат...")
  await stable('consented translation', 'translate')
  assert.equal(await output.inputValue(), translated)
  status.used++
  await modeButton(page).click()
  await page.getByText('Запити ШІ сьогодні — 3 із 8').waitFor()
  await page.keyboard.press('Escape')
  await page.getByTitle(sample, { exact: true }).click()
  await stable('cloud history without resubmission')
  assert.equal(await output.inputValue(), translated)
  await post(page, 'check/fast', () => analyzeMode(page).click())
  await page.route(base + 'check', async route => {
    const body = route.request().postDataJSON()
    assert.equal(body.cloud_consent, true)
    const response = await route.fetch()
    const data = await response.json()
    assert.equal(data.components.analysis.source, 'unavailable')
    for (const key of ['analysis', 'style', 'title']) {
      data.components[key] = { source: 'error', code: 'unavailable',
        message: 'Сервіс ШІ тимчасово недоступний (503). Спробуйте пізніше.' }
    }
    await route.fulfill({ response, json: data })
  })
  confirm(true)
  await post(page, 'check', () => checkButton(page).click())
  await page.getByText(/Частковий результат.*503/).waitFor()
  await page.locator('mark').first().waitFor()
  assert.equal(await page.getByText('B1', { exact: true }).count(), 0)
  await stable('cloud failure and real spelling', 'check/fast', 'check')
  await page.getByTitle(sample, { exact: true }).filter({ hasText: 'LanguageTool · Збій ШІ' }).waitFor()
  await snapshot(page, '06-provider-error')
  await chooseMode(page, 'Локальний режим', true)
  await page.getByText(/Частковий результат.*503/).waitFor({ state: 'hidden' })
  await page.locator('mark').first().waitFor()
  await stable('privacy after cloud error', 'check/fast')
  assert.equal(usageRequests, 7)
}

async function withoutJava(page, stable) {
  const editor = editorField(page)
  const fast = await post(page, 'check/fast', () => editor.fill(sample))
  assert.equal(fast.components.spellcheck.code, 'java_missing')
  assert.equal(fast.corrected_text, null)
  const notice = page.locator('main [role=status]').getByText(/не знайдено Java/)
  await notice.waitFor()
  await stable('no Java idle', 'check/fast')
  await page.getByRole('button', { name: 'Асистент: ВИМК' }).click()
  assert.ok(await checkButton(page).isEnabled())
  const result = await post(page, 'check', () => checkButton(page).click())
  assert.equal(result.status, 'partial')
  assert.equal(result.components.analysis.source, 'mock')
  await page.getByTitle(sample, { exact: true }).waitFor()
  assert.equal(await editor.inputValue(), sample)
  assert.equal(await page.getByText(/Помилок:|Помилок не знайдено/).count(), 0)
  await page.getByRole('button', { name: /Статистика тексту/ }).click()
  await snapshot(page, 'no-java-light')
  await page.getByTitle('Змінити тему').click()
  await page.locator('html.dark').waitFor()
  await snapshot(page, 'no-java-dark')
  await page.setViewportSize({ width: 390, height: 844 })
  await notice.scrollIntoViewIfNeeded()
  const box = await notice.boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= 391)
  await snapshot(page, 'no-java-narrow')
  await page.setViewportSize({ width: 1600, height: 1000 })
  for (const name of ['Word', 'PDF']) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name, exact: true }).click(),
    ])
    assert.equal(await download.failure(), null)
  }
  await stable('no Java analysis and export', 'check', 'report/word', 'report/pdf')
  // Isolate the UI response to recovery. The real JVM restart is tested in pytest.
  const clean = 'Я люблю українську мову.'
  await page.route(api + '/api/v1/check/fast', route => route.fulfill({ json: {
    mode: 'local', status: 'ok', components: { spellcheck: { source: 'local' } },
    corrected_text: clean, mistakes: [],
  } }), { times: 1 })
  await post(page, 'check/fast', () => editor.fill(clean))
  await notice.waitFor({ state: 'hidden' })
  await page.getByText(/Помилок: 0/).waitFor()
  await stable('recovered spelling UI', 'check/fast')
  await openFile(page, stable, 'sample.docx', 'Український текст. Ґґ Єє Іі Її')
  await notice.waitFor()
  await openFile(page, stable, 'sample.pdf', 'Sample PDF for import.')
  await page.getByRole('button', { name: 'Очистити', exact: true }).first().click()
  assert.equal(await editor.inputValue(), '')
  const before = await storage(page)
  await chooseMode(page, 'Демонстраційний режим', true)
  await post(page, 'check/fast', () => editor.fill('Приватний вигаданий текст.'))
  await post(page, 'translate', () => translator(page).click())
  await stable('no Java private translation', 'check/fast', 'translate')
  assert.deepEqual(await storage(page), before)
}

async function browserAndServer(page, stable, state) {
  const engine = page.getByLabel('Рушій правопису')
  const editor = editorField(page)
  const status = async () => (await (await page.request.get(api + '/api/v1/spellcheck/status')).json()).state
  assert.equal(await status(), state === 'disabled' ? 'disabled' : 'idle')
  assert.equal(await engine.inputValue(), 'browser')
  const text = 'Це помилкка. This is a speling mistake.'
  await editor.fill(text)
  await page.getByText(/Позначок: 2/).waitFor()
  assert.deepEqual(await page.locator('mark').allTextContents(), ['помилкка', 'speling'])
  await stable('browser only')
  assert.equal(await status(), state === 'disabled' ? 'disabled' : 'idle')
  const checked = await post(page, 'check/fast', () => engine.selectOption('lt'))
  if (state === 'ready') {
    assert.equal(checked.components.spellcheck.source, 'local')
    assert.equal(await status(), 'ready')
  } else {
    assert.equal(checked.components.spellcheck.code, state)
    await page.getByText(state === 'disabled' ? /Вимкнено/ : /не знайдено Java/).first().waitFor()
    await snapshot(page, 'p19-' + state + '-server')
  }
  await engine.selectOption('browser')
  await page.getByText(/Позначок: 2/).waitFor()
  assert.deepEqual(await page.locator('mark').allTextContents(), ['помилкка', 'speling'])
  await snapshot(page, 'p19-' + state + '-browser')
  await stable('browser after ' + state, 'check/fast')
  const translate = page.getByRole('button', { name: 'Переклад', exact: true })
  await translate.click()
  await stable('no implicit translation')
  await post(page, 'translate', () => page.getByRole('button', { name: 'Перекласти · демошаблон' }).click())
  await stable('explicit mock translation', 'translate')
}

async function main() {
  assert.equal(process.env.ALLOW_CLOUD_AI, 'false', 'Run python -m tests.browser')
  assert.ok(!process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY)
  const local = process.env.USE_MOCK_AI === 'false'
  if (!local) assert.equal(process.env.USE_MOCK_AI, 'true')
  const editorTest = process.env.P11_EDITOR === '1'
  const options = { channel: 'chrome', chromiumSandbox: true }
  const viewport = { width: 1600, height: 1000 }
  const browser = editorTest
    ? await chromium.launchPersistentContext('', { ...options, viewport })
    : await chromium.launch(options)
  try {
    console.log('Chrome', (editorTest ? browser.browser() : browser).version())
    const page = editorTest ? browser.pages()[0] : await browser.newPage({ viewport })
    const errors = []
    const stable = observeRequests(page)
    let modesRequests = 0
    page.on('request', request => {
      if (request.url() === api + '/api/v1/modes' && request.method() === 'GET') modesRequests++
    })
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() !== 'error') return
      if (local && message.location().url === api + '/api/v1/analyze/file' &&
          message.text().includes('400 (Bad Request)')) return
      errors.push(message.text())
    })
    page.setDefaultTimeout(15000)
    await page.route('**/*', route => {
      if ([ui, api].includes(new URL(route.request().url()).origin)) return route.continue()
      errors.push('Unexpected external request')
      return route.abort()
    })
    await signIn(page)
    if (process.env.P19_ENGINE) {
      await browserAndServer(page, stable, process.env.P19_ENGINE)
      assert.deepEqual(errors, [])
      return
    }
    await page.getByLabel('Рушій правопису').selectOption('lt')
    await modeButton(page).waitFor()
    assert.equal(modesRequests, 1)
    if (process.env.P18_NO_JAVA === '1') {
      await withoutJava(page, stable)
      assert.deepEqual(errors, [])
      return
    }
    if (editorTest) {
      await require('./editor.cjs')({ page, post, sample, stable })
      assert.deepEqual(errors, [])
      return
    }
    if (local) {
      await localWithoutKeys(page, stable)
      await cloudInterface(page, stable)
      assert.equal(modesRequests, 2)
      assert.deepEqual(errors, [], 'Browser errors: ' + errors.join(' | '))
      return
    }
    assert.equal(await modeButton(page).innerText(), 'Демонстраційний режим')
    await analyze(page, stable)
    assert.equal(await page.getByText('Аналіз · Демошаблон').count(), 1)
    await openFile(page, stable, 'sample.docx', 'Український текст. Ґґ Єє Іі Її')
    await openFile(page, stable, 'sample.docx', 'Український текст. Ґґ Єє Іі Її')
    await openFile(page, stable, 'second.docx', 'Інший документ для перевірки.')
    await openFile(page, stable, 'sample.pdf', 'Sample PDF for import.')
    await modes(page, stable)
    await lateResponses(page, stable)
    await transformedHistory(page, stable)
    const report = [
      'Помилкка текссті люблю',
      'Characters: ' + sample.length,
      'Words: ' + sample.split(' ').length,
      sample,
    ].join('\n')
    await openFile(page, stable, 'export.pdf', report)
    await privateAndHistory(page, stable)
    assert.equal(modesRequests, 2)
    assert.deepEqual(errors, [], 'Browser errors: ' + errors.join(' | '))
  } finally {
    await browser.close()
  }
}

main().catch(error => {
  console.error(error.stack)
  process.exitCode = 1
})
