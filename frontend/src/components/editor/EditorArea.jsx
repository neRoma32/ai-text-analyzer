import { useRef, useState, useLayoutEffect, useCallback } from 'react';
import { FileText, Undo2, Loader2 } from 'lucide-react';
import { Button } from '../ui/Button';
import { SpellingBar } from './SpellingBar';
import { MistakePopover } from './MistakePopover';
import { DocumentViewer } from './DocumentViewer';
import { ResultActionsPanel } from '../result/ResultActionsPanel';
import { api } from '../../services/api';

export const EditorArea = ({ 
  text, 
  setText, 
  stats,
  processing,
  spelling, spell,
  onClear, 
  isLoading, 
  onFileUploadAction, 
  mistakes = [], 
  applyCorrection, 
  dismissMistake,
  // Document Viewer Props
  uploadedFile, importInfo,
  viewMode,
  setViewMode,
  zoom,
  setZoom,
  // Analyze Mode features
  selectedMode,
  onAction,
  onUndo,
  canUndo
}) => {
  const overLimit = Array.from(text).length > 5000;
  const textFieldRef = useRef(null);
  const backdropRef = useRef(null);
  const closeTimer = useRef(null);
  const pendingPaste = useRef(null);
  const correction = useRef(null);

  const [popover, setActive] = useState(null);
  const active = popover && mistakes.includes(popover.mistake) ? popover : null;
  const [isDragging, setIsDragging] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  const close = useCallback(() => {
    clearTimeout(closeTimer.current);
    setActive(null);
  }, []);

  const syncScroll = useCallback(() => {
    const field = textFieldRef.current;
    const layer = backdropRef.current;
    if (!field || !layer) return;
    layer.scrollTop = field.scrollTop;
    layer.scrollLeft = field.scrollLeft;
  }, []);

  useLayoutEffect(() => {
    const field = textFieldRef.current;
    const edit = correction.current;
    correction.current = null;
    if (edit && field === edit.field && text === edit.value) {
      field.setSelectionRange(edit.caret, edit.caret);
      field.scrollTop = edit.top;
    }
    syncScroll();
    return () => { pendingPaste.current = null; };
  }, [syncScroll, text, mistakes, viewMode, uploadedFile]);

  useLayoutEffect(() => {
    const field = textFieldRef.current;
    if (!field) return;
    const reposition = () => {
      syncScroll();
      close();
    };
    const observer = new ResizeObserver(reposition);
    observer.observe(field);
    const main = field.closest('main');
    main?.addEventListener('scroll', close);
    window.addEventListener('resize', reposition);
    return () => {
      clearTimeout(closeTimer.current);
      observer.disconnect();
      main?.removeEventListener('scroll', close);
      window.removeEventListener('resize', reposition);
    };
  }, [syncScroll, close, uploadedFile, viewMode]);

  const downloadFile = async (type) => {
    if (!text) return;
    if (spell.browser && !window.confirm('Експорт передає текст локальному серверу. Продовжити?')) return;
    setIsDownloading(type);
    try {
      const blob = await api.report(type, text, processing);
      const filename = type === 'pdf' ? 'AI_Report.pdf' : 'AI_Report.docx';
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.parentNode.removeChild(link);
      URL.revokeObjectURL(url);
    } catch {
      alert(`Помилка завантаження ${type} звіту`);
    } finally {
      setIsDownloading(false);
    }
  };

  const handlePaste = async () => {
    try {
      const request = Symbol();
      pendingPaste.current = request;
      const clipboardText = await navigator.clipboard.readText();
      if (request !== pendingPaste.current) return;
      const value = text + clipboardText.replace(/\r\n?/g, '\n');
      setText(value, false, value.length);
    } catch {
      alert('Не вдалося прочитати буфер обміну.');
    }
  };

  const handleSelectAll = () => {
    if (textFieldRef.current) {
      textFieldRef.current.select();
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(text);
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    processFile(file);
    e.target.value = null;
  };

  const processFile = file => onFileUploadAction(file);

  // Drag and Drop Handlers
  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) {
      processFile(file);
    }
  };

  const keepOpen = () => clearTimeout(closeTimer.current);
  const leave = (event) => {
    keepOpen();
    if (!active?.keyboard || event.type === 'blur') closeTimer.current = setTimeout(close, 350);
  };

  // Шар не перехоплює події textarea. Для перенесеного слова враховуємо кожен рядок.
  const locate = event => {
    if (event.buttons || !mistakes.length || active?.keyboard) return;
    if (event.type === 'click' && event.target.selectionStart !== event.target.selectionEnd) return;
    const marks = backdropRef.current.querySelectorAll('mark');
    for (let i = 0; i < marks.length; i++) {
      for (const rect of marks[i].getClientRects()) {
        if (event.clientX >= rect.left && event.clientX < rect.right &&
            event.clientY >= rect.top && event.clientY < rect.bottom + 3) {
          keepOpen();
          if (active?.mistake !== mistakes[i] || active.rect.top !== rect.top) {
            setActive({ mistake: mistakes[i], rect });
          }
          return;
        }
      }
    }
    if (active) leave();
  };

  const handleKeyDown = event => {
    close();
    if (!event.altKey || event.key !== 'ArrowDown') return;
    const caret = event.currentTarget.selectionStart;
    const index = mistakes.findIndex(m => caret >= m.start && caret < m.end);
    if (index < 0) return;
    event.preventDefault();
    const mark = backdropRef.current.querySelectorAll('mark')[index];
    const range = document.createRange();
    range.setStart(mark.firstChild, caret - mistakes[index].start);
    range.setEnd(mark.firstChild, caret - mistakes[index].start + 1);
    setActive({ mistake: mistakes[index], rect: range.getBoundingClientRect(), keyboard: true });
  };

  const returnFocus = () => {
    close();
    textFieldRef.current?.focus({ preventScroll: true });
  };

  const replace = (start, end, replacement) => {
    const field = textFieldRef.current;
    if (!field || field.value !== text || field.disabled) return;
    const value = text.slice(0, start) + replacement + text.slice(end);
    if (value === text) return;
    const caret = start + replacement.length;
    correction.current = { field, value, caret, top: field.scrollTop };
    field.focus({ preventScroll: true });
    field.setSelectionRange(start, end);
    // Native insertion joins the textarea undo stack and fires onChange.
    // Keep the existing Undo button and controlled input fallback elsewhere.
    if (!document.execCommand?.('insertText', false, replacement)) {
      setText(value, false, caret);
    }
  };

  const renderHighlights = () => {
    const parts = [];
    let last = 0;
    for (const { start, end, word, severity } of mistakes) {
      parts.push(text.slice(last, start));
      parts.push(<mark key={start} className={`bg-transparent text-transparent underline ${severity === 'advice' ? 'decoration-amber-500' : 'decoration-red-500'} decoration-2 underline-offset-4`}>{word}</mark>);
      last = end;
    }
    parts.push(text.slice(last));
    return parts;
  };

  // Editor content element (used directly or as children of DocumentViewer)
  const renderEditorContent = () => (
    <div className={`relative w-full flex-1 min-h-[245px] sm:min-h-[300px] bg-surface rounded-xl overflow-hidden border border-border focus-within:ring-2 focus-within:ring-accent-500 focus-within:border-transparent transition-all ${isLoading ? 'opacity-60' : ''}`}>
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center z-20 bg-background/20 backdrop-blur-[1px]">
          <Loader2 className="w-8 h-8 text-accent-500 animate-spin" />
        </div>
      )}

      {/* Textarea */}
      <textarea
        ref={textFieldRef}
        spellCheck={false} autoComplete="off"
        className="absolute inset-0 w-full h-full bg-transparent text-text resize-none outline-none overflow-y-auto overflow-x-hidden no-scrollbar z-0 editor-sync-text"
        placeholder="Введіть текст..."
        value={text}
        onChange={(e) => {
          setText(e.target.value, e.nativeEvent.isComposing, e.target.selectionEnd);
          close();
        }}
        onCompositionEnd={e => setText(e.currentTarget.value, false, e.currentTarget.selectionEnd)}
        aria-keyshortcuts="Alt+ArrowDown"
        onKeyDown={handleKeyDown}
        onMouseMove={locate}
        onMouseLeave={leave}
        onMouseDown={close}
        onClick={locate}
        onScroll={() => { syncScroll(); close(); }}
        disabled={isLoading}
      />

      <div
        ref={backdropRef}
        aria-hidden="true"
        className="absolute inset-0 w-full h-full text-transparent pointer-events-none overflow-y-auto overflow-x-hidden no-scrollbar z-10 editor-sync-text"
      >
        {renderHighlights()}
      </div>
    </div>
  );

  return (
    <div 
      className="flex flex-col h-full bg-surface rounded-2xl shadow-soft border border-border p-4 transition-colors duration-300 relative"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* File Drag and Drop Overlay */}
      {isDragging && (
        <div 
          className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-background/95 backdrop-blur-sm border-2 border-dashed border-accent-500 rounded-2xl m-2 transition-all"
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
        >
          <div className="p-4 bg-accent-100 dark:bg-accent-950/50 text-accent-600 rounded-full mb-3 animate-bounce">
            <FileText className="w-10 h-10" />
          </div>
          <p className="text-base font-bold text-text mb-1">Перетягніть файл сюди</p>
          <p className="text-xs text-textMuted">Підтримуються формати .txt, .docx, .pdf</p>
        </div>
      )}

      {importInfo && <div role="status" className="mb-3 rounded-xl bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-100 px-4 py-3 text-sm">
        <strong className="block">Документ оброблено частково</strong>
        Вилучено символів — {importInfo.total.toLocaleString('uk-UA')}. До редактора й на перевірку передано перші {importInfo.included.toLocaleString('uk-UA')}.
        {' '}Поза лімітом аналізу залишилося {importInfo.omitted.toLocaleString('uk-UA')}.
        {' '}PDF і Word міститимуть лише поточний текст редактора.
        {uploadedFile && ' Вкладка «Документ» показує оригінал.'}
      </div>}

      {selectedMode === 'analyze' && <SpellingBar spell={spell} privacy={processing.private} spelling={spelling} />}

      {/* Main Viewport */}
      <div className="flex-grow flex flex-col min-h-[300px]">
        {uploadedFile ? (
          <DocumentViewer
            key={uploadedFile.id}
            uploadedFile={uploadedFile}
            viewMode={viewMode}
            setViewMode={setViewMode}
            zoom={zoom}
            setZoom={setZoom}
            onFallbackTextMode={() => setViewMode('text')}
          >
            {renderEditorContent()}
          </DocumentViewer>
        ) : (
          <>
            {/* Header controls (only if no file loaded, otherwise DocumentViewer shows its tab menu) */}
            <div className="flex justify-between items-center mb-3">
              <h3 className="text-lg font-semibold text-text">Вхідний текст</h3>
              {selectedMode === 'analyze' && <span className="text-xs text-right">
                {spell.browser ? (spelling ? <>Позначок: {mistakes.length} · Пропущено слів: {spelling.skipped ?? 0}</> : 'Ще не перевірено') : <>
                  LanguageTool · локально<br />
                  {spelling?.source === 'local' ? `Помилок: ${mistakes.length}` :
                    spelling?.code === 'disabled' ? 'Вимкнено' :
                      spelling ? 'Недоступно' : 'Ще не перевірено'}
                </>}
              </span>}
            </div>
            {renderEditorContent()}
          </>
        )}
      </div>

      {active && !isLoading && viewMode === 'text' && (
        <MistakePopover active={active} onEnter={keepOpen} onLeave={leave} onClose={returnFocus}
          key={active.mistake.start}
          lookup={spell.lookup}
          onAdd={item => { spell.edit(item.language, item.original); returnFocus(); }}
          onApply={(item, suggestion, offered) => {
            applyCorrection(item, suggestion, offered, replace);
            returnFocus();
          }}
          onIgnore={(item, all) => {
            dismissMistake(item, all);
            returnFocus();
          }}
        />
      )}

      {/* Quick Text Actions (Shorten, Expand, Paraphrase) in Analyze Mode */}
      {selectedMode === 'analyze' && (
        <ResultActionsPanel 
          isLoading={isLoading}
          disabled={processing.mode === 'local' || !text || overLimit || (uploadedFile && viewMode === 'document')}
          onAction={onAction}
        />
      )}

      {/* Footer controls */}
      <div className="flex flex-col xl:flex-row xl:flex-wrap justify-between items-start sm:items-center gap-3 mt-4">
        <div className="flex items-center gap-2">
          <span className={`text-xs font-medium ${overLimit ? 'text-red-500 font-bold animate-pulse' : 'text-textMuted'}`}>
            {stats} / 5000
          </span>
          {overLimit && (
            <span className="text-[10px] bg-red-100 text-red-600 px-1.5 py-0.5 rounded font-semibold">
              Перевищено ліміт!
            </span>
          )}
        </div>
        
        <div className="flex flex-wrap items-center gap-2">
          <input id="hidden-file-input" type="file" hidden accept=".txt,.docx,.pdf" onChange={handleFileUpload} disabled={isLoading} />
          <Button 
            variant="outline" 
            size="sm" 
            onClick={() => document.getElementById('hidden-file-input').click()} 
            disabled={isLoading} 
            startIcon={<FileText className="w-4 h-4" />}
          >
            Файл
          </Button>
          <Button variant="outline" size="sm" onClick={handlePaste} disabled={isLoading || (uploadedFile && viewMode === 'document')}>Вставити</Button>
          <Button variant="outline" size="sm" onClick={handleSelectAll} disabled={!text || (uploadedFile && viewMode === 'document')}>Виділити</Button>
          <Button variant="outline" size="sm" onClick={handleCopy} disabled={!text}>Копіювати</Button>
          {selectedMode === 'analyze' && (
            <>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={() => downloadFile('pdf')} 
                disabled={isDownloading || isLoading || !text || overLimit}
                startIcon={isDownloading === 'pdf' ? <Loader2 className="w-4 h-4 animate-spin text-red-500" /> : <FileText className="w-4 h-4 text-red-500" />}
              >
                PDF
              </Button>
              <Button 
                variant="outline" 
                size="sm" 
                onClick={() => downloadFile('word')} 
                disabled={isDownloading || isLoading || !text || overLimit}
                startIcon={isDownloading === 'word' ? <Loader2 className="w-4 h-4 animate-spin text-blue-500" /> : <FileText className="w-4 h-4 text-blue-500" />}
              >
                Word
              </Button>
            </>
          )}
          {canUndo && (
            <Button 
              variant="outline" 
              size="sm" 
              onClick={onUndo} 
              disabled={isLoading}
              startIcon={<Undo2 className="w-4 h-4" />}
            >
              Скасувати
            </Button>
          )}
          <Button variant="danger" size="sm" onClick={onClear} disabled={!text && !uploadedFile && !isLoading}>Очистити</Button>
        </div>
      </div>
    </div>
  );
};
