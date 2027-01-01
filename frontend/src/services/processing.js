export const modeNames = {
  local: 'Локальний режим',
  mock: 'Демонстраційний режим',
  cloud: 'Хмарний ШІ',
};

const sourceNames = {
  local: 'Локально',
  mock: 'Демошаблон',
  cloud: 'Google Gemini',
  unavailable: 'Недоступно',
  error: 'Помилка',
};

export function sourceName(info) {
  return sourceNames[info?.source] || 'Походження невідоме';
}

export function resultSource(item) {
  if (!item.processingMode || !item.components) return 'Походження невідоме';
  const labels = Object.entries(item.components).map(([name, info]) => {
    if (name === 'spellcheck') {
      if (info.source === 'browser') return info.code === 'partial' ? 'Браузер · частково' : 'Браузер · Hunspell і правила';
      if (info.source === 'local') return 'LanguageTool';
      return info.code === 'disabled' ? 'Правопис вимкнено' : 'Правопис недоступний';
    }
    if (info.code === 'local') return 'ШІ вимкнено';
    if (info.source === 'unavailable') return 'ШІ недоступний';
    if (info.source === 'error') return info.code === 'template' ? 'Збій шаблону' : 'Збій ШІ';
    return sourceName(info);
  });
  return [...new Set(labels)].join(' · ') || 'Походження невідоме';
}
