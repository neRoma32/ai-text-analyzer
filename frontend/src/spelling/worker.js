import { dictionaries } from './language.js'

let factory
const instances = new Map()
const failed = new Set()

async function readFile(dictionary, ext) {
  const url = new URL(import.meta.env.BASE_URL + 'spell/' + dictionary.name + '.' + ext, self.location.origin)
  const response = await fetch(url, { redirect: 'error', mode: 'same-origin' })
  if (!response.ok) throw new Error('dictionary')
  const bytes = await response.arrayBuffer()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== dictionary[ext]) {
    throw new Error('dictionary')
  }
  return new Uint8Array(bytes)
}

async function load(language) {
  if (instances.has(language)) return instances.get(language)
  if (failed.has(language)) return null
  const dictionary = dictionaries[language]
  const paths = []
  try {
    const files = await Promise.all(['aff', 'dic'].map(ext => readFile(dictionary, ext)))
    for (const [i, file] of files.entries()) {
      paths.push(factory.mountBuffer(file, i ? 'index.dic' : 'index.aff'))
    }
    const instance = factory.create(...paths)
    instances.set(language, instance)
    return instance
  } catch {
    failed.add(language)
    return null
  } finally {
    // Hunspell reads both files during construction.
    paths.forEach(path => factory.unmount(path))
  }
}

async function handle({ id, groups, suggestion }) {
  if (!factory) {
    const { loadModule } = await import('@farscrl/hunspell-wasm')
    factory = await loadModule()
  }
  if (suggestion) {
    const instance = instances.get(suggestion.language)
    self.postMessage({ id, suggestions: instance.suggest(suggestion.word).slice(0, 5) })
    return
  }
  const unknown = {}
  for (const [language, words] of Object.entries(groups)) {
    const instance = await load(language)
    unknown[language] = instance ? words.filter(word => !instance.spell(word)) : null
  }
  self.postMessage({ id, unknown })
}

// Serialize initialization and access to the shared Emscripten file system.
let queue = Promise.resolve()
self.onmessage = ({ data }) => {
  queue = queue.then(() => handle(data)).catch(() => self.postMessage({ id: data.id, error: 'wasm' }))
}
