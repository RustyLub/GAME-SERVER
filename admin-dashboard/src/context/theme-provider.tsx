import { createContext, useContext, useEffect } from 'react'

type ThemeProviderProps = { children: React.ReactNode }
type ThemeProviderState = {
  defaultTheme: 'light'
  resolvedTheme: 'light'
  theme: 'light'
  setTheme: (_theme: 'light') => void
  resetTheme: () => void
}

const state: ThemeProviderState = {
  defaultTheme: 'light',
  resolvedTheme: 'light',
  theme: 'light',
  setTheme: () => undefined,
  resetTheme: () => undefined,
}
const ThemeContext = createContext<ThemeProviderState>(state)

export function ThemeProvider({ children }: ThemeProviderProps) {
  useEffect(() => {
    const root = document.documentElement
    root.classList.remove('dark')
    root.classList.add('light')
    root.style.colorScheme = 'light'
    const meta = document.querySelector("meta[name='theme-color']")
    meta?.setAttribute('content', '#ffffff')
  }, [])

  return <ThemeContext value={state}>{children}</ThemeContext>
}

// eslint-disable-next-line react-refresh/only-export-components
export const useTheme = () => useContext(ThemeContext)
