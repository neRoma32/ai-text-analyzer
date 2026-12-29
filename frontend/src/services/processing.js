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
    if (name === 'spellcheck') return info.source === 'local' ? 'LanguageTool' : 'Збій правопису';
    if (info.code === 'local') return 'ШІ вимкнено';
    if (info.source === 'unavailable') return 'ШІ недоступний';
    if (info.source === 'error') return info.code === 'template' ? 'Збій шаблону' : 'Збій ШІ';
    return sourceName(info);
  });
  return [...new Set(labels)].join(' · ') || 'Походження невідоме';
}
