/// <reference types="vite/client" />

interface MicroAppRuntime {
  getData?: () => Record<string, unknown>
  addDataListener?: (listener: (data?: Record<string, unknown>) => void, autoTrigger?: boolean) => void
  removeDataListener?: (listener: (data?: Record<string, unknown>) => void) => void
  dispatch?: (data: unknown) => void
}

interface Window {
  __MICROI_RUNTIME_ENDPOINT__?: Record<string, unknown>
  __MICROI_APP_CONTEXT__?: Record<string, unknown>
  microApp?: MicroAppRuntime
}
