import { useSyncExternalStore } from 'react'
import { desktop } from './desktop.ts'
import { stored } from './storage.ts'

export type ThemeChoice = 'system' | 'light' | 'dark'

const system = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()
const choice = stored<ThemeChoice>('theme', 'system')

function apply(): void {
  const value = choice.get()
  document.documentElement.dataset.theme = value === 'system' ? (system.matches ? 'dark' : 'light') : value
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Thème affiché, pour les composants tiers qui ne lisent pas nos variables. */
export const useShownTheme = (): 'light' | 'dark' =>
  useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')

export function startTheme(): void {
  if (desktop) document.documentElement.dataset.desktop = ''
  desktop?.setTheme(choice.get())
  apply()
  system.addEventListener('change', apply)
}

export const getTheme = (): ThemeChoice => choice.get()

export function setTheme(value: ThemeChoice): void {
  choice.set(value)
  desktop?.setTheme(value)
  apply()
}
