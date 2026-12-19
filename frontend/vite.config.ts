/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  server: {
    // In development the API is called on the same origin and forwarded to Django.
    proxy: { '/api': 'http://localhost:8000' },
  },
  test: {
    environment: 'node', // component tests opt in to a browser with @vitest-environment jsdom
    setupFiles: ['./src/test/setup.ts'],
    // A fixed zone with daylight saving, so time tests give the same result on every machine.
    env: { TZ: 'America/Chicago' },
  },
})
