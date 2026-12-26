import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import { openWorkspace } from './storage/projectStore.ts'
import './styles.css'

const root = createRoot(document.getElementById('root')!)
root.render(<div className="boot" role="status">正在读取本地工程…</div>)
void openWorkspace().then(() => root.render(<StrictMode><App/></StrictMode>))
