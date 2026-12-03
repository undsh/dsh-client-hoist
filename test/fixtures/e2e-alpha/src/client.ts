import mitt from 'mitt'

interface HoistProbe {
  mitt: unknown[]
  owners: Record<string, unknown>
}

const holder = globalThis as typeof globalThis & { __dshHoistE2E?: HoistProbe }
const probe = (holder.__dshHoistE2E ??= { mitt: [], owners: {} })
probe.mitt.push(mitt)
probe.owners['e2e-alpha'] = mitt

export function apply(): void {}
