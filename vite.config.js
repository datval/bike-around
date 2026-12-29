import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: '::',
    allowedHosts: true,
  },
  preview: {
    host: '::',
    port: 5175,
    strictPort: true,
    allowedHosts: true,
  },
});
