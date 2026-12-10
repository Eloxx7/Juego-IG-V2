import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// HTTPS con certificado autofirmado: WebXR exige contexto seguro para abrirse en el Quest.
export default defineConfig({
  plugins: [basicSsl()],
  server: { host: true, https: true },
  base: './',
});
