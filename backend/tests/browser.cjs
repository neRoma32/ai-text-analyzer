// Запускається модулем tests.browser з тимчасової папки із синтетичними файлами.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const { chromium } = require('playwright-core')

const ui = 'http://127.0.0.1:5173'
const api = 'http://127.0.0.1:8000'
const sample = 'Це помилкка у текссті. Я люблю україньську мову.'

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

async function analyze(page) {
  const editor = page.getByPlaceholder('Введіть текст...')
  const fast = await post(page, 'check/fast', () => editor.fill(sample))
  const typo = fast.mistakes.find(m => sample.slice(m.offset, m.offset + m.length) === 'помилкка')
  assert.ok(typo.suggestions.length)
  await page.locator('mark').filter({ hasText: 'помилкка' }).hover()
  await page.getByRole('button', { name: typo.suggestions[0], exact: true }).waitFor()
  await page.mouse.move(0, 0)
  console.log('Fast check and suggestion OK')

  await page.getByRole('button', { name: 'Асистент: ВИМК' }).click()
  const data = await post(page, 'check', () =>
    page.getByRole('button', { name: 'Перевірити текст' }).click())
  assert.match(data.result.style_improved, /стилістично оптимізовано/)
  for (const value of Object.values(data.ai_analysis)) {
    await page.getByText(value, { exact: true }).first().waitFor()
  }
  const history = page.getByTitle(sample, { exact: true })
  await history.waitFor()
  await editor.fill('')
  // Після відновлення тексту перевірка запускається знову із затримкою.
  await post(page, 'check/fast', () => history.click())
  assert.equal(await editor.inputValue(), sample)
  await page.locator('mark').filter({ hasText: 'помилкка' }).waitFor()
  const result = await post(page, 'describe', () =>
    page.getByRole('button', { name: 'Короткий опис' }).click())
  assert.match(result.processed_text, /^Цей текст присвячений/)
  await page.getByText(result.processed_text, { exact: true }).waitFor()
  await capture(page, 'editor')
  console.log('Analysis, history and mock description OK')
}

async function openFile(page, extension, text) {
  const name = 'sample.' + extension
  const data = await post(page, 'analyze/file', async () => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Файл', exact: true }).click(),
    ])
    await chooser.setFiles(name)
  })
  assert.equal(data.filename, name)
  assert.equal(data.original_text, text)
  if (extension === 'docx') {
    await page.locator('.docx-render-container').getByText(text).waitFor()
  } else {
    await page.waitForFunction(() => {
      const canvas = document.querySelector('canvas')
      return canvas && canvas.width > 0 && getComputedStyle(canvas).opacity === '1'
    })
    const worker = page.workers().find(w => new URL(w.url()).pathname.includes('pdf.worker'))
    assert.ok(worker, 'PDF.js worker did not start')
    assert.equal(new URL(worker.url()).origin, ui)
    // У тестовому PDF є один рядок на білій сторінці. Порожній canvas не пройде.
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
    await capture(page, 'pdf')
  }
  await page.getByRole('button', { name: 'Текст', exact: true }).click()
  assert.equal(await page.getByPlaceholder('Введіть текст...').inputValue(), text)
  console.log(name, 'preview and text OK')
}

async function main() {
  assert.equal(process.env.USE_MOCK_AI, 'true', 'Run python -m tests.browser')
  const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
  try {
    console.log('Chrome', browser.version())
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
    const errors = []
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
    await analyze(page)
    await openFile(page, 'docx', 'Український текст. Ґґ Єє Іі Її')
    await openFile(page, 'pdf', 'Sample PDF for import.')
    assert.deepEqual(errors, [], 'Browser errors: ' + errors.join(' | '))
  } finally {
    await browser.close()
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
