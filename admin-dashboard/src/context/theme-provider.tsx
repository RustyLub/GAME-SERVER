import { createContext, useContext, useEffect, useState } from 'react'

type Theme = 'dark' | 'light'
type ThemeProviderProps = { children: React.ReactNode }
type ThemeProviderState = {
  defaultTheme: Theme
  resolvedTheme: Theme
  theme: Theme
  setTheme: (theme: Theme) => void
  resetTheme: () => void
}

const ThemeContext = createContext<ThemeProviderState | null>(null)

export function ThemeProvider({ children }: ThemeProviderProps) {
  const [theme, setThemeState] = useState<Theme>(() => {
    const saved = window.localStorage.getItem('rustylub-admin-theme-v2')
    return saved === 'light' ? 'light' : 'dark'
  })

  useEffect(() => {
    const root = document.documentElement
    const body = document.body
    root.setAttribute('data-bs-theme', theme)
    body?.setAttribute('data-bs-theme', theme)
    root.classList.toggle('dark', theme === 'dark')
    root.classList.toggle('light', theme === 'light')
    root.style.colorScheme = theme
    window.localStorage.setItem('rustylub-admin-theme-v2', theme)
    document.querySelector("meta[name='theme-color']")?.setAttribute('content', theme === 'dark' ? '#182433' : '#ffffff')
  }, [theme])

  const setTheme = (next: Theme) => setThemeState(next)
  const resetTheme = () => setThemeState('dark')
  const value: ThemeProviderState = { defaultTheme: 'dark', resolvedTheme: theme, theme, setTheme, resetTheme }

  return <ThemeContext value={value}>{children}</ThemeContext>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useTheme = () => {
  const context = useContext(ThemeContext)
  if (!context) throw new Error('useTheme must be used within ThemeProvider')
  return context
}
