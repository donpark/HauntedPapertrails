import { defineConfig } from 'vite';
import { attachRooms } from './server/rooms.js';

// The multiplayer rooms (server/rooms.js) ride on Vite's own HTTP server in dev and preview, on /mp.
// Rooms live in memory there; `npm start` (server/index.js) also saves them to disk.
const rooms = {
  name: 'papertrails-rooms',
  configureServer(server) { if (server.httpServer) attachRooms(server.httpServer); },
  configurePreviewServer(server) { if (server.httpServer) attachRooms(server.httpServer); },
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
