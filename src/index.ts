import type { Context } from '@deepseek-ai/cordis'
import { collectClientDeps } from './utils/host'
import { hoistInjections } from './utils/inject'
import { buildHoistModel } from './utils/registry'

export const name = 'dsh-client-hoist'

export function apply(ctx: Context): void {
  ctx.inject(['clientModules'], (ctx) => {
    ctx.on('webserver/index-inject', (table) => {
      table.push(...hoistInjections(buildHoistModel(collectClientDeps(ctx.clientModules))))
    })
  })
}
