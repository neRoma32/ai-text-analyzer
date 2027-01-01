# Залежності й сумісність

## P19 · Орфографія у браузері

Єдина додана залежність — [@farscrl/hunspell-wasm 1.0.1](https://github.com/farscrl/hunspell-wasm/tree/63f4605a9185b9fa211910eea68510dea8095d4c), точна версія в package.json і package-lock.json. Потрібен Node.js 24+. Emscripten 6.0.6 вже використано автором для складання Hunspell 1.7.3. SDK і Docker для запуску не потрібні. Vite будує модульний Worker, який динамічно імпортує браузерний варіант із WASM. [Причини вибору](SPELLCHECK_RESEARCH.md) та [умови поширення, SHA-256](SPELLCHECK_LICENSES.md).

Без npm-пакетів словників. Файли uk_UA 6.8.6 та en_US 2026.02.25 лежать у [public/spell](../frontend/public/spell). Зберігати точні байти без конвертації CRLF, включно з README_en_US.txt. При оновленні повторно перевірити ліцензії, джерела, актуальність і контрольні суми архівів та кожного файла. Оновити NOTICE.txt і [маніфест](../frontend/src/spelling/language.js), повторити [перевірки](TESTING.md#p19). При заміні обгортки перевірити також підмодуль, фактичний WASM і рецепт. Для браузера потрібні Worker, WebAssembly, crypto.randomUUID та crypto.subtle. Розміщувати збірку від кореня свого origin разом із /spell/ і ресурсами Worker. Для обмежувальної CSP окремо перевірити завантаження Worker та виконання WASM у DEP01.

## P18 · Локальний рушій за потреби

Версії залежностей не змінено. [Java 17+ і LanguageTool 6.8](../README.md#java-і-languagetool) потрібні тільки для перевірки uk-UA. Запуск та обмін через канал забезпечує стандартна бібліотека Python. На Windows група процесів Job Object охоплює працівника Python і його JVM. Інтеграційні тести спостерігають за процесами через наявний psutil 7.2.2.

[Адаптер](../backend/app/services/spell_worker.py) спирається на внутрішні методи запуску й стану сервера та HTTP-сесію language-tool-python 4.0.0. Він обмежує запуск однією спробою та вимикає проксі й перенаправлення для перевірки тексту. При оновленні бібліотеки повторити [P18](TESTING.md#p18) і [P11](TESTING.md#p11), зокрема перевірити помилки запуску, Unicode та відсутність залишкових JVM.

<a id="p11"></a>

## P11 · Позиції LanguageTool

Нових пакетів немає. У локальній парі LanguageTool 6.8 та language-tool-python 4.0.0 `Match.offset` уже враховує не-BMP символи перед збігом, а `Match.error_length` зберігає довжину Java у UTF-16. Після оновлення перевірте цей контракт через [синтетичний збіг із символом усередині](../backend/tests/test_api.py), [реальну інтеграцію](../backend/tests/test_languagetool.py) і [браузерний сценарій](TESTING.md#p11). Якщо бібліотека почне перераховувати також довжину, слід прибрати її повторний перерахунок у сервісі правопису.

## P09 · Приймання та розбір документів

Версії P08 збережено. У [прийманні multipart](../backend/app/services/document_upload.py) використано Starlette 1.11.2 і python-multipart 0.0.37. У цій версії `max_part_size` обмежує звичайні поля. Для файла лічильник у callback перевіряє байти до запису. При оновленнях звірити `_current_part`, `_files_to_close_on_error`, поріг `spool_max_size` і повторити [перевірки меж та переривань](TESTING.md#p09). Парсер запускається поточним інтерпретатором через subprocess. Використано наявні python-docx, pypdf та стандартні zipfile і zlib.

<a id="p08"></a>

## P08 · Google Gen AI SDK

29.12.2026 · Попередня підготовка · [Перевірки P08](PROJECT_STATUS.md#p08) · [Налаштування та офіційні джерела](AI_CONFIGURATION.md)

Перевірено [метадані PyPI](https://pypi.org/pypi/google-genai/3.12.0/json) і встановлено стабільний [google-genai 3.12.0](https://pypi.org/project/google-genai/3.12.0/) від 18.12.2026 для Python ≥3.11. На Windows x64 залишено CPython 3.14.7. Прямі вимоги й точні версії див. у [requirements.txt](../backend/requirements.txt), [requirements-lock.txt](../backend/requirements-lock.txt) і [requirements-test.txt](../backend/requirements-test.txt).

| Зміна | Пакети |
|---|---|
| Прямі | Заміна google-generativeai 0.8.6 на google-genai 3.12.0. Додано httpx2 2.18.2, бо сервер сам розширює асинхронний транспорт SDK та обробляє тайм-аути. |
| Перенесено з тестів | httpx2, httpcore2 2.18.2 і truststore 0.10.5 збережено у версіях P03. |
| Нові транзитивні пакети SDK | distro 1.9.0, sniffio 1.3.1, tenacity 9.1.4, websockets 17.4. SQLite входить до Python. |
| Більше не потрібні | google-ai-generativelanguage, google-api-core, google-api-python-client, google-auth-httplib2, googleapis-common-protos, grpcio, grpcio-status, httplib2, proto-plus, protobuf, pyparsing, uritemplate. Google Auth 2.63.7 залишається залежністю нового SDK. |

Для розрахунку дерева pip використав прямі вимоги та обмеження на наявні версії P07, окрім замінюваного SDK. Отримано 12 прямих і 32 транзитивні пакети. Збережено 36 версій старого runtime і три з тестового набору. Кількість без pip змінилася з 49 до 44 для запуску та з 58 до 50 для тестів. Інших оновлень не було. Чисте встановлення не потребує жодної версії grpcio, обмеження Windows для старого дерева описано у [P02](PROJECT_STATUS.md#p02).

У двох ізольованих середовищах і повторно в робочих `.venv` та `.venv-test` встановлено зафіксовані пакети з одного локального набору wheel без мережі через `--no-index --find-links`. Звірено повні списки пакетів, імпорти й `pip check`. Версії фіксовані для перевіреної платформи, хеші архівів не закріплено.

Перед оновленням робочих середовищ обидва попередні каталоги перенесено до `.local-backups/p08-before-25a582e/`. Для відновлення зупиніть Backend і тести, відкладіть нові середовища окремо й поверніть обидва каталоги до `backend` разом із сумісним кодом `25a582e`. Копії попередніх етапів залишено. Середовища, файли бюджету та локальні матеріали тестів ігноруються Git.

<a id="p06"></a>

## P06 · Український PDF

28.12.2026 · Попередня підготовка · [Результати P06](PROJECT_STATUS.md#p06)

У [lock-файлі](../backend/requirements-lock.txt) збережено 46 попередніх версій, включно з grpcio 1.85.5. Замість fpdf 1.7.2 встановлено [fpdf2 2.9.0](https://pypi.org/project/fpdf2/2.9.0/) і дві його обов’язкові залежності, fonttools 4.69.1 для шрифтів та Pillow 13.0.0 для роботи із зображеннями. Всього 49 пакетів для запуску й 58 із тестовими інструментами без pip. Тести успадковують оновлений lock-файл через `-r requirements-lock.txt`.

Обидва дистрибутиви PDF надають модуль `fpdf`. Встановлення поверх старого середовища може змішати файли. Підготуйте чисті середовища за [README](../README.md) і [TESTING](TESTING.md). Після перевірки в окремому середовищі створено нові `.venv` і `.venv-test` на CPython 3.14.7 для Windows x64 з того самого набору wheel. Перевірено власника модуля, склад каталогу, відповідність версій і `pip check`. Резервні копії обох попередніх середовищ збережено локально у `.local-backups/p06-before-b6530e0/`. Для відновлення зупиніть процеси, відкладіть нові середовища окремо й поверніть резервні копії на початкові шляхи в `backend` разом із сумісним кодом `b6530e0`.

### Noto Sans 2.008

Джерело — [офіційна ревізія Noto Fonts](https://github.com/notofonts/noto-fonts/tree/ffebf8c1ee449e544955a7e813c54f9b73848eac/hinted/ttf/NotoSans). Додано тільки два незмінені TTF у [backend/app/fonts/NotoSans](../backend/app/fonts/NotoSans). Версію, накреслення, наявність усіх 33 українських літер в обох регістрах, апострофів, лапок, тире й цифр перевірено через fontTools. Обидва файли мають `fsType = 0`.

| Файл | SHA-256 оригіналу |
|---|---|
| NotoSans-Regular.ttf | `b85c38ecea8a7cfb39c24e395a4007474fa5a4fc864f6ee33309eb4948d232d5` |
| NotoSans-Bold.ttf | `c976e4b1b99edc88775377fcc21692ca4bfa46b6d6ca6522bfda505b28ff9d6a` |

Copyright 2015-2021 Google LLC. All Rights Reserved. Повідомлення збережено в метаданих TTF. Copyright 2018 The Noto Project Authors (github.com/googlei18n/noto-fonts). [Ліцензія з репозиторію шрифту](../backend/app/fonts/NotoSans/LICENSE) зберігається поруч із файлами. [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/) дозволяє поширювати шрифти із застосунком зі збереженням авторських повідомлень і ліцензії та вбудовувати їх у PDF. Шрифти залишаються під OFL, окремий продаж самих шрифтів заборонено. Документи, створені з ними, не зобов’язані мати цю ліцензію.

## P04 · Аудит залежностей і сумісність

28.12.2026 · Попередня підготовка до офіційної практики · [Вихідний стан і результати для P10](PROJECT_STATUS.md#p04)

## Перевірки за групами

За основу взято `5b7d53d`. У PowerShell на Windows 11 x64 використано Node.js 24.19.0, npm 11.17.0, Python 3.14.7 та pip 26.2.1. Початкові `npm.cmd audit` і `npm.cmd audit --omit=dev` повторно дали 21 і 6 знахідок відповідно. У таблиці наведено кількість пакетів за рівнями **critical / high / moderate / low**, у дужках загальну кількість. Розміри в кБ наведено до gzip.

| Стан | Повний аудит | Без dev | Пакетів після ci | JS | PDF worker |
|---|---|---|---:|---:|---:|
| Вихідний | 2 / 11 / 7 / 1 (21) | 0 / 5 / 1 / 0 (6) | 242 | 977,69 | 1232,30 |
| 1. Інструменти | 0 / 5 / 1 / 0 (6) | 0 / 5 / 1 / 0 (6) | 249 | 971,58 | 1232,30 |
| 2. Перегляд PDF | 0 / 4 / 1 / 0 (5) | 0 / 4 / 1 / 0 (5) | 249 | 1006,75 | 1271,91 |
| 3. HTTP і маршрути, також фінальний стан | 0 / 0 / 0 / 0 (0) | 0 / 0 / 0 / 0 (0) | 250 | 1031,03 | 1271,91 |

Кожну групу перевірено в окремій від робочого каталогу копії Frontend. Після перегляду змін маніфестів для кожного рядка пройшли `npm.cmd ci`, `npm.cmd run build`, `npm.cmd ls --all`, звірка встановлених версій із lock-файлом, `pip check` в обох середовищах, повний pytest і [браузерний сценарій](TESTING.md) у dev та preview. У кожному прогоні pytest отримано 40 passed, 1 xfailed (P06), без пропусків і нових збоїв. Усі три групи повторно перевірено разом у робочій папці.

1. **Інструменти.** Vite і Tailwind використовують PostCSS, а Autoprefixer і Babel мають спільний Browserslist. Разом з ними оновлено [ESLint](https://github.com/eslint/eslint/releases/tag/v10.17.0) та його дерево, зокрема cross-spawn. Виправлений Vite 8.1.7 з Rolldown 1.1.8 не зібрав проєкт через блокування нативного модуля політикою Windows. Обрано [Vite 8.2.6](https://github.com/vitejs/vite/releases/tag/v8.2.6) з Rolldown 1.2.19. Політики захисту залишено без змін.
2. **PDF.js.** Для встановленої гілки 5.7 виправлення потребувало переходу на 6.x. Взято стабільний [реліз 6.5.438](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438). У [DocumentViewer](../frontend/src/components/editor/DocumentViewer.jsx) API і `pdf.worker.min.mjs?url` вже імпортуються з одного пакета. Збережено наявні виклики та локальний worker.
3. **HTTP і маршрути.** Решту знахідок усунули [Axios 1.23.0](https://github.com/axios/axios/releases/tag/v1.23.0) і [React Router 7.18.8](https://github.com/remix-run/react-router/releases/tag/react-router%407.18.8) у поточних основних гілках. Перевірено запити, передавання файлів і навігацію SPA. Окремі прямі залежності для транзитивних пакетів і `overrides` не знадобилися.

## Які пакети потрапили у звіт npm

У таблицях вказано рівень пакета за початковим аудитом. Пакет міг мати кілька повідомлень або успадкувати проблему від залежності. Посилання ведуть на ключові повідомлення. У колонці версій наведено фактичну версію до змін, виправлену межу відповідної гілки та встановлену версію. Для батьківських пакетів позначено джерело проблеми. Шлях показує один із ланцюжків у вихідному дереві.

### Залежності застосунку

| Пакет і шлях | Рівень | До → межа → після | Значення для проєкту |
|---|---|---|---|
| [pdfjs-dist](https://github.com/advisories/GHSA-hq66-cqwq-w95j), прямий | high | 5.7.284 → 6.2.108 → 6.5.438 | Відкриття стороннього PDF могло призвести до виконання JavaScript. Переглядач використовується безпосередньо. |
| [axios](https://github.com/advisories/GHSA-26pv-57r2-4g6r), прямий | high | 1.16.0 → 1.22.0 → 1.23.0 | Запити та імпорт документів. Фіксована адреса API знижує ризик підміни адреси, є й [інші повідомлення](https://github.com/advisories/GHSA-6746-99mh-37fc). |
| axios → [follow-redirects](https://github.com/advisories/GHSA-mrwp-f3q8-3g9p) | high | 1.16.0 → 1.16.2 → 1.16.3 | Передавання чутливих заголовків при перенаправленні у Node.js. У браузері інший адаптер. |
| axios → [form-data](https://github.com/advisories/GHSA-hmw2-7cc7-3qxx) | high | 4.0.5 → 4.0.6 → 4.0.7 | Формування multipart у Node.js. Клієнт використовує браузерний FormData. |
| react-router-dom, прямий | moderate | 7.15.1 → через react-router → 7.18.8 | Оновлено разом із маршрутизатором у межах 7.x. |
| react-router-dom → [react-router](https://github.com/advisories/GHSA-2rq8-3rm6-2w8f) | high | 7.15.1 → 7.18.5 → 7.18.8 | Серверний рендеринг і [десеріалізація даних](https://github.com/advisories/GHSA-qhgm-jj2j-75wj) мають меншу релевантність для BrowserRouter без SSR. |

### Інструменти розробки

| Пакет і шлях | Рівень | До → межа → після | Значення для проєкту |
|---|---|---|---|
| [vite](https://github.com/advisories/GHSA-p4f5-76q4-ffq7), прямий | critical | 8.0.10 → 8.2.5 у 8.2.x → 8.2.6 | Ризик виконання коду через доступний з мережі dev-сервер. Важливо через `host: true`, для запуску явно вказуємо loopback. |
| eslint → [cross-spawn](https://github.com/advisories/GHSA-w3gc-668g-rf8f) | critical | 7.0.6 → 7.1.1 → 7.1.2 | Запуск команд у Windows, зокрема [пакетних файлів](https://github.com/advisories/GHSA-ghv9-86vm-4v8m). Використовується локальний інструментарій. |
| eslint, прямий | moderate | 10.3.0 → через minimatch → 10.17.0 | Потрібна сумісна гілка обробки шаблонів файлів. |
| eslint → @eslint/config-array | moderate | 0.23.5 → через minimatch → 0.23.7 | Зіставлення правил ESLint з файлами. |
| eslint → [minimatch](https://github.com/advisories/GHSA-c859-jr93-m5j4) | moderate | 10.2.5 → 11.0.8 → 11.0.28 | Некоректний відбір файлів за шаблонами. |
| eslint → minimatch → [brace-expansion](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr) | high | 5.0.5 → 5.0.12 → 5.1.6 | Високе навантаження на CPU при розгортанні складних шаблонів. |
| eslint-plugin-react-hooks → [@babel/core](https://github.com/advisories/GHSA-4x5r-pxfx-6jf8) | low | 7.29.0 → 7.29.1 → 7.29.21 | Читання локальних файлів через коментарі до карт коду. |
| eslint-plugin-react-hooks → @babel/core → [semver](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) | moderate | 6.3.1 → 6.3.2 → 6.3.2 | Дорога обробка діапазонів версій в інструментах. |
| eslint-plugin-react-hooks → [zod](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) | high | 4.4.2 → 4.6.6 → 4.6.7 | Витрати пам’яті під час перевірки великих колекцій. Дані редактора цим шляхом не передаються. |
| [postcss](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp), прямий | high | 8.5.14 → 8.5.23 → 8.5.35 | Доступ до локальних карт коду під час обробки CSS. Обрано [оновлення 8.x](https://github.com/postcss/postcss/releases/tag/8.5.35). |
| postcss → [nanoid](https://github.com/advisories/GHSA-2v37-7h3g-55p8) | high | 3.3.12 → 3.3.18 → 3.3.20 | Зависання генератора за окремих параметрів. Власного виклику з параметрами користувача немає. |
| postcss → [source-map-js](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) | high | 1.2.1 → 1.2.2 → 1.3.0 | Зависання на некоректних картах коду під час збірки. |
| tailwindcss → [postcss-selector-parser](https://github.com/advisories/GHSA-67xj-gfww-g738) | moderate | 6.1.2 → 6.1.6 → 6.1.6 | Витрати CPU під час читання складних CSS-селекторів. |
| autoprefixer → [browserslist](https://github.com/advisories/GHSA-73wf-gq98-2v4g) | high | 4.28.2 → 4.28.7 → 4.30.0 | Помилки обробки сторонньої статистики браузерів при збірці. |
| autoprefixer → browserslist → [baseline-browser-mapping](https://github.com/advisories/GHSA-w5vr-8v7q-w6rv) | moderate | 2.10.25 → 2.11.0 → 2.11.46 | Аварійне завершення інструментів на некоректному вводі. |

## Сумісність і залишкові обмеження

- У [маніфесті](../frontend/package.json) змінено шість діапазонів версій. У [lock-файлі](../frontend/package-lock.json) 292 записи пакетів, зокрема альтернативи для інших платформ. Опційний Rolldown WASM вимагає `@emnapi/core` і `@emnapi/runtime` 2.0.0-beta.2. Обидва записи наявні. Windows використовувала нативний модуль, виконання WASM не перевіряли. Встановлення залишилося стандартним, без змін маніфестів і конфліктів peer-залежностей.
- На синтетичному PDF обидві збірки містять однакову версію API та worker у межах кожного прогону. У фіналі це 6.5.438. У dev та preview Chrome запустив локальний worker, показав 403 темні пікселі на сторінці 595×841, а редактор отримав точний текст. Знімки PDF збіглися побайтово. Перевірено також DOCX, вхід і реєстрацію, навігацію, обидві перевірки тексту, підказку, історію й результати mock. Нових помилок консолі не виявлено.
- Після очікування повторної перевірки з історії на знімках редактора 1344×936 при вікні 1600×1000 різнилися три пікселі піктограми на один рівень кольору. Обидва варіанти були і до, і після оновлень. CSS ідентичний (33,48 кБ). JS виріс на 5,5%, worker на 3,2%. Залишилося попередження про фрагмент понад 500 кБ. Попередження про застарілі дані Browserslist зникло. ESLint до й після показав 15 помилок і 2 попередження (P05).
- `npm.cmd outdated` показав 18 → 13 прямих пакетів з доступними оновленнями. Нуль знахідок обох аудитів стосується відомих проблем на дату перевірки. React 19.2.5 і Tailwind CSS 3.4.19 залишено. [Перехід на Tailwind 4](https://tailwindcss.com/docs/upgrade-guide) змінює інтеграцію PostCSS, конфігурацію й вимоги до браузерів. Він потребує окремого порівняння стилів і не потрібен для усунення цих знахідок.

## Python

`python -m pip list --outdated` показав 11 пакетів у `.venv` і 13 у `.venv-test`, включно з pip. Для цих 13 установлених версій [PyPI JSON API](https://docs.pypi.org/api/json/#get-a-release) не повернув активних повідомлень про вразливості. Це обмежена перевірка перелічених версій. `pip check` перевіряє сумісність вимог, а наявність новішого релізу сама по собі не підтверджує вразливості.

| Група | Установлено → доступно | Рішення |
|---|---|---|
| Спільні | fastapi 0.168.5 → 0.169.1, annotated-types 0.8.0 → 0.9.0, python-dotenv 1.2.4 → 1.2.5, pip 26.2.1 → 26.3.1 | Збережено перевірені середовища P02 і P03. |
| Google і протоколи | google-ai-generativelanguage 0.6.15 → 0.12.1, google-api-core 2.25.2 → 2.46.2, googleapis-common-protos 1.75.0 → 1.76.0, proto-plus 1.28.2 → 1.29.0, protobuf 5.29.6 → 7.37.1 | Розглядати сумісність разом із заміною непідтримуваного SDK у P08. |
| gRPC | grpcio 1.85.5 → 1.86.1, grpcio-status 1.71.2 → 1.86.1 | Збережено grpcio 1.85.5 з огляду на [результати P02](PROJECT_STATUS.md#p02). |
| Лише тести | httpcore2 та httpx2 2.18.2 → 2.18.3 | Чинний TestClient пройшов тести. Змін тестового середовища не потрібно. |
