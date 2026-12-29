import { useState, useEffect, useRef, useCallback } from 'react';
import { api } from '../services/api';
import { useHistory } from './useHistory';

const normalize = text => text.replace(/\r\n/g, '\n');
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

  const [uploadedFile, setUploadedFile] = useState(null);
  const [viewMode, setViewMode] = useState('text');
  const [zoom, setZoom] = useState(1.0);
  const [lastInputText, setLastInputText] = useState(null);

  const mistakes = ignoredMistakes.length === 0 ? foundMistakes : foundMistakes.filter(m => {
    const word = inputText.substring(m.offset, m.offset + m.length);
    return !ignoredMistakes.includes(`${word}-${m.message}`);
  });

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

  const setInputText = (value, processed = false) => {
    const text = normalize(typeof value === 'function' ? value(inputText) : value);
    invalidateRequests();
    setInput({ text, processed });
    setMistakes([]);
    setSpelling(null);
    if (!text.trim()) setIgnoredMistakes([]);
    setResult({});
  };

  const changeProcessing = next => {
    if (next.mode === processing.mode && next.private === processing.private) return;
    // Нова згода не повинна запускати переклад попереднього тексту.
    setInputText(inputText, selectedMode === 'translate');
    setIgnoredMistakes([]);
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
    return `Слів: ${words} | Символів: ${text.length}`;
  };

  const closeDocument = () => {
    setUploadedFile(null);
    setViewMode('text');
    setZoom(1.0);
    setIgnoredMistakes([]);
  };

  const handleClear = () => {
    setLastInputText(inputText);
    setInputText('');
    closeDocument();
  };

  const handleUndo = () => {
    if (lastInputText !== null) {
      setInputText(lastInputText);
      setLastInputText(inputText);
    }
  };

  const loadFromHistory = item => {
    closeDocument();
    setLastInputText(item.originalText ?? null);
    const mode = item.mode || selectedMode;
    changeMode(mode);
    if (item.outputLang) changeLanguage(item.outputLang);
    setInputText(item.inputText || '', mode === 'translate');
    setResult({ ...item, restored: true });
    // Для відновленого тексту позначки поставить актуальна перевірка LanguageTool.
    if (item.assistantResult || item.aiAnalysis) setIsAssistantOpen(true);
  };

  const save = useCallback(item => {
    if (!processing.private) addHistoryItem(item);
  }, [addHistoryItem, processing.private]);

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
        setLastInputText(text);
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
  }, [outputLang, save]);

  const handleMainAction = async () => {
    if (!inputText.trim() || inputText.length > 5000) return;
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
      if (data.status !== 'error') {
        save({ ...next, mode: selectedMode, inputText, mistakes: data.result.mistakes });
      }
    } catch (err) {
      if (version === revision.current) setError(errorMessage(err));
    } finally {
      if (version === revision.current) setIsLoading(false);
    }
  };

  const handleAssistant = async (action, type, actionLabel) => {
    if (!inputText.trim() || inputText.length > 5000) return;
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
      save({ ...next, mode: selectedMode, inputText, mistakes,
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
    if (!text.trim() || text.length > 5000) return;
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
        setLastInputText(inputText);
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
    if (selectedMode !== 'analyze' || processed || !text.trim() || text.length > 5000) return;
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
      processed || !text.trim() || text.length > 5000) return;
    const version = revision.current;
    const timer = setTimeout(() => {
      if (version === revision.current) translate(text, processing, version);
    }, 2000);
    return () => clearTimeout(timer);
  }, [input, processing, selectedMode, translate]);

  const handleFileUploadAction = async file => {
    setInputText('');
    closeDocument();
    changeMode('analyze');
    setLastInputText(null);
    const version = revision.current;
    setIsLoading(true);
    try {
      if (file.name.toLowerCase().endsWith('.txt')) {
        const text = await file.text();
        if (version === revision.current) setInputText(text);
        return;
      }
      const fileType = file.name.toLowerCase().endsWith('.docx') ? 'docx' : 'pdf';
      setUploadedFile({ id: version, name: file.name, type: fileType, file });
      setViewMode(window.innerWidth < 768 ? 'text' : 'document');
      const data = await api.analyzeFile(file, processing);
      if (version !== revision.current) return;
      if (data.original_text.length >= 5000) {
        setError('Для перевірки взято перші 5000 символів документа.');
      }
      setInput({ text: normalize(data.original_text), processed: true });
      setMistakes(data.spellcheck.mistakes);
      setSpelling(data.components.spellcheck);
      setResult({
        processingMode: data.mode, components: data.components,
        outputText: data.spellcheck.style_improved, summary: data.summary,
      });
    } catch {
      if (version !== revision.current) return;
      closeDocument();
      setInputText(inputText);
      setError('Не вдалося відкрити файл. Перевірте формат і наявність тексту.');
    } finally {
      if (version === revision.current) setIsLoading(false);
    }
  };

  const applyCorrection = (mistake, suggestion) => {
    setLastInputText(inputText);
    const { offset, length } = mistake;
    const newText = inputText.substring(0, offset) + suggestion + inputText.substring(offset + length);
    setInputText(newText);

    const lengthDifference = suggestion.length - length;

    setMistakes(
      mistakes
        .filter(m => m.offset !== mistake.offset)
        .map(m => {
          if (m.offset > mistake.offset) {
            return { ...m, offset: m.offset + lengthDifference };
          }
          return m;
        })
    );
  };

  const dismissMistake = (mistakeOffset) => {
    const mistakeToDismiss = mistakes.find(m => m.offset === mistakeOffset);
    if (mistakeToDismiss) {
      const word = inputText.substring(mistakeToDismiss.offset, mistakeToDismiss.offset + mistakeToDismiss.length);
      const mistakeId = `${word}-${mistakeToDismiss.message}`;
      setIgnoredMistakes(prev => [...prev, mistakeId]);
    }
    setMistakes((prev) => prev.filter(m => m.offset !== mistakeOffset));
  };

  return {
    processing, changeProcessing, capabilities, result, components, spelling, error,
    inputText, setInputText, outputText, setOutputText,
    isLoading, getStats, handleClear, handleMainAction, handleFileUploadAction,
    selectedMode, setSelectedMode, outputLang, setOutputLang,
    mistakes, isAssistantOpen, setIsAssistantOpen, applyCorrection, dismissMistake,
    aiAnalysis, assistantResult, isAssistantLoading,
    handleAssistantDescribe: () => handleAssistant(api.describeText, 'describe', 'Короткий опис'),
    handleAssistantKeywords: () => handleAssistant(api.getKeywords, 'keywords', 'Ключові слова'),
    handleAssistantImprove: () => transform(api.checkGrammar, 'Покращення', true),
    history, deleteHistoryItem, clearHistory, loadFromHistory,
    uploadedFile, viewMode, setViewMode, zoom, setZoom,
    lastInputText, handleUndo, handleEditorAction: transform, handleResultAction: transform,
  };
};
