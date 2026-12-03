import type { Context } from '@deepseek-ai/cordis'
import { HOIST_INSTALL_GLOBAL } from './config/constants'

export const inject = ['modules']

interface ClientModules {
  makeRequire?: unknown
}

type Install = (modules: unknown) => void

export function apply(ctx: Context): void {
  const install = (globalThis as Record<string, unknown>)[HOIST_INSTALL_GLOBAL]
  if (typeof install !== 'function')
    return
  const modules = (ctx as unknown as { modules?: ClientModules }).modules
  ;(install as Install)(modules)
}
