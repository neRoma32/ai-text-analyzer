function startWorker() {
  if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined' ||
      !globalThis.crypto?.randomUUID || !globalThis.crypto?.subtle) throw new Error('unsupported')
  return new Worker(new URL('./worker.js', import.meta.url), { type: 'module', name: 'spelling' })
}

export function createClient(start = startWorker) {
  let worker
  let failure
  let sequence = 0
  const pending = new Map()

  function stop(reason = null) {
    // Termination releases the WASM heap, virtual files and both dictionaries together.
    failure = reason
    worker?.terminate()
    worker = null
    for (const resolve of pending.values()) resolve({ error: reason || 'closed' })
    pending.clear()
  }

  function request(payload) {
    if (failure) return Promise.resolve({ error: failure })
    return new Promise(resolve => {
      try {
        if (!worker) {
          const current = start()
          worker = current
          current.onerror = current.onmessageerror = () => {
            if (current === worker) stop('worker')
          }
          current.onmessage = ({ data }) => {
            if (current !== worker || !pending.has(data?.id)) return
            if (data.error) return stop(data.error)
            pending.get(data.id)(data)
            pending.delete(data.id)
          }
        }
        const id = ++sequence
        const timeout = setTimeout(() => stop('timeout'), 20000)
        pending.set(id, result => {
          clearTimeout(timeout)
          resolve(result)
        })
        worker.postMessage({ ...payload, id })
      } catch (error) {
        stop(error.message === 'unsupported' ? 'unsupported' : 'worker')
        resolve({ error: failure })
      }
    })
  }
  return { request, stop }
}
