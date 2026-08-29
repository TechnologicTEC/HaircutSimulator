import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// On HTTPS: `npm run dev` does NOT need it. localhost is a secure context, so
// getUserMedia is exposed over plain HTTP there, and a self-signed cert would
// only buy a click-through warning on every run.
//
// `npm run dev:lan` is the exception. The camera-testing skill's manual pass
// requires checking Mobile Safari for orientation and inline playback, which
// means loading from a phone over the LAN — and a LAN IP over plain HTTP is not
// a secure context, so navigator.mediaDevices is simply absent. That case needs
// a cert, and only that case.
export default defineConfig(({ mode }) => {
  const lan = mode === 'lan';

  return {
    plugins: [react(), ...(lan ? [basicSsl()] : [])],
    server: {
      port: 5173,
    },
    build: {
      target: 'es2022',
    },
  };
});
