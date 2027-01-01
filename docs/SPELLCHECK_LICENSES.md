# P19 · Попередня перевірка для DEP01

01.01.2027. Технічне обґрунтування складу локальної поставки. Остаточний юридичний висновок і дозвіл на публічну експлуатацію не надаються. [Повні тексти ліцензій, авторство, доступ до джерел](../frontend/public/spell/NOTICE.txt) входять до Git і збірки як /spell/NOTICE.txt. Зберігати цей файл і [README англійського словника](../frontend/public/spell/README_en_US.txt) разом із ресурсами.

## Як перевірено походження

Звірено latest у npm та GitHub Releases, тег обгортки, gitlink підмодуля, Dockerfile, build.sh, Makefile.am бібліотеки, заголовки коду та файли ліцензій. Перевірено SHA-512 tarball за npm, збіг файлів стенда з архівом, SHA-256 ZIP за GitHub і кожного розпакованого файла. Під час створення модуля перехоплено байти WebAssembly.instantiate, перевірено хеш і назви Hunspell_* та emscripten_resize_heap. Точний склад після оптимізації по кожному об’єктному файлу без карти лінкування невідомий. Власну побітову перезбірку не проводили. Для стандартних бібліотек додаємо повідомлення із запасом.

- [npm 1.0.1](https://registry.npmjs.org/@farscrl/hunspell-wasm/1.0.1) та [джерела far ScRL](https://github.com/farscrl/hunspell-wasm/tree/63f4605a9185b9fa211910eea68510dea8095d4c). MIT для JS і рецепта, © 2026 far ScRL. Дозволено змінювати, збирати, поширювати й продавати зі збереженням повідомлення та дозволу. Публікація змін у JS не обов’язкова. Немає залежностей npm під час виконання. У Git лише посилання та integrity у lock-файлі.
- [Рецепт](https://github.com/farscrl/hunspell-wasm/tree/63f4605a9185b9fa211910eea68510dea8095d4c/native) лінкує статичну бібліотеку src/hunspell без NLS через em++ -O2 SINGLE_FILE. Браузер отримує JS із вбудованим WASM. [Ядро 1.7.3](https://github.com/hunspell/hunspell/tree/c5f98152a274e25b5107101104bef632b83a0cc9) відрізняється від [останнього релізу 1.7.6](https://github.com/hunspell/hunspell/releases/tag/v1.7.6). Зберігаємо перевірений варіант. Повторно оцінити оновлення перед розгортанням. Підмодуль у [дереві](https://api.github.com/repos/farscrl/hunspell-wasm/git/trees/63f4605a9185b9fa211910eea68510dea8095d4c?recursive=1) і HUNSPELL_VERSION збігаються за версією.
- [Hunspell](https://github.com/hunspell/hunspell/blob/v1.7.3/license.hunspell) © 2002–2022 Németh László та учасники. Є вибір MPL 1.1, GPL 2+ або LGPL 2.1+. Для цього поширення обрано MPL 1.1. Ядро без наших змін. У повідомленні є прямий ZIP вихідного коду й точна ревізія скриптів. MySpell © 2002 Kevin B. Hendricks та учасники має також [умови BSD з вимогою маркувати зміни](https://github.com/hunspell/hunspell/blob/v1.7.3/license.myspell). Hunspell позначено як похідний. У [phonet.cxx](https://github.com/hunspell/hunspell/blob/v1.7.3/src/hunspell/phonet.cxx) Bjoern Jacke зафіксував потрійну ліцензію для Hunspell 26.07.2007.
- [Emscripten 6.0.6](https://github.com/emscripten-core/emscripten/blob/6.0.6/LICENSE) © 2010–2014 Emscripten authors, MIT або NCSA, обираємо MIT. Для коду шляхів Node збережено MIT Joyent та учасників. [Системні бібліотеки](https://github.com/emscripten-core/emscripten/tree/6.0.6/system/lib) за типовим рецептом включають libc на основі musl (Rich Felker та учасники, MIT та окремі дозволи, включено повідомлення qsort), dlmalloc Doug Lea (public domain, CC0), libc++, libc++abi і compiler-rt (Apache 2.0 з LLVM exceptions, тексти всіх трьох включено). Зміни, комерційне використання і поширення дозволено за відповідними повідомленнями. Для змінених файлів Apache зберігати позначення змін та атрибуцію, враховувати виняток для вставлених компілятором фрагментів. Вимоги відкрити застосунок через ці бібліотеки не виявлено. Docker, Autotools і Node-варіант модуля не постачаються браузеру.
- [Стандартний uk_UA 6.8.6](https://github.com/brown-uk/dict_uk/releases/tag/v6.8.6) © 2026 Andriy Rysin, Vasyl Starko, BrUK team. ZIP містить тільки .aff і .dic. [README дистрибутива цього тегу](https://github.com/brown-uk/dict_uk/blob/v6.8.6/distr/hunspell/README.md) називає обидва файли й MPL 1.1. [Основний README](https://github.com/brown-uk/dict_uk/blob/v6.8.6/README.md#license) явно відокремлює похідні проєкти. Постачаємо готові відкриті текстові файли без змін з повідомленням поруч. Не включаємо вихідні дані ВЕСУМ ([CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode), атрибуція, некомерційність і поширення адаптацій на тих самих умовах) або програми генератора (GPL 3+, окремі обов’язки щодо коду при поширенні). Самостійне генерування з цих даних потребує окремої перевірки. Версія у бібліографічному прикладі ВЕСУМ відрізняється від версії ZIP.
- [en_US 2026.02.25](https://github.com/en-wl/wordlist/releases/tag/rel-2026.02.25), 7e99eda, звичайний SCOWL 60. Для .dic дозвіл Kevin Atkinson © 2000–2026 охоплює створені списки, копіювання, зміни, розповсюдження та продаж із повідомленням у копіях і документації. Не надає доступу до сирих даних COCA. Збережено всі подяки та згадку Benjamin Titze. Для .aff діють умови Geoff Kuenning © 1993. Модифікація Ispell зроблена авторами дистрибутива. Зберігати повідомлення, перелік умов і відмову від гарантій, маркувати зміни, не використовувати ім’я для реклами без дозволу. Окремого обов’язку публікувати код генератора немає.
- Старі пакети стенда [dictionary-uk 4.0.0](https://registry.npmjs.org/dictionary-uk/4.0.0) (GPL-3.0 у package.json) і [dictionary-en 4.0.0](https://registry.npmjs.org/dictionary-en/4.0.0) (MIT AND BSD) не входять до поставки. Їхні метадані не визначають умов прямих ZIP.

## Межі дозволеного використання

Для приватного запуску не потрібне зовнішнє поширення. У GitHub та при передаванні браузеру зберігаємо джерела й повідомлення з кожною копією. Для [MPL 1.1, §§ 3.1–3.7](https://www.mozilla.org/en-US/MPL/1.1/) не обмежувати права на охоплені файли, включати текст ліцензії та повідомлення Exhibit A, надавати доступ до вихідних матеріалів. Власні зміни охоплених файлів документувати з датою і надавати під MPL. Для електронного розповсюдження змін забезпечити доступність щонайменше 12 місяців від першої або 6 місяців після наступної версії за §3.2, навіть при сторонньому хостингу. Перед випуском перевірити всі адреси або розмістити власну копію джерел. Для незмінених компонентів посилання зафіксовано за комітом, словники надаються безпосередньо.

Явної заборони комерційного використання саме цієї поставки за вибраними умовами не знайдено. Перед комерційним запуском окремо перевірити ланцюжок прав ВЕСУМ, актуальний бінарний склад, джерела та весь продукт у DEP01. Будь-яка заміна збірки або даних потребує нового зіставлення. Це не аудит LanguageTool, шрифтів, хостингу чи решти застосунку.

## Контрольні суми SHA-256

```text
7007c6861a407196628b24ff530b0054d6381f4bad4f44a65c27eae403aea329  hunspell-wasm-1.0.1.tgz
e203bf93db1f4d5515e79b197d41dfe2895493481060af2393ad5b37b67ed5da  wrapper source ZIP 63f4605
b1171a62d53e702c3c0ae55ae65c104b101615206c1c37495794f981037c4708  hunspell source ZIP c5f9815
be6d8bfb4b38a024cb2f512ee6400ee191cb9271ab9d0535db47290a18cdc200  dist/index.mjs
70a61ee99f1d979c671896290b8d3108874383be34307d813b45beab7dd669d1  dist/lib/hunspell.web.mjs
8310fda4410071e0703e6967d07531ee5ab4d723c7feed91c6ea6deb77154a47  embedded wasm
043ae50d3a30beda0d4aa67562fdbee576e2f862eb6120357c1e5ae5ed3d5e9e  hunspell-uk_UA_6.8.6.zip
c5b8cfac769087dce500d26480bbbf4ff9f3375e6af8849c17001c20b5d5e3b7  uk_UA.aff
101d91b32bc514b5aeb39f8ebbdb41121924f09819f7fe6eb4741365f147b9d8  uk_UA.dic
ac8e73310e951d88c52c2cf2ba54ceaca34f8486a81630ac8a75dc5f931179f9  hunspell-en_US-2026.02.25.zip
ab012ae86ce4b46b60db5b150869288de9c4a87bc747911764e582125b1b961e  en_US.dic
526e1dc32d1c0e8806dd72809c017b5546f2104b08b9424a4c47311aca526cca  en_US.aff
d63c711523fc9504fb71e1278489c6d7bb8cafcba75158c107cd17844955470f  README_en_US.txt
```

Додаткові SHA-256 первинних файлів [Emscripten 6.0.6](https://github.com/emscripten-core/emscripten/tree/6.0.6) для перевірки повідомлень і рецепта. У NOTICE.txt об’єднано тексти ліцензій без кінцевих пробілів.

```text
620a78084fc7ca97c0b5dea9abf891f3ffcadfdbf305276f099c9c4e12fc1d86  LICENSE
b870108ec5e7790e9f9919064f1b9421d62d5f9b0e6c230c6adf7ea2da62e97b  system/lib/libc/musl/COPYRIGHT
539dd7aed86e8a4f12cbdd0e6c50c189c7d74847e4fecc64ce2c6ee3a01da38b  system/lib/libcxx/LICENSE.TXT
e2b35be49f7284a45b7baca8fc7b3ab7440e7902392b2528a457816b5bb2a15c  system/lib/libcxxabi/LICENSE.TXT
1a8f1058753f1ba890de984e48f0242a3a5c29a6a8f2ed9fd813f36985387e8d  system/lib/compiler-rt/LICENSE.TXT
abed1def27c0e44baa761e715ad0ad3e7b6802e739d7049f6048b7732a92741e  system/lib/libc/musl/src/stdlib/qsort.c
175ef7cab6d59b858471ad8ba16ee8a2f0536ddf666742b5e044b187171695d6  system/lib/dlmalloc.c
d2ba7462cdea088a3ae20175fa23ee5bd58eb53a079ea75b2a02d2489d021896  tools/system_libs.py
```
