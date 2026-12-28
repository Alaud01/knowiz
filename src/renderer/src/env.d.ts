/// <reference types="vite/client" />
import type { KnowizApi } from '@shared/types'

declare global {
  interface Window {
    knowiz: KnowizApi
  }
}
