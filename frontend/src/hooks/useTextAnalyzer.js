import { useState, useEffect, useRef } from 'react';
import { api } from '../services/api';
import { useHistory } from './useHistory';

const normalize = text => text.replace(/\r\n/g, '\n');

export const useTextAnalyzer = () => {
  // Окремий об'єкт для кожного введення або відновлення, навіть якщо текст збігається.
  const [input, setInput] = useState({ text: '' });
  const inputText = input.text;
  const [rawOutput, setOutputText] = useState('');
  const outputText = normalize(rawOutput);
  const [isLoading, setIsLoading] = useState(false);

  const [selectedMode, changeMode] = useState('analyze');
  const [outputLang, changeLanguage] = useState('en');

  const [foundMistakes, setMistakes] = useState([]);
  const [ignoredMistakes, setIgnoredMistakes] = useState([]);

  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [aiAnalysis, setAiAnalysis] = useState(null);
  const [assistantResult, setAssistantResult] = useState(null);
  const [isAssistantLoading, setIsAssistantLoading] = useState(false);
  const [currentTitle, setCurrentTitle] = useState(null);

  // Історія запитів
  const { history, addHistoryItem, deleteHistoryItem, clearHistory } = useHistory(selectedMode);

  // Document Viewer States
  const [uploadedFile, setUploadedFile] = useState(null);
  const [viewMode, setViewMode] = useState('text');
  const [zoom, setZoom] = useState(1.0);
  const [lastInputText, setLastInputText] = useState(null);

  const mistakes = ignoredMistakes.length === 0 ? foundMistakes : foundMistakes.filter(m => {
    const word = inputText.substring(m.offset, m.offset + m.length);
    return !ignoredMistakes.includes(`${word}-${m.message}`);
  });

  // Пізня відповідь не має змінити новий текст, історію або індикатор іншого запиту.
  const revision = useRef(0);
  useEffect(() => () => { revision.current++; }, []);

  const invalidateRequests = () => {
    revision.current++;
    setIsLoading(false);
    setIsAssistantLoading(false);
  };

  const resetAnalysis = () => {
    setAiAnalysis(null);
    setAssistantResult(null);
    setCurrentTitle(null);
  };

  const setInputText = (value) => {
    const text = normalize(typeof value === 'function' ? value(inputText) : value);
    invalidateRequests();
    setInput({ text });
    setMistakes([]);
    if (!text.trim()) setIgnoredMistakes([]);
    setOutputText('');
    resetAnalysis();
  };

  const setSelectedMode = mode => {
    if (mode === selectedMode) return;
    invalidateRequests();
    setInput({ text: inputText });
    setMistakes([]);
    setOutputText('');
    changeMode(mode);
  };

  const setOutputLang = lang => {
    if (lang === outputLang) return;
    invalidateRequests();
    setInput({ text: inputText });
    setOutputText('');
    changeLanguage(lang);
  };

  const getStats = (text) => {
    const chars = text.length;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    return `Слів: ${words} | Символів: ${chars}`;
  };

  const handleClear = () => {
    setLastInputText(inputText);
    setInputText('');
    setUploadedFile(null);
    setViewMode('text');
    setZoom(1.0);
  };

  const handleUndo = () => {
    if (lastInputText !== null) {
      const current = inputText;
      setInputText(lastInputText);
      setLastInputText(current);
    }
  };

  // Завантажити з історії
  const loadFromHistory = (item) => {
    setUploadedFile(null);
    setViewMode('text');
    setZoom(1.0);
    setLastInputText(null);
    changeMode(item.mode || 'analyze');
    setInputText(item.inputText || '');
    setOutputText(item.outputText || '');
    setAiAnalysis(item.aiAnalysis || null);
    setMistakes(item.mistakes || []);
    setIgnoredMistakes([]);
    setCurrentTitle(item.title || null);

    if (item.assistantResult) {
      setIsAssistantOpen(true);
      setAssistantResult(item.assistantResult);
    } else {
      setAssistantResult(null);
    }
  };

  const handleMainAction = async () => {
    if (!inputText.trim()) return;
    invalidateRequests();
    setIsLoading(true);
    setAiAnalysis(null);
    setAssistantResult(null);
    const version = revision.current;
    try {
      let finalOutput = '';
      let analysisData = null;

      if (selectedMode === 'analyze') {
        const data = await api.checkGrammar(inputText);
        if (version !== revision.current) return;
        setMistakes(data.result.mistakes || []);
        finalOutput = data.result.style_improved;
        setOutputText(finalOutput);
        if (data.ai_analysis) {
          analysisData = data.ai_analysis;
          setAiAnalysis(analysisData);
        }
        setCurrentTitle(data.title || null);
        // Save to history
        addHistoryItem({
          mode: 'analyze',
          actionLabel: '🪄 Аналіз',
          inputText,
          outputText: finalOutput,
          aiAnalysis: analysisData,
          mistakes: data.result.mistakes,
          title: data.title || null
        });
      } else if (selectedMode === 'translate') {
        const data = await api.translate(inputText, outputLang);
        if (version !== revision.current) return;
        finalOutput = data.processed_text;
        setOutputText(finalOutput);

        if (data.corrected_text && data.corrected_text !== inputText) {
          resetAnalysis();
          setInput({ text: normalize(data.corrected_text), processed: true });
        }

        // Save to history
        addHistoryItem({
          mode: 'translate',
          actionLabel: '🌐  Переклад',
          inputText: data.corrected_text || inputText,
          outputText: finalOutput,
        });
      }
    } catch (error) {
      if (version !== revision.current) return;
      console.error(error);
      setOutputText("Помилка обробки запиту.");
    } finally {
      if (version === revision.current) setIsLoading(false);
    }
  };

  const handleResultAction = async (actionFunction, actionLabel) => {
    if (!outputText) return;
    setIsLoading(true);
    const version = revision.current;
    try {
      const data = await actionFunction(outputText);
      if (version !== revision.current) return;
      const newOutput = data.processed_text;
      setOutputText(newOutput);

      addHistoryItem({
        mode: selectedMode,
        actionLabel: actionLabel,
        inputText: inputText,
        outputText: newOutput,
        aiAnalysis: aiAnalysis,
        mistakes: mistakes,
        title: currentTitle
      });
    } catch (error) {
      if (version !== revision.current) return;
      console.error(error);
      alert("Помилка обробки тексту.");
    } finally {
      if (version === revision.current) setIsLoading(false);
    }
  };

  const handleAssistantDescribe = async () => {
    if (!inputText.trim()) return;
    if (inputText.length > 5000) {
      alert("Текст занадто довгий для обробки (ліміт 5000 символів)");
      return;
    }
    setIsAssistantLoading(true);
    setAssistantResult(null);
    const version = revision.current;
    try {
      const data = await api.describeText(inputText);
      if (version !== revision.current) return;
      const result = { type: 'describe', text: data.processed_text };
      setAssistantResult(result);

      addHistoryItem({
        mode: selectedMode,
        actionLabel: '📄 Короткий опис',
        inputText: inputText,
        outputText: outputText,
        aiAnalysis: aiAnalysis,
        mistakes: mistakes,
        assistantResult: result,
        title: currentTitle
      });
    } catch (error) {
      if (version !== revision.current) return;
      console.error(error);
      setAssistantResult({ type: 'error', text: 'Помилка генерації опису.' });
    } finally {
      if (version === revision.current) setIsAssistantLoading(false);
    }
  };

  const handleAssistantKeywords = async () => {
    if (!inputText.trim()) return;
    if (inputText.length > 5000) {
      alert("Текст занадто довгий для обробки (ліміт 5000 символів)");
      return;
    }
    setIsAssistantLoading(true);
    setAssistantResult(null);
    const version = revision.current;
    try {
      const data = await api.getKeywords(inputText);
      if (version !== revision.current) return;
      const result = { type: 'keywords', text: data.processed_text };
      setAssistantResult(result);

      addHistoryItem({
        mode: selectedMode,
        actionLabel: '🔑 Ключові слова',
        inputText: inputText,
        outputText: outputText,
        aiAnalysis: aiAnalysis,
        mistakes: mistakes,
        assistantResult: result,
        title: currentTitle
      });
    } catch (error) {
      if (version !== revision.current) return;
      console.error(error);
      setAssistantResult({ type: 'error', text: 'Помилка генерації ключових слів.' });
    } finally {
      if (version === revision.current) setIsAssistantLoading(false);
    }
  };

  const handleAssistantImprove = async () => {
    if (!inputText.trim() || isLoading) return;
    if (inputText.length > 5000) {
      alert("Текст занадто довгий для обробки (ліміт 5000 символів)");
      return;
    }
    invalidateRequests();
    setIsLoading(true);
    const version = revision.current;
    try {
      const data = await api.checkGrammar(inputText);
      if (version !== revision.current) return;
      const newOutput = data.result.style_improved;

      setLastInputText(inputText);

      addHistoryItem({
        mode: selectedMode,
        actionLabel: '📝 Оригінал до покращення',
        inputText: inputText,
        outputText: outputText,
        aiAnalysis: aiAnalysis,
        mistakes: mistakes,
        assistantResult: assistantResult,
        title: currentTitle
      });

      if (selectedMode === 'analyze') {
        setInputText(newOutput);
      } else {
        setOutputText(newOutput);
      }

      addHistoryItem({
        mode: selectedMode,
        actionLabel: '✨ Покращення',
        inputText: selectedMode === 'analyze' ? newOutput : inputText,
        outputText: selectedMode === 'analyze' ? '' : newOutput,
        ...(selectedMode !== 'analyze' && { aiAnalysis, mistakes, assistantResult, title: currentTitle })
      });
    } catch (error) {
      if (version !== revision.current) return;
      console.error(error);
      if (selectedMode === 'analyze') {
        alert("Помилка покращення тексту.");
      } else {
        setOutputText("Помилка покращення тексту.");
      }
    } finally {
      if (version === revision.current) setIsLoading(false);
    }
  };

  const handleEditorAction = async (actionFunction, actionLabel) => {
    if (!inputText.trim()) return;
    if (inputText.length > 5000) {
      alert("Текст занадто довгий для обробки (ліміт 5000 символів)");
      return;
    }
    setLastInputText(inputText);

    addHistoryItem({
      mode: selectedMode,
      actionLabel: `📝 Оригінал до ${actionLabel.toLowerCase()}`,
      inputText: inputText,
      outputText: outputText,
      aiAnalysis: aiAnalysis,
      mistakes: mistakes,
      assistantResult: assistantResult,
      title: currentTitle
    });

    setIsLoading(true);
    const version = revision.current;
    try {
      const data = await actionFunction(inputText);
      if (version !== revision.current) return;
      const newInputText = data.processed_text;
      setInputText(newInputText);

      addHistoryItem({
        mode: selectedMode,
        actionLabel: actionLabel,
        inputText: newInputText
      });
    } catch (error) {
      if (version !== revision.current) return;
      console.error(error);
      alert("Помилка обробки тексту.");
    } finally {
      if (version === revision.current) setIsLoading(false);
    }
  };

  useEffect(() => {
    const { text, processed } = input;
    if (selectedMode !== 'analyze' || processed || !text.trim() || text.length > 5000) return;

    const version = revision.current;
    const checkTimeout = setTimeout(async () => {
      if (version !== revision.current) return;
      try {
        const data = await api.fastCheck(text);
        if (version === revision.current) setMistakes(data.mistakes || []);
      } catch (error) {
        if (version === revision.current) console.error("Fast check error:", error);
      }
    }, 800);

    return () => clearTimeout(checkTimeout);
  }, [input, selectedMode]);

  useEffect(() => {
    const { text, processed } = input;
    if (selectedMode !== 'translate' || processed || !text.trim()) return;

    const version = revision.current;
    const translateTimeout = setTimeout(async () => {
      if (version !== revision.current) return;
      if (text.length > 5000) {
        setOutputText("Помилка: перевищено ліміт 5000 символів.");
        return;
      }
      setIsLoading(true);
      try {
        const data = await api.translate(text, outputLang);
        if (version !== revision.current) return;
        const finalInput = normalize(data.corrected_text || text);
        setOutputText(data.processed_text);
        if (finalInput !== text) {
          // Цей переклад уже відповідає виправленому оригіналу.
          resetAnalysis();
          setInput({ text: finalInput, processed: true });
        }
        if (text.trim().length > 10 && data.processed_text) {
          addHistoryItem({
            mode: 'translate',
            inputText: finalInput,
            outputText: data.processed_text,
          }, true);
        }
      } catch (error) {
        if (version !== revision.current) return;
        console.error(error);
        setOutputText("Помилка перекладу.");
      } finally {
        if (version === revision.current) setIsLoading(false);
      }
    }, 2000);

    return () => clearTimeout(translateTimeout);
  }, [input, outputLang, selectedMode, addHistoryItem]);

  const handleFileUploadAction = async (file) => {
    if (file.name.toLowerCase().endsWith('.txt')) {
      invalidateRequests();
      const version = revision.current;
      try {
        const text = await file.text();
        if (version !== revision.current) return;
        setUploadedFile(null);
        setViewMode('text');
        setLastInputText(null);
        setIgnoredMistakes([]);
        setInputText(text);
      } catch (error) {
        if (version !== revision.current) return;
        console.error('Error reading file:', error);
        alert('Помилка читання файлу');
      }
      return;
    }

    setInputText('');
    setLastInputText(null);
    const version = revision.current;
    setIsLoading(true);
    changeMode('analyze');
    const fileType = file.name.toLowerCase().endsWith('.docx') ? 'docx' : 'pdf';
    setUploadedFile({ id: version, name: file.name, type: fileType, file });
    setViewMode(window.innerWidth < 768 ? 'text' : 'document');
    setZoom(1.0);

    try {
      const data = await api.analyzeFile(file);
      if (version !== revision.current) return;
      if (data.original_text.length >= 5000) {
        alert("Зверніть увагу: завантажений файл містить більше 5000 символів. Для стабільної роботи системи оброблено лише перші 5000 символів.");
      }
      // /analyze/file уже повернув перевірку того самого тексту.
      setInput({ text: normalize(data.original_text), processed: true });
      setOutputText(data.spellcheck.style_improved + "\n\n--- Короткий зміст ---\n" + data.summary);
      setMistakes(data.spellcheck.mistakes || []);
    } catch (error) {
      if (version !== revision.current) return;
      console.error('Error analyzing file:', error);
      alert('Помилка аналізу файлу');
      setUploadedFile(null);
      setViewMode('text');
      setInputText(inputText);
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
    inputText, setInputText, outputText, setOutputText,
    isLoading, getStats, handleClear, handleMainAction, handleResultAction, handleFileUploadAction,
    selectedMode, setSelectedMode, outputLang, setOutputLang,
    mistakes, isAssistantOpen, setIsAssistantOpen, applyCorrection, dismissMistake,
    aiAnalysis, assistantResult, isAssistantLoading,
    handleAssistantDescribe, handleAssistantKeywords, handleAssistantImprove,
    history, deleteHistoryItem, clearHistory, loadFromHistory,
    uploadedFile, setUploadedFile, viewMode, setViewMode, zoom, setZoom,
    lastInputText, handleUndo, handleEditorAction
  };
};
