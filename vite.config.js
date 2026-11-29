import { defineConfig } from 'vite';
import { attachRooms } from './server/rooms.js';
import { createMediaHandler } from './server/media.js';

// The multiplayer rooms (server/rooms.js) and dropped pictures (server/media.js) ride on Vite's own HTTP server in dev
// and preview, on /mp and /mp/media.
// Rooms live in memory there; `npm start` (server/index.js) also saves them to disk.
const rooms = {
  name: 'papertrails-rooms',
  configureServer(server) { if (server.httpServer) attachRooms(server.httpServer); server.middlewares.use(createMediaHandler()); },
  configurePreviewServer(server) { if (server.httpServer) attachRooms(server.httpServer); server.middlewares.use(createMediaHandler()); },
};

export default defineConfig({
  base: './',
  plugins: [rooms],
  server: { port: 5273, host: '127.0.0.1', open: false },
  preview: { port: 4273, host: '127.0.0.1', open: false },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1500,
  },
});
