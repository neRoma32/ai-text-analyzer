import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { api } from '../services/api';
import { editorMistakes, moveIgnored } from '../services/mistakes';
import { useHistory } from './useHistory';

const normalize = text => text.replace(/\r\n?/g, '\n');
const checkDetails = 'правопис локально, стиль, аналіз і заголовок у Gemini (до трьох запитів без урахування повторів)';

function authorize(processing, action) {
  if (processing.mode !== 'cloud') return processing;
  if (processing.private || !window.confirm(
    `Дія «${action}». Дозволити передати текст або його частини зовнішньому сервісу Google Gemini для цієї дії? Кожна спроба витрачає ліміт. За помилки 503 сервер може повторити запит один раз, якщо це налаштовано.`
  )) return null;
  return { ...processing, cloud_consent: true };
}

function errorMessage(error) {
  const data = error.response?.data;
  const info = data?.components?.[data.action];
  if (info?.source === 'error' || info?.source === 'unavailable') return info.message;
  return 'Не вдалося виконати дію. Перевірте доступність сервера та ліміт 5000 символів.';
}

export const useTextAnalyzer = () => {
  const [capabilities, setCapabilities] = useState(null);
  const [processing, setProcessing] = useState({ mode: 'local', private: false });
  const [input, setInput] = useState({ text: '' });
  const inputText = input.text;
  const [result, setResult] = useState({});
  const { aiAnalysis, assistantResult, components = {} } = result;
  const outputText = normalize(result.outputText || '');
  const [error, setError] = useState('');
  const [spelling, setSpelling] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isAssistantLoading, setIsAssistantLoading] = useState(false);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [selectedMode, changeMode] = useState('analyze');
  const [outputLang, changeLanguage] = useState('en');
  const [foundMistakes, setMistakes] = useState([]);
  const [ignoredMistakes, setIgnoredMistakes] = useState([]);
  const { history, addHistoryItem, deleteHistoryItem, clearHistory } = useHistory(selectedMode);

  const [importInfo, setImportInfo] = useState(null);
  const [uploadedFile, setUploadedFile] = useState(null);
  const [viewMode, setViewMode] = useState('text');
  const [zoom, setZoom] = useState(1.0);
  const [previous, setPrevious] = useState(null);
  const lastInputText = previous?.text ?? null;

  const mistakes = useMemo(() => editorMistakes(inputText, foundMistakes, ignoredMistakes),
    [inputText, foundMistakes, ignoredMistakes]);

  // P05. Один номер для тексту, файла, напряму роботи та дозволів на обробку.
  const revision = useRef(0);
  useEffect(() => {
    let active = true;
    // Не починаємо запит для пробного монтування React StrictMode.
    queueMicrotask(async () => {
      if (!active) return;
      try {
        const modes = await api.modes();
        if (!active) return;
        setCapabilities(modes);
        if (modes.default === 'mock' && modes.mock) {
          setProcessing({ mode: 'mock', private: false });
        }
      } catch {
        if (active) setCapabilities({ offline: true });
      }
    });
    return () => { active = false; };
  }, []);
  useEffect(() => () => { revision.current++; }, []);

  const invalidateRequests = () => {
    revision.current++;
    setIsLoading(false);
    setIsAssistantLoading(false);
    setError('');
  };

  const setInputText = (value, processed = false, caret) => {
    const text = normalize(typeof value === 'function' ? value(inputText) : value);
    invalidateRequests();
    setInput({ text, processed });
    setMistakes([]);
    // Keep a single outage notice while the user continues typing.
    setSpelling(last => text.trim() && selectedMode === 'analyze' &&
      last?.source === 'unavailable' ? last : null);
    setIgnoredMistakes(items => moveIgnored(items, inputText, text, caret));
    if (!text.trim() && !uploadedFile) setImportInfo(null);
    setResult({});
  };

  const changeProcessing = next => {
    if (next.mode === processing.mode && next.private === processing.private) return;
    // Нова згода не повинна запускати переклад попереднього тексту.
    setInputText(inputText, selectedMode === 'translate');
    setProcessing(next);
    if (uploadedFile && !inputText) {
      setUploadedFile(null);
      setViewMode('text');
    }
  };

  const setSelectedMode = mode => {
    if (mode === selectedMode) return;
    setInputText(inputText);
    changeMode(mode);
  };

  const setOutputLang = lang => {
    if (lang === outputLang) return;
    setInputText(inputText);
    changeLanguage(lang);
  };

  const setOutputText = value => {
    invalidateRequests();
    setInput({ text: inputText, processed: true });
    setResult({ outputText: value, edited: true });
  };

  const getStats = text => {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    return `Слів: ${words} | Символів: ${Array.from(text).length}`;
  };

  const closeDocument = () => {
    setImportInfo(null);
    setUploadedFile(null);
    setViewMode('text');
    setZoom(1.0);
    setIgnoredMistakes([]);
  };

  const handleClear = () => {
    setPrevious({ text: inputText, importInfo });
    setInputText('');
    closeDocument();
  };

  const handleUndo = () => {
    if (lastInputText !== null) {
      setInputText(lastInputText);
      setImportInfo(previous.importInfo);
      setPrevious({ text: inputText, importInfo });
    }
  };

  const loadFromHistory = item => {
    closeDocument();
    setImportInfo(item.importInfo ?? null);
    setPrevious(item.originalText == null ? null : { text: item.originalText, importInfo: item.importInfo ?? null });
    const mode = item.mode || selectedMode;
    changeMode(mode);
    if (item.outputLang) changeLanguage(item.outputLang);
    setInputText(item.inputText || '', mode === 'translate');
    setResult({ ...item, restored: true });
    // Для відновленого тексту позначки поставить актуальна перевірка LanguageTool.
    if (item.assistantResult || item.aiAnalysis) setIsAssistantOpen(true);
  };

  const save = useCallback(item => {
    if (!processing.private) addHistoryItem({ ...item, importInfo: importInfo ?? undefined });
  }, [addHistoryItem, processing.private, importInfo]);

  const translate = useCallback(async (text, options, version) => {
    setIsLoading(true);
    setError('');
    setResult({});
    try {
      const data = await api.translate(text, outputLang, options);
      if (version !== revision.current) return;
      const finalInput = normalize(data.corrected_text || text);
      const next = {
        processingMode: data.mode, components: data.components,
        outputText: data.processed_text, outputLang, actionLabel: 'Переклад',
      };
      if (finalInput !== text) {
        setPrevious({ text, importInfo });
        setIgnoredMistakes(items => moveIgnored(items, text, finalInput));
        setInput({ text: finalInput, processed: true });
        next.originalText = text;
      }
      setResult(next);
      if (text.trim().length > 10 || options.mode === 'cloud') {
        save({ ...next, mode: 'translate', inputText: finalInput });
      }
    } catch (err) {
      if (version === revision.current) setError(errorMessage(err));
    } finally {
      if (version === revision.current) setIsLoading(false);
    }
  }, [outputLang, save, importInfo]);

  const handleMainAction = async () => {
    if (!inputText.trim() || Array.from(inputText).length > 5000) return;
    const options = authorize(processing, selectedMode === 'translate' ? 'Переклад з автокорекцією' : checkDetails);
    if (!options) return;
    invalidateRequests();
    const version = revision.current;
    if (selectedMode === 'translate') return translate(inputText, options, version);
    setIsLoading(true);
    setResult({});
    try {
      const data = await api.checkGrammar(inputText, options);
      if (version !== revision.current) return;
      setMistakes(data.result.mistakes);
      setSpelling(data.components.spellcheck);
      const next = {
        processingMode: data.mode, components: data.components, status: data.status,
        outputText: data.result.style_improved, aiAnalysis: data.ai_analysis, title: data.title,
        actionLabel: data.ai_analysis ? 'Аналіз' : 'Перевірка правопису',
      };
      setResult(next);
      setIsAssistantOpen(true);
      if (data.status === 'ok' || data.status === 'partial') {
        save({ ...next, mode: selectedMode, inputText, mistakes: data.result.mistakes });
      }
    } catch (err) {
      if (version === revision.current) setError(errorMessage(err));
    } finally {
      if (version === revision.current) setIsLoading(false);
    }
  };

  const handleAssistant = async (action, type, actionLabel) => {
    if (!inputText.trim() || Array.from(inputText).length > 5000) return;
    const options = authorize(processing, actionLabel);
    if (!options) return;
    const version = revision.current;
    setIsAssistantLoading(true);
    setError('');
    // Під час відновлення історії режим редактора не визначає джерела старих даних.
    const previous = result.processingMode === processing.mode ? result : {};
    const retained = { ...previous.components };
    delete retained.describe;
    delete retained.keywords;
    try {
      const data = await action(inputText, options);
      if (version !== revision.current) return;
      const next = {
        processingMode: data.mode, actionLabel,
        aiAnalysis: previous.aiAnalysis, outputText: previous.outputText, title: previous.title,
        components: { ...retained, ...data.components },
        status: previous.status, summary: previous.summary,
        assistantResult: { type, text: data.processed_text },
      };
      setResult(next);
      save({ ...next, mode: selectedMode, inputText, mistakes: foundMistakes,
        components: { ...next.components, ...(spelling && { spellcheck: spelling }) } });
    } catch (err) {
      if (version === revision.current) setError(errorMessage(err));
    } finally {
      if (version === revision.current) setIsAssistantLoading(false);
    }
  };

  const transform = async (action, actionLabel, improve = false) => {
    const editInput = selectedMode === 'analyze';
    const text = editInput ? inputText : outputText;
    if (!text.trim() || Array.from(text).length > 5000) return;
    const options = authorize(processing, improve ? checkDetails : actionLabel);
    if (!options) return;
    invalidateRequests();
    const version = revision.current;
    setIsLoading(true);
    try {
      const data = await action(text, options);
      if (version !== revision.current) return;
      const value = improve ? data.result.style_improved : data.processed_text;
      if (!value) {
        setSpelling(data.components.spellcheck);
        setMistakes(data.result.mistakes);
        setResult({ processingMode: data.mode, components: data.components, status: data.status,
          aiAnalysis: data.ai_analysis, title: data.title });
        return;
      }
      const next = {
        processingMode: data.mode, actionLabel,
        components: improve ? { style: data.components.style } : data.components,
        outputText: editInput ? '' : value,
        originalText: editInput ? inputText : undefined,
        outputLang: editInput ? undefined : outputLang,
      };
      if (editInput) {
        setPrevious({ text: inputText, importInfo });
        setInputText(value);
        if (data.status === 'partial') {
          setError(Object.values(data.components).find(part => part.message)?.message);
        }
      }
      setResult(next);
      save({ ...next, mode: selectedMode, inputText: editInput ? value : inputText });
    } catch (err) {
      if (version === revision.current) setError(errorMessage(err));
    } finally {
      if (version === revision.current) setIsLoading(false);
    }
  };

  useEffect(() => {
    const { text, processed } = input;
    if (selectedMode !== 'analyze' || processed || !text.trim() || Array.from(text).length > 5000) return;
    const version = revision.current;
    const timer = setTimeout(async () => {
      if (version !== revision.current) return;
      try {
        const data = await api.fastCheck(text);
        if (version !== revision.current) return;
        setMistakes(data.mistakes);
        setSpelling(data.components.spellcheck);
      } catch {
        if (version === revision.current) {
          setSpelling({ source: 'error', message: 'Не вдалося перевірити правопис локально.' });
        }
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [input, selectedMode]);

  useEffect(() => {
    const { text, processed } = input;
    if (processing.mode !== 'mock' || selectedMode !== 'translate' ||
      processed || !text.trim() || Array.from(text).length > 5000) return;
    const version = revision.current;
    const timer = setTimeout(() => {
      if (version === revision.current) translate(text, processing, version);
    }, 2000);
    return () => clearTimeout(timer);
  }, [input, processing, selectedMode, translate]);

  const handleFileUploadAction = async file => {
    invalidateRequests();
    const version = revision.current;
    const type = file.name.match(/\.(txt|docx|pdf)$/i)?.[1].toLowerCase();
    if (!type || !file.size) {
      setError(!type ? 'Формат не підтримується. Виберіть TXT, DOCX або PDF.'
        : 'Файл порожній. Виберіть документ із текстом.');
      return;
    }
    setIsLoading(true);
    try {
      const limits = await api.documentLimits();
      if (version !== revision.current) return;
      if (file.size > limits.file_bytes) {
        setError(`Файл завеликий. Виберіть файл до ${limits.file_bytes.toLocaleString('uk-UA')} байтів.`);
        return;
      }
      const data = await api.analyzeFile(file, processing);
      if (version !== revision.current) return;
      closeDocument();
      changeMode('analyze');
      setPrevious(null);
      if (type !== 'txt') {
        setUploadedFile({ id: version, name: data.filename, type, file });
        setViewMode(window.innerWidth < 768 ? 'text' : 'document');
      }
      if (data.omitted_chars > 0) {
        setImportInfo({ total: data.total_chars, included: data.char_count, omitted: data.omitted_chars });
      }
      setInput({ text: normalize(data.original_text), processed: true });
      setMistakes(data.spellcheck.mistakes);
      setSpelling(data.components.spellcheck);
      setResult({
        processingMode: data.mode, components: data.components,
        outputText: data.spellcheck.style_improved, summary: data.summary,
      });
    } catch (err) {
      if (version !== revision.current) return;
      const detail = err.response?.data?.detail;
      setError(typeof detail === 'string' ? detail : 'Не вдалося відкрити файл. Перевірте з’єднання із сервером.');
    } finally {
      if (version === revision.current) setIsLoading(false);
    }
  };

  const applyCorrection = (mistake, suggestion) => {
    if (!mistakes.includes(mistake) || !mistake.suggestions.includes(suggestion)) return;
    const { start, end, offset, length } = mistake;
    const replacement = normalize(suggestion);
    setPrevious({ text: inputText, importInfo });
    setInputText(inputText.slice(0, start) + replacement + inputText.slice(end), false, start + replacement.length);

    // До наступної локальної перевірки залишаємо лише неперетнуті позначки.
    const delta = Array.from(replacement).length - length;
    setMistakes(foundMistakes.flatMap(m => {
      if (!Number.isInteger(m?.offset) || !Number.isInteger(m.length) || m.offset < 0 || m.length <= 0) return [];
      if (m.offset + m.length <= offset) return [m];
      if (m.offset >= offset + length) return [{ ...m, offset: m.offset + delta }];
      return [];
    }));
  };

  const dismissMistake = (mistake, all) => {
    if (!mistakes.includes(mistake)) return;
    const { key, start, end } = mistake;
    setIgnoredMistakes(items => [...items, { key, start, end, all }]);
  };

  return {
    processing, changeProcessing, capabilities, result, components,
    spelling: selectedMode === 'analyze' ? spelling : null, error,
    inputText, setInputText, outputText, setOutputText,
    isLoading, getStats, handleClear, handleMainAction, handleFileUploadAction,
    selectedMode, setSelectedMode, outputLang, setOutputLang,
    mistakes, isAssistantOpen, setIsAssistantOpen, applyCorrection, dismissMistake,
    aiAnalysis, assistantResult, isAssistantLoading,
    handleAssistantDescribe: () => handleAssistant(api.describeText, 'describe', 'Короткий опис'),
    handleAssistantKeywords: () => handleAssistant(api.getKeywords, 'keywords', 'Ключові слова'),
    handleAssistantImprove: () => transform(api.checkGrammar, 'Покращення', true),
    history, deleteHistoryItem, clearHistory, loadFromHistory,
    uploadedFile, importInfo, viewMode, setViewMode, zoom, setZoom,
    lastInputText, handleUndo, handleEditorAction: transform, handleResultAction: transform,
  };
};
