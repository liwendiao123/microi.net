/// <reference types="vite/client" />

interface MicroAppRuntime {
  getData?: () => Record<string, unknown>
  addDataListener?: (listener: (data?: Record<string, unknown>) => void, autoTrigger?: boolean) => void
  removeDataListener?: (listener: (data?: Record<string, unknown>) => void) => void
  dispatch?: (data: unknown) => void
}

interface Window {
  microApp?: MicroAppRuntime
}
