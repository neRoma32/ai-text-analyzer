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
  await page.locator('mark').filter({ hasText: 'помилкка' }).hover()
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
    page.getByRole('button', { name: 'Короткий опис' }).click())
  assert.match(result.processed_text, /^Цей текст присвячений/)
  await page.getByText(result.processed_text, { exact: true }).waitFor()
  await stable('description', 'describe')
  await capture(page, 'editor')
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
    await page.locator('.docx-render-container').getByText(text).waitFor()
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

  await post(page, 'check/fast', () => input.setInputFiles({
    name: 'local.txt', mimeType: 'text/plain', buffer: Buffer.from(clean),
  }))
  await stable('local TXT', 'check/fast')
  assert.equal(await editor.inputValue(), clean)
  assert.equal(await page.getByRole('button', { name: 'Документ', exact: true }).count(), 0)
}

async function transformedHistory(page, stable) {
  const editor = page.getByPlaceholder('Введіть текст...')
  const description = await post(page, 'describe', () =>
    page.getByRole('button', { name: 'Короткий опис' }).click())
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

async function main() {
  assert.equal(process.env.USE_MOCK_AI, 'true', 'Run python -m tests.browser')
  const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
  try {
    console.log('Chrome', browser.version())
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
    const errors = []
    const stable = observeRequests(page)
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() !== 'error') return
      const source = message.location().url
      // Зовнішній CSS Google Fonts навмисно блокується через page.route.
      if (source.startsWith('https://fonts.googleapis.com/') && message.text().includes('net::ERR_FAILED')) return
      errors.push(message.text())
    })
    page.setDefaultTimeout(15000)
    await page.route('**/*', route =>
      [ui, api].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort())
    await signIn(page)
    await analyze(page, stable)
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
    assert.deepEqual(errors, [], 'Browser errors: ' + errors.join(' | '))
  } finally {
    await browser.close()
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
