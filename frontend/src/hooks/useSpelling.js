import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { createClient } from '../spelling/client'
import { checkBrowser, suggestionCache } from '../spelling/check'
import { editPersonal, personalKeys, readPersonal } from '../spelling/personal'

export function useSpelling(enabled) {
  const { currentUser } = useAuth()
  const [client] = useState(() => createClient())
  const [cache] = useState(() => suggestionCache(client))
  const [engine, setEngine] = useState('browser')
  const [language, setLanguage] = useState('auto')
  const [personal, setPersonal] = useState(() => readPersonal(currentUser?.id, false))
  const keys = useMemo(() => personalKeys(personal), [personal])
  const browser = engine === 'browser'

  useEffect(() => {
    if (browser && enabled) return () => {
      cache.clear()
      client.stop()
    }
  }, [browser, enabled, client, cache])

  const check = useCallback((document, text) => checkBrowser(client, document, text, language, keys),
    [client, language, keys])

  function edit(language, word, remove) {
    const next = editPersonal(personal, language, word, remove)
    if (next.error) return next.error
    setPersonal(next)
  }

  return { browser, engine, setEngine, language, setLanguage, personal, edit, check,
    lookup: cache.lookup, clearCache: cache.clear,
    reset: client.stop, privacy: value => setPersonal(readPersonal(currentUser?.id, value)) }
}
