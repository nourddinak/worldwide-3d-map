import { createRoot } from 'react-dom/client'
import '@fontsource-variable/overpass'
import './styles/app.css'
import { App } from './app/App.tsx'

createRoot(document.getElementById('root')!).render(<App />)
