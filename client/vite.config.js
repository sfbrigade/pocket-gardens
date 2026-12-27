import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      src: '/src',
      components: '/src/Components',
    }
  },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              groups: [
                { name: 'maplibre', test: /node_modules[\\/]maplibre-gl[\\/]/, priority: 30 },
                { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/, priority: 20 },
                { name: 'query', test: /node_modules[\\/]@tanstack[\\/]/, priority: 10 },
              ],
            },
          },
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://0.0.0.0:3000',
      }
    }
  }
});
