import { useRef, useState } from 'react'
import { BookOpen, CircleHelp, X } from 'lucide-react'

const field = 'rounded-lg border border-border bg-surface text-text px-2 py-2 min-w-0 max-w-full'
const languages = <><option value="uk">Українська</option><option value="en">English (US)</option></>

function PersonalDictionary({ spell, privacy }) {
  const modal = useRef(null)
  const [lang, setLang] = useState('uk')
  const [word, setWord] = useState('')
  const [error, setError] = useState('')
  const words = spell.personal.words[lang]
  return <>
    <button onClick={() => {
      setLang(spell.language === 'en' ? 'en' : 'uk')
      setWord('')
      setError('')
      modal.current.showModal()
    }} className={field + ' inline-flex items-center gap-1 hover:bg-surfaceHover'}>
      <BookOpen size={16} /> Мої слова
    </button>
    <dialog ref={modal} aria-labelledby="personal-title"
      className="w-[26rem] max-w-[94vw] max-h-[86dvh] rounded-2xl bg-surface text-text p-5 backdrop:bg-black/40">
      <div className="flex items-center justify-between">
        <h2 id="personal-title" className="text-lg font-semibold">Персональний словник</h2>
        <button aria-label="Закрити словник" className="p-2" onClick={() => modal.current.close()}><X size={18} /></button>
      </div>
      <p className="my-3">{privacy ? 'Приватні слова діють до виходу з режиму або перезавантаження.'
        : spell.personal.temporary ? 'Сховище недоступне або немає профілю. Зміни лише в пам’яті.'
          : 'Слова зберігаються у цьому браузері для вашого профілю. Регістр не враховується.'}</p>
      <form className="flex flex-wrap gap-2" onSubmit={e => {
        e.preventDefault()
        const message = spell.edit(lang, word)
        setError(message || '')
        if (!message) setWord('')
      }}>
        <select aria-label="Мова словника" value={lang} className={field + ' w-full'}
          onChange={e => { setLang(e.target.value); setError(''); setWord('') }}>{languages}</select>
        <input aria-label="Нове слово" value={word} spellCheck={false} autoComplete="off" placeholder="Нове слово"
          onChange={e => setWord(e.target.value)} className={field + ' flex-1'} />
        <button className="rounded-lg bg-accent-600 text-white px-3 py-2">Додати</button>
      </form>
      {error && <p role="alert" className="mt-2 text-red-700 dark:text-red-300">{error}</p>}
      <ul className="mt-3 divide-y divide-border">
        {!words.length && <li className="text-textMuted">Поки немає слів.</li>}
        {words.map(entry => <li key={entry} className="flex items-center justify-between py-1 gap-2">
          <span className="break-all">{entry}</span>
          <button className="p-2 rounded-lg hover:bg-surfaceHover" aria-label={'Вилучити ' + entry}
            onClick={() => { spell.edit(lang, entry, true); setError('') }}>Вилучити</button>
        </li>)}
      </ul>
    </dialog>
  </>
}

export function SpellingBar({ spell, privacy, spelling }) {
  const help = useRef(null)
  return <div className="flex flex-wrap items-center gap-2 mb-3 text-sm">
    <select aria-label="Рушій правопису" value={spell.engine} className={field + ' font-medium'}
      onChange={e => spell.change(e.target.value, spell.language)}>
      <option value="browser">У браузері · Hunspell</option>
      <option value="lt">LanguageTool · сервер</option>
    </select>
    {spell.browser ? <>
      <select aria-label="Мова перевірки" className={field} value={spell.language}
        onChange={e => spell.change(spell.engine, e.target.value)}>
        <option value="auto">Авто · UK + EN</option>{languages}
      </select>
      <PersonalDictionary spell={spell} privacy={privacy} />
      {spell.personal.temporary && <span className="text-xs">Слова лише в пам’яті</span>}
      {spelling?.code === 'partial' && <button className={field} onClick={spell.retry}>Повторити</button>}
    </> : <span>Українська · текст отримує локальний сервер</span>}
    <button aria-label="Як працює правопис" aria-haspopup="dialog" className="p-2 rounded-lg hover:bg-surfaceHover"
      onClick={() => help.current.showModal()}><CircleHelp size={18} /></button>
    <dialog ref={help} aria-labelledby="spelling-help" className="w-[28rem] max-w-[94vw] max-h-[85dvh] rounded-2xl p-5 bg-surface text-text backdrop:bg-black/40">
      <h2 id="spelling-help" className="font-semibold text-lg">Як працює правопис</h2>
      <p className="mt-3">У браузері текст перевіряють Hunspell і прості правила. Текст залишається у вкладці під час перевірки. Ручний вибір обмежує орфографію однією мовою.</p>
      <p className="mt-3">Авто обирає словник за літерами слова. Інші абетки, змішані в одному слові літери, числа й частина технічних записів пропускаються. Спільні літери різних мов можуть спричинити хибні позначки.</p>
      <p className="mt-3">Торкніться підкреслення або поставте курсор у слово й натисніть Alt + ↓. Жовтим позначено поради.</p>
      <p className="my-3">Для української граматики й повного аналізу виберіть LanguageTool. Серверні дії включають імпорт, експорт, переклад і генерацію. Приватність і режим ШІ обираються окремо.</p>
      <div className="flex items-center justify-between">
        <a className="underline" href="/spell/NOTICE.txt" target="_blank" rel="noreferrer">Ліцензії й джерела</a>
        <button onClick={() => help.current.close()} className={field}>Закрити</button>
      </div>
    </dialog>
  </div>
}
