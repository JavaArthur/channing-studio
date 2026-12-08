'use client'

import { useSyncExternalStore } from 'react'
import { Moon, Sun } from 'lucide-react'
import {
  getClientThemePreference,
  setClientThemePreference,
  subscribeToThemeChange,
  type Theme,
} from '@/lib/appearance'

export function ThemeDropdown({ initialTheme = 'light' }: { initialTheme?: Theme }) {
  const theme = useSyncExternalStore(
    subscribeToThemeChange,
    getClientThemePreference,
    () => initialTheme,
  )
  const next = theme === 'dark' ? 'light' : 'dark'
  return (
    <button
      type="button"
      className="min-h-11 min-w-11 color-mode-toggle"
      onClick={() => setClientThemePreference(next)}
      aria-label={`切换到${next === 'light' ? '白天' : '晚上'}模式`}
      title={`切换到${next === 'light' ? '白天' : '晚上'}模式`}
    >
      {theme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
    </button>
  )
}
