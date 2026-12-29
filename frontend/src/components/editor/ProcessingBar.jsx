import { useRef, useState } from 'react';
import { ChevronDown, Cloud, LockKeyhole, Monitor, Presentation, X } from 'lucide-react';
import { modeNames, resultSource } from '../../services/processing';
import { Button } from '../ui/Button';

const icons = { local: Monitor, mock: Presentation, cloud: Cloud };
const hints = {
  local: 'Правопис і документи локально. Переклад та генерація вимкнені.',
  mock: 'Правопис локально. Замість ШІ — демонстраційні шаблони без надсилання в хмару.',
  cloud: 'Google Gemini отримує текст лише після підтвердження кожної дії.',
};
const parts = {
  analysis: 'Аналіз', title: 'Заголовок', style: 'Стиль', summary: 'Опис',
};

function ModeDialog({ dialog, processing, capabilities, onChange }) {
  const [draft, setDraft] = useState(processing);
  return (
    <dialog ref={dialog} onClose={() => setDraft(processing)} aria-labelledby="modes-heading"
      className="w-[min(460px,92vw)] rounded-2xl border border-border bg-surface text-text shadow-xl backdrop:bg-black/45 p-5">
      <form method="dialog" onSubmit={() => onChange(draft)}>
        <div className="flex items-center justify-between mb-3">
          <h2 id="modes-heading" className="font-bold text-lg">Обробка та приватність</h2>
          <Button type="button" variant="ghost" size="icon" aria-label="Закрити"
            onClick={() => dialog.current.close()}><X className="w-5 h-5" /></Button>
        </div>
        <fieldset className="space-y-2">
          <legend className="sr-only">Режим обробки</legend>
          {Object.entries(modeNames).map(([key, name]) => {
            const blocked = key !== 'local' && !capabilities?.[key];
            const privateBlock = key === 'cloud' && draft.private;
            return (
              <label key={key} className={`flex items-start gap-3 rounded-xl border p-3 text-sm
                ${draft.mode === key ? 'border-accent-500 bg-surfaceHover' : 'border-border'}
                ${blocked || privateBlock ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                <input type="radio" name="processing" className="mt-1 shrink-0" disabled={blocked || privateBlock}
                  checked={draft.mode === key} onChange={() => setDraft({ ...draft, mode: key })} />
                <span>
                  <strong className="block mb-0.5">{name}</strong>
                  {privateBlock ? 'Недоступно за ввімкненої приватності.' :
                    blocked ? 'Сервер не надає цей режим.' : hints[key]}
                </span>
              </label>
            );
          })}
        </fieldset>
        <label className="flex gap-3 my-4 text-sm cursor-pointer">
          <input type="checkbox" className="mt-1 shrink-0" checked={draft.private}
            onChange={event => setDraft({
              mode: event.target.checked && draft.mode === 'cloud' ? 'local' : draft.mode,
              private: event.target.checked,
            })} />
          <span><strong className="block">Приватність</strong>
            Забороняє хмарні запити та додавання нових записів в історію браузера. Збережені записи залишаться.
          </span>
        </label>
        <p className="text-sm bg-surfaceHover p-3 rounded-xl">
          Текст обробляє локальний сервер. Імпорт та експорт можуть створювати тимчасові файли.
          Без приватності історія зберігається в цьому браузері.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => dialog.current.close()}>Скасувати</Button>
          <Button type="submit">Застосувати</Button>
        </div>
      </form>
    </dialog>
  );
}

export function ProcessingBar({ processing, onChange, capabilities, error, result, spelling }) {
  const dialog = useRef(null);
  const Icon = icons[processing.mode];
  const failures = Object.entries(result.components || {})
    .filter(([key, part]) => parts[key] && (part.source === 'error' ||
      (part.source === 'unavailable' && !['local', 'automatic'].includes(part.code))));
  const messages = [...new Set(failures.map(([, part]) => part.message))];
  return (
    <div className="mb-4 shrink-0 text-sm">
      <div className="flex gap-x-4 gap-y-2 flex-wrap items-center">
        <button className="inline-flex items-center gap-2 bg-surface border border-border rounded-xl px-3 py-2 font-semibold hover:bg-surfaceHover focus-visible:ring-2 focus-visible:ring-accent-500"
          aria-haspopup="dialog" onClick={() => {
            dialog.current.showModal();
          }}>
          <Icon className="h-4 w-4" />{modeNames[processing.mode]}<ChevronDown className="h-4 w-4" />
        </button>
        {processing.private && <span className="inline-flex items-center gap-1 font-medium">
          <LockKeyhole className="h-4 w-4" />Приватно · без нових записів
        </span>}
        <span className="flex-auto basis-64">{capabilities?.offline
          ? 'Не вдалося отримати режими сервера. Хмарні дії вимкнено.' : hints[processing.mode]}</span>
      </div>
      <div role="status" className="space-y-1">
        {(result.restored || result.originalText || result.actionLabel) &&
          <p className="mt-2 font-medium break-words">
            {result.restored ? 'З історії' : result.actionLabel}
            {result.restored && result.processingMode && ' · ' + modeNames[result.processingMode]}
            {' · ' + resultSource(result)}
          </p>}
        {failures.length > 0 && <p className="mt-2 rounded-lg bg-amber-100 text-amber-950 px-3 py-2">
          {result.status === 'partial' ? 'Частковий результат' : 'Помилка обробки'}
          {' · ' + failures.map(([key]) => parts[key]).join(', ')}. {messages.join(' ')}
        </p>}
        {(error || spelling?.message) && <p className="mt-2 text-red-700 dark:text-red-300 font-medium">
          {error || spelling.message}
        </p>}
      </div>
      <ModeDialog dialog={dialog} processing={processing} capabilities={capabilities} onChange={onChange} />
    </div>
  );
}
