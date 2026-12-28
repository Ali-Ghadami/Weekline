import { parentPort, workerData } from 'node:worker_threads'
import { Store } from './store'

const store = new Store(workerData)
const port = parentPort!
port.on('message', ({ id, type, value }) => {
  try {
    let result
    switch (type) {
      case 'snapshot':
        result = store.snapshot(value)
        break
      case 'execute':
        store.execute(value)
        break
      case 'close':
        store.close()
        break
      default:
        throw new Error('Unsupported request.')
    }
    port.postMessage({ id, result })
    if (type === 'close') port.close()
  } catch (error) {
    port.postMessage({
      id,
      error: error instanceof Error ? error.message : 'Could not save your changes.',
    })
  }
})
