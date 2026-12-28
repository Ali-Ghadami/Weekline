import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import type { Command, Snapshot } from '../shared/model'

interface Pending {
  resolve: (value: any) => void
  reject: (reason: Error) => void
}
export class Client {
  private readonly worker: Worker
  private serial = 0
  private pending = new Map<number, Pending>()
  private stopped: Error | null = null
  constructor(
    path: string,
    private onChange: () => void,
  ) {
    this.worker = new Worker(join(__dirname, 'worker.cjs'), { workerData: path })
    this.worker.on('message', ({ id, result, error }) => {
      const promise = this.pending.get(id)
      this.pending.delete(id)
      if (error) promise?.reject(new Error(error))
      else promise?.resolve(result)
    })
    this.worker.on('error', (error) =>
      this.stop(error instanceof Error ? error : new Error(String(error))),
    )
    this.worker.on('exit', () =>
      this.stop(new Error('The local database has closed. Restart Weekline to reconnect.')),
    )
  }
  private stop(error: Error) {
    this.stopped ??= error
    this.pending.forEach((p) => p.reject(error))
    this.pending.clear()
  }
  private request<T>(type: string, value?: unknown): Promise<T> {
    if (this.stopped) return Promise.reject(this.stopped)
    return new Promise((resolve, reject) => {
      const id = ++this.serial
      this.pending.set(id, { resolve, reject })
      this.worker.postMessage({ id, type, value })
    })
  }
  snapshot(anchor?: string) {
    return this.request<Snapshot>('snapshot', anchor)
  }
  async execute(command: Command) {
    await this.request<void>('execute', command)
    this.onChange()
  }
  async close() {
    if (!this.stopped) await this.request<void>('close').catch(() => undefined)
    await this.worker.terminate()
  }
}
