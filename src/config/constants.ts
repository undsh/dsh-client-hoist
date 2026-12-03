export const HOIST_DATA_GLOBAL = '__DSH_CLIENT_HOIST__'
export const HOIST_INSTALL_GLOBAL = '__DSH_CLIENT_HOIST_INSTALL__'

export const PLATFORM_SPECIFIERS = ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'] as const
export const PLATFORM_SCOPE = '@deepseek-ai/'

export const PLATFORM_MODULES: (string | RegExp)[] = [
  ...PLATFORM_SPECIFIERS,
  /^react\//u,
  /^react-dom\//u,
  /^@deepseek-ai\//u,
]

export function isPlatformModule(specifier: string): boolean {
  return PLATFORM_SPECIFIERS.includes(specifier as typeof PLATFORM_SPECIFIERS[number]) || specifier.startsWith(PLATFORM_SCOPE)
}
