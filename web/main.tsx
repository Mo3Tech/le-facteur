import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { startTheme } from './theme.ts'
import './theme.css'
import './app.css'

startTheme()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
