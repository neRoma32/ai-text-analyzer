import { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { HeaderTopBar } from './components/layout/HeaderTopBar';
import { Sidebar } from './components/layout/Sidebar';
import { ProcessingBar } from './components/editor/ProcessingBar';
import { EditorArea } from './components/editor/EditorArea';
import { ResultArea } from './components/result/ResultArea';
import { MistakesPanel } from './components/result/MistakesPanel';
import { useTextAnalyzer } from './hooks/useTextAnalyzer';
import { Login } from './components/auth/Login';
import { Register } from './components/auth/Register';
import { ForgotPassword } from './components/auth/ForgotPassword';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { useAuth } from './context/AuthContext';
import { useTheme } from './context/ThemeContext';

function MainAnalyzerApp() {
  const [isSidebarOpen, setIsSidebarOpen] = useState(window.innerWidth >= 768);

  // Automatically manage sidebar state when crossing breakpoints
  useEffect(() => {
    let prevWidth = window.innerWidth;
    const handleResize = () => {
      const currentWidth = window.innerWidth;
      const wasDesktop = prevWidth >= 768;
      const isDesktop = currentWidth >= 768;
      
      if (wasDesktop !== isDesktop) {
        setIsSidebarOpen(isDesktop);
      }
      prevWidth = currentWidth;
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const {
    processing, changeProcessing, capabilities, result, components, spelling, spell, error,
    inputText,
    setInputText,
    outputText,
    setOutputText,
    isLoading,
    getStats,
    handleClear,
    handleMainAction,
    handleResultAction,
    handleFileUploadAction,
    selectedMode,
    setSelectedMode,
    outputLang,
    setOutputLang,
    mistakes,
    isAssistantOpen,
    setIsAssistantOpen,
    applyCorrection,
    aiAnalysis,
    assistantResult,
    isAssistantLoading,
    handleAssistantDescribe,
    handleAssistantKeywords,
    handleAssistantImprove,
    dismissMistake,
    history,
    deleteHistoryItem,
    clearHistory,
    loadFromHistory,
    uploadedFile, importInfo,
    viewMode,
    setViewMode,
    zoom,
    setZoom,
    lastInputText,
    handleUndo,
    handleEditorAction
  } = useTextAnalyzer();
  if (!capabilities) return <p role="status" className="p-6">Перевіряємо доступні режими…</p>;
  const busy = isLoading || isAssistantLoading;
  const localOnly = processing.mode === 'local';

  return (
    <div className="h-screen w-full flex flex-col bg-background text-text overflow-hidden">
      <HeaderTopBar onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)} />
      
      <div className="flex flex-1 overflow-hidden relative z-10">
        {/* Backdrop for mobile sidebar */}
        {isSidebarOpen && (
          <div 
            className="fixed inset-0 bg-black/20 z-30 md:hidden backdrop-blur-sm"
            onClick={() => setIsSidebarOpen(false)}
          />
        )}

        {/* Sidebar */}
        <div className={`transition-all duration-300 ease-in-out ${isSidebarOpen ? 'w-64 translate-x-0' : 'w-64 -translate-x-full md:w-0'} md:relative absolute top-0 left-0 z-40 h-full flex-shrink-0 overflow-hidden`}>
          <div className="w-64 h-full">
            <Sidebar 
              processing={processing}
              isLoading={busy}
              disabled={!inputText || Array.from(inputText).length > 5000}
              selectedMode={selectedMode}
              setSelectedMode={setSelectedMode}
              onMainAction={handleMainAction}
              isAssistantOpen={isAssistantOpen}
              setIsAssistantOpen={setIsAssistantOpen}
              history={history}
              onDeleteHistoryItem={deleteHistoryItem}
              onClearHistory={clearHistory}
              onLoadHistoryItem={loadFromHistory}
              uploadedFile={uploadedFile}
            />
          </div>
        </div>

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 flex flex-col p-3 md:p-5 overflow-y-auto">
          <ProcessingBar processing={processing} onChange={changeProcessing} capabilities={capabilities}
            error={error} result={result} spelling={spelling} />
          {selectedMode === 'translate' && spell.browser && processing.mode !== 'local' && <p className="mb-2 text-sm">
            Переклад передає текст локальному серверу за кнопкою. Автопереклад вимкнено.
          </p>}
          <div className="flex-auto flex flex-col xl:flex-row gap-4 xl:gap-5 xl:min-h-[680px]">
            {/* Left Column - Input */}
            <div className="flex-auto xl:flex-1 flex flex-col min-w-0 min-h-[620px]">
              <EditorArea
                spell={spell}
                processing={processing}
                spelling={spelling}
                text={inputText}
                setText={setInputText}
                stats={getStats(inputText)}
                onClear={handleClear}
                isLoading={isLoading}
                onFileUploadAction={handleFileUploadAction}
                mistakes={mistakes}
                applyCorrection={applyCorrection}
                dismissMistake={dismissMistake}
                uploadedFile={uploadedFile}
                importInfo={importInfo}
                viewMode={viewMode}
                setViewMode={setViewMode}
                zoom={zoom}
                setZoom={setZoom}
                selectedMode={selectedMode}
                onAction={handleEditorAction}
                onUndo={handleUndo}
                canUndo={lastInputText !== null}
              />
            </div>

            {/* Middle Column - Result */}
            {selectedMode !== 'analyze' && (
              <div className="flex-auto xl:flex-1 flex flex-col min-w-0 min-h-[620px]">
                <ResultArea
                  processing={processing}
                  result={result}
                  manualMock={spell.browser && processing.mode === 'mock'}
                  onTranslate={handleMainAction}
                  text={outputText}
                  setText={setOutputText}
                  stats={getStats(outputText)}
                  isLoading={isLoading}
                  outputLang={outputLang}
                  setOutputLang={setOutputLang}
                  selectedMode={selectedMode}
                  onAction={handleResultAction}
                />
              </div>
            )}

            {/* Right Column - Assistant */}
            {isAssistantOpen && selectedMode === 'analyze' && (
              <div className="w-full xl:w-[400px] flex-shrink-0 flex flex-col h-[720px] xl:h-auto xl:min-h-0">
                <MistakesPanel 
                  browser={spell.browser}
                  components={components}
                  spelling={spelling}
                  result={result}
                  localOnly={localOnly}
                  mistakes={mistakes}
                  inputText={inputText}
                  aiAnalysis={aiAnalysis}
                  assistantResult={assistantResult}
                  isAssistantLoading={busy}
                  onDescribe={handleAssistantDescribe}
                  onKeywords={handleAssistantKeywords}
                  onImprove={handleAssistantImprove}
                  onClose={() => setIsAssistantOpen(false)}
                />
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

function App() {
  const { currentUser } = useAuth();
  const { setTheme, setAccentColor } = useTheme();

  // Load and apply user preferences (theme mode and accent color) upon login
  useEffect(() => {
    if (currentUser) {
      if (currentUser.themeMode) {
        setTheme(currentUser.themeMode);
      }
      if (currentUser.themeAccent) {
        setAccentColor(currentUser.themeAccent);
      }
    }
  }, [currentUser, setTheme, setAccentColor]);

  return (
    <BrowserRouter>
      <Routes>
        {/* Guest only access routes */}
        <Route element={<ProtectedRoute guestOnly={true} />}>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
        </Route>

        {/* Authenticated only access routes */}
        <Route element={<ProtectedRoute />}>
          <Route path="/" element={<MainAnalyzerApp key={currentUser?.id} />} />
        </Route>

        {/* Fallback wildcard router */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
