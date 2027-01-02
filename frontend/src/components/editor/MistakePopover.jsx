import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../ui/Button';

export function MistakePopover({ active, onEnter, onLeave, onClose, onApply, onIgnore, lookup, onAdd }) {
  const panel = useRef(null);
  const { rect, keyboard } = active;
  const [choice, setChoice] = useState(0);
  const mistake = choice ? active.mistake.related[choice - 1] : active.mistake;
  const [reply, setReply] = useState(null);
  const pending = mistake.suggestionState === 'deferred';
  const answer = reply?.item === mistake ? reply.data : null;
  const suggestions = answer?.suggestions || mistake.suggestions;

  useEffect(() => {
    if (!pending) return;
    let current = true;
    queueMicrotask(async () => {
      if (!current) return;
      const data = await lookup(mistake);
      if (current) setReply({ item: mistake, data });
    });
    return () => { current = false; };
  }, [pending, lookup, mistake]);

  useLayoutEffect(() => {
    const element = panel.current;
    const { width, height } = element.getBoundingClientRect();
    const below = rect.bottom + 6;
    const top = below + height <= window.innerHeight - 8 ? below : rect.top - height - 6;
    element.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + 'px';
    element.style.top = Math.max(8, Math.min(top, window.innerHeight - height - 8)) + 'px';
  }, [rect, mistake, answer]);

  useLayoutEffect(() => {
    if (keyboard) panel.current.querySelector('select,button').focus({ preventScroll: true });
  }, [keyboard]);

  return createPortal(
    <div ref={panel} role="dialog" aria-label="Виправлення"
      className="fixed z-[1300] w-64 max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-auto bg-surface text-text border border-border rounded-xl shadow-soft-dark p-3"
      onMouseEnter={onEnter} onMouseLeave={onLeave}
      onKeyDown={event => { if (event.key === 'Escape') onClose(); }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onLeave(event); }}>
      {active.mistake.related && <select aria-label="Зауваження на ділянці" value={choice}
        className="mb-2 w-full bg-surface text-sm" onChange={e => setChoice(Number(e.target.value))}>
        {[active.mistake, ...active.mistake.related].map((item, index) =>
          <option key={index} value={index}>{index + 1}. {item.category} · {item.original}</option>)}
      </select>}
      <p className="text-xs text-textMuted mb-1">
        {mistake.severity === 'advice' ? 'Порада' : 'Виправлення'} · {mistake.source === 'rules' ? 'Правило' : mistake.source} {mistake.dictionary}
      </p>
      <strong className="block text-sm break-words max-h-16 overflow-auto">{mistake.word}</strong>
      <div className="flex flex-col gap-1 my-2">
        <p className="text-sm">{mistake.message}</p>
        {suggestions.map((suggestion, index) => (
          <button key={JSON.stringify([choice, suggestion, index])} onClick={() => onApply(mistake, suggestion, suggestions)}
            className="text-left px-2 py-1.5 rounded-lg text-accent-600 dark:text-blue-300 font-semibold hover:bg-surfaceHover break-words">
            {suggestion === '' ? '[Видалити зайве]' : suggestion === ' ' ? '[Замінити на пробіл]' : suggestion}
          </button>
        ))}
        {!suggestions.length && <p role="status" className="text-sm">
          {pending && !answer ? 'Шукаємо підказки…' : answer?.suggestionState === 'error' ? 'Підказки недоступні.' : 'Відредагуйте вручну.'}
        </p>}
        {mistake.source === 'Hunspell' && <Button variant="outline" size="sm"
          onClick={() => onAdd(mistake)}>Додати до словника</Button>}
      </div>
      <Button variant="ghost" size="sm" onClick={() => onIgnore(mistake, false)}>Ігнорувати один раз</Button>
      <Button variant="ghost" size="sm" onClick={() => onIgnore(mistake, true)}>Ігнорувати всі входження</Button>
    </div>,
    document.body
  );
}
