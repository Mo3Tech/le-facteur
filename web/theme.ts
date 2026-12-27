import { stored } from './storage.ts'

export type ThemeChoice = 'system' | 'light' | 'dark'

const system = window.matchMedia('(prefers-color-scheme: dark)')
const choice = stored<ThemeChoice>('theme', 'system')

function apply(): void {
  const value = choice.get()
  document.documentElement.dataset.theme = value === 'system' ? (system.matches ? 'dark' : 'light') : value
}

export function startTheme(): void {
  apply()
  system.addEventListener('change', apply)
}

export const getTheme = (): ThemeChoice => choice.get()

export function setTheme(value: ThemeChoice): void {
  choice.set(value)
  apply()
}
