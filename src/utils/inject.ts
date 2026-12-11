import type { IndexInjection } from '@deepseek-ai/dsh-host-webserver'
import type { HoistModel } from './registry'
import { HOIST_DATA_GLOBAL, HOIST_INSTALL_GLOBAL } from '../config/constants'

const PATCHER_SCRIPT = [
  '(function () {',
  `  var data = globalThis.${HOIST_DATA_GLOBAL}`,
  '  if (!data) return',
  '  function install(modules) {',
  '    if (!modules || typeof modules.makeRequire !== "function") return',
  '    if (modules.makeRequire.__dshClientHoist === true) return',
  '    var original = modules.makeRequire.bind(modules)',
  '    var wrap = function (ownerId, edges, onEdgesChanged) {',
  '      var base = original(ownerId, edges, onEdgesChanged)',
  '      var owned = data.ownerMap[ownerId]',
  '      var require = function (spec) {',
  '        var id = owned && Object.prototype.hasOwnProperty.call(owned, spec) ? owned[spec] : data.defaults[spec]',
  '        return base(id === undefined ? spec : id)',
  '      }',
  '      require.async = base.async',
  '      require.asset = base.asset',
  '      return require',
  '    }',
  '    wrap.__dshClientHoist = true',
  '    modules.makeRequire = wrap',
  '  }',
  `  globalThis.${HOIST_INSTALL_GLOBAL} = install`,
  '  function attach(facade) {',
  '    if (!facade || typeof facade.create !== "function" || facade.__dshClientHoist === true) return',
  '    var create = facade.create',
  '    facade.create = function (options) {',
  '      var modules = create.call(this, options)',
  '      install(modules)',
  '      return modules',
  '    }',
  '    facade.__dshClientHoist = true',
  '  }',
  '  var facade = globalThis.__ModuleLoader__',
  '  if (facade) { attach(facade); return }',
  '  var pending = {',
  '    mode: "queue",',
  '    pendingQueue: [],',
  '    load: function (registration) { pending.pendingQueue.push(registration) },',
  '    create: function () { throw new Error("dsh-client-hoist: the module system was created before the shell facade was installed") }',
  '  }',
  '  Object.defineProperty(globalThis, "__ModuleLoader__", {',
  '    configurable: true,',
  '    get: function () { return pending },',
  '    set: function (next) {',
  '      var queued = pending.pendingQueue.splice(0)',
  '      Object.defineProperty(globalThis, "__ModuleLoader__", { configurable: true, writable: true, value: next })',
  '      for (var index = 0; index < queued.length; index++) next.load(queued[index])',
  '      attach(next)',
  '    }',
  '  })',
  '})()',
].join('\n')

export function groupUrl(group: { owner: string, file: string, rev: string }): string {
  return `plugins/${group.owner}/${group.file}?rev=${group.rev}`
}

export function hoistInjections(model: HoistModel): IndexInjection[] {
  if (model.groups.length === 0)
    return []
  const rows: IndexInjection[] = model.groups.map(group => ({
    kind: 'script-preload',
    src: groupUrl(group),
  }))
  rows.push({
    kind: 'global',
    name: HOIST_DATA_GLOBAL,
    value: { ownerMap: model.ownerMap, defaults: model.defaults },
  })
  rows.push({ kind: 'script', placement: 'head', text: PATCHER_SCRIPT })
  for (const group of model.groups)
    rows.push({ kind: 'script-src', placement: 'head', src: groupUrl(group) })
  return rows
}

export const HOIST_PATCHER_SCRIPT = PATCHER_SCRIPT
