import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  worker: { format: 'es' },
  plugins: [
    react(),
    {
      name: 'show-custom-host',
      configureServer(server) {
        server.httpServer?.once('listening', () => {
          setTimeout(() => {
            const port = server.config.server.port || 5173;
            console.log(`  ➜  Custom: \x1b[36mhttp://text-analyzer.local:${port}/\x1b[0m`);
          }, 50); 
        })
      }
    }
  ],
  server: {

    host: true, 
    port: 5173, 
    allowedHosts: ['text-analyzer.local']
  }
})