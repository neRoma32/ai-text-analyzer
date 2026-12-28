import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';

function loadHistory(key) {
  try {
    const items = JSON.parse(localStorage.getItem(key) || '[]');
    return { key, items: Array.isArray(items) ? items : [] };
  } catch (error) {
    console.error('Failed to load history from localStorage', error);
    return { key, items: [] };
  }
}

export const useHistory = (mode = 'analyze') => {
  const { currentUser } = useAuth();
  const historyKey = `textAnalyzerHistory_${mode}_${currentUser?.id ?? 'guest'}`;
  const [history, setHistory] = useState(() => loadHistory(historyKey));

  // Змінюємо список до показу нового режиму, не записуючи чужу історію під новим ключем.
  if (history.key !== historyKey) {
    setHistory(loadHistory(historyKey));
  }

  useEffect(() => {
    if (!history.changed) return;
    try {
      localStorage.setItem(history.key, JSON.stringify(history.items));
    } catch (error) {
      console.error('Failed to save history to localStorage', error);
    }
  }, [history]);

  // Стабільна залежність автоперекладу. Дублі перевіряємо за актуальним списком.
  const addHistoryItem = useCallback((item, skipDuplicate = false) => {
    const newItem = {
      // Оригінал і покращення можуть зберегтися в одну мілісекунду.
      id: crypto.randomUUID?.() ?? Date.now().toString(),
      timestamp: new Date().toISOString(),
      ...item
    };
    setHistory(prev => {
      if (prev.key !== historyKey) return prev;
      if (skipDuplicate && prev.items[0]?.inputText === item.inputText) return prev;
      return { key: historyKey, items: [newItem, ...prev.items].slice(0, 50), changed: true };
    });
  }, [historyKey]);

  const deleteHistoryItem = (id) => {
    setHistory(prev => ({
      ...prev, items: prev.items.filter(item => item.id !== id), changed: true
    }));
  };

  const clearHistory = () => {
    setHistory({ key: historyKey, items: [], changed: true });
  };

  return { history: history.items, addHistoryItem, deleteHistoryItem, clearHistory };
};
