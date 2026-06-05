import React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ComposeWindowRoot } from './components/ComposeWindowRoot'
import './styles.css'

// Detached compose window: the main process loads the renderer at the '#compose' hash route. Flag it
// BEFORE the store initializes so openCompose's guard (and the self-close on send/discard) fire, then
// render the compose-only root instead of the full app.
const isComposeWindow = window.location.hash.includes('compose')
if (isComposeWindow) {
  ;(window as unknown as { __composeWindow?: boolean }).__composeWindow = true
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{isComposeWindow ? <ComposeWindowRoot /> : <App />}</React.StrictMode>
)
