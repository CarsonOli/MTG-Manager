import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        // Tesseract requests this exact filename from its configured language directory.
        assetFileNames: asset => asset.names.includes('eng.traineddata.gz')
          ? 'assets/ocr-[hash]/eng.traineddata.gz' : 'assets/[name]-[hash][extname]',
      },
    },
  },
})
