import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Serves the interactive demo in `demo/` (which imports the library
// straight from `../src`, so what you see is exactly what ships).
export default defineConfig({
    root: 'demo',
    // Relative asset paths, so the built demo runs from any folder or subpath.
    base: './',
    plugins: [react()],
    build: {
        outDir: '../demo-dist',
        emptyOutDir: true,
    },
});
