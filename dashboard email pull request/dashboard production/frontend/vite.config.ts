import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    // forward /auth, /dashboard, /admin calls to your FastAPI backend
    proxy: {
      '/auth':      'https://aquilabackend2.azurewebsites.net',
      '/dashboard': 'https://aquilabackend2.azurewebsites.net',
      '/admin':     'https://aquilabackend2.azurewebsites.net',
    }
  }
})
