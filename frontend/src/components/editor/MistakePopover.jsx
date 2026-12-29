import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../ui/Button';

export function MistakePopover({ active, onEnter, onLeave, onClose, onApply, onIgnore }) {
  const panel = useRef(null);
  const { mistake, rect, keyboard } = active;

  useLayoutEffect(() => {
    const element = panel.current;
    const { width, height } = element.getBoundingClientRect();
    const below = rect.bottom + 6;
    const top = below + height <= window.innerHeight - 8 ? below : rect.top - height - 6;
    element.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + 'px';
    element.style.top = Math.max(8, Math.min(top, window.innerHeight - height - 8)) + 'px';
    if (keyboard) element.querySelector('button').focus({ preventScroll: true });
  }, [keyboard, rect]);

  return createPortal(
    <div ref={panel} role="dialog" aria-label="Виправлення"
      className="fixed z-[1300] w-64 max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-auto bg-surface text-text border border-border rounded-xl shadow-soft-dark p-3"
      onMouseEnter={onEnter} onMouseLeave={onLeave}
      onKeyDown={event => { if (event.key === 'Escape') onClose(); }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onLeave(event); }}>
      <p className="text-xs text-textMuted mb-1">Виправлення</p>
      <strong className="block text-sm break-words max-h-16 overflow-auto">{mistake.word}</strong>
      <div className="flex flex-col gap-1 my-2">
        {mistake.suggestions.map((suggestion, index) => (
          <button key={index} onClick={() => onApply(suggestion)}
            className="text-left px-2 py-1.5 rounded-lg text-accent-600 font-semibold hover:bg-surfaceHover break-words">
            {suggestion === '' ? '[Видалити зайве]' : suggestion === ' ' ? '[Замінити на пробіл]' : suggestion}
          </button>
        ))}
        {!mistake.suggestions.length && <p className="text-sm">{mistake.message} Відредагуйте вручну.</p>}
      </div>
      <Button variant="ghost" size="sm" onClick={() => onIgnore(false)}>Ігнорувати один раз</Button>
      <Button variant="ghost" size="sm" onClick={() => onIgnore(true)}>Ігнорувати всі входження</Button>
    </div>,
    document.body
  );
}
