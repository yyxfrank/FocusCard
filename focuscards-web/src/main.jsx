import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import AuthGate from './components/AuthGate.jsx'
import { LanguageProvider } from './locale/LanguageProvider.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <LanguageProvider>
      <AuthGate>{(user, accountBar, accountMessage) =>
        <App key={user.id} user={user} accountBar={accountBar} accountMessage={accountMessage} />}</AuthGate>
    </LanguageProvider>
  </StrictMode>,
)
