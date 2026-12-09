import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// WebXR exige contexto seguro (HTTPS ou localhost). O plugin gera um
// certificado autoassinado para testar no celular pela rede local.
export default defineConfig({
  base: './',
  plugins: [basicSsl()],
  server: { host: true },
});
