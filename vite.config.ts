import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
// SECURITY: never inline GEMINI_API_KEY / API_KEY (or any secret) via
// `define` or a VITE_* variable — Vite statically replaces those values in
// the client bundle, so anyone could extract the key. The Gemini key lives
// only in the server environment; the browser calls POST /api/advisor
// (see server_src.cjs and services/geminiService.ts).
export default defineConfig({
  plugins: [react()],
  base: './', // Ensures assets are linked correctly relative to index.html
})
