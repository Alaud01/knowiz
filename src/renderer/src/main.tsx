import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App'
import { applyTheme, systemTheme } from './lib/theme'
import { installWindowDrag } from './lib/windowDrag'

applyTheme(systemTheme()) // before first paint, so there is no flash of the wrong theme
installWindowDrag()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
