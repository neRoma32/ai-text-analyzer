# AI Text Analyzer · Frontend

Для [браузерної перевірки P19](../README.md#p19) достатньо Frontend. Для LanguageTool, імпорту й експорту документів, перекладу та генерації виконайте [встановлення і запуск Backend](../README.md#передумови) на `127.0.0.1:8000`. Для запуску Frontend з кореня клону в PowerShell виконайте

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Відкрийте [редактор](http://127.0.0.1:5173). Для повторного запуску зі встановленими залежностями пропустіть `npm.cmd ci`. Ця команда заново створює `node_modules` за lock-файлом. Для зупинки натисніть Ctrl+C.

У каталозі `frontend` доступні `npm.cmd run lint` та `npm.cmd run build`. Збірка потрапляє в ігнорований каталог `dist`. [Сценарії перевірки](../docs/TESTING.md) використовують вигадані тексти й не потребують хмарного ключа.
