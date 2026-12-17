import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
// Single-file deploy: HTML is inlined and served from D1, so dynamic imports
// must inline into one JS bundle (no separate chunk files to serve).
export default defineConfig({ plugins: [react()], build: { rollupOptions: { output: { inlineDynamicImports: true } } } })
