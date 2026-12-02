import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Runs the evalU API (server/api.js) inside the Vite dev server,
// so `npm run dev` starts both the app and the backend.
const evaluBackend = () => ({
  name: 'evalu-backend',
  async configureServer(server) {
    // `npm run dev` is for trying evalU on your own computer: demo mode (sample data, password demo1234).
    // Set EVALU_DEMO=0 to try the real-server behaviour with the dev server.
    process.env.EVALU_DEMO ??= '1'
    const { handleApi, startAutomation } = await import('./server/api.js')
    startAutomation()
    server.middlewares.use(async (req, res, next) => {
      if (!(await handleApi(req, res))) next()
    })
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), evaluBackend()],
})
