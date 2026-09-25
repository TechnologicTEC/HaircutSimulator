import { defineConfig, loadEnv } from 'vite';
import type { Plugin, ProxyOptions } from 'vite';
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

// Studio reaches its Hugging Face Space through this path on the dev server
// (SPEC §6: local only, the developer's own token). The proxy adds the token on
// the Node side, from HF_TOKEN in .env.local (gitignored by `*.local`), so it
// never reaches the page or a build. HF_TOKEN has no VITE_ prefix on purpose:
// Vite exposes only VITE_* variables to client code.
//
// Mirror never uses this path: no frame leaves the device in Mirror mode
// (privacy-boundary skill).
const STUDIO_PREFIX = '/studio-space';
// Until the Studio Space exists (piece 2), the default target is the billing
// probe, which has identity / quota_check / burn and no image input.
// STUDIO_SPACE_URL in .env.local overrides it.
const DEFAULT_STUDIO_SPACE = 'https://delta247-haircut-billing-probe.hf.space';

function studioProxy(target: string, token: string): ProxyOptions {
  return {
    target,
    changeOrigin: true,
    rewrite: (path) => path.slice(STUDIO_PREFIX.length) || '/',
    configure: (proxy) => {
      proxy.on('proxyReq', (proxyReq) => {
        // The token is the only identity sent upstream. Nothing from the
        // browser (cookies, the localhost origin, the page address) goes on.
        proxyReq.removeHeader('cookie');
        proxyReq.removeHeader('origin');
        proxyReq.removeHeader('referer');
        proxyReq.setHeader('Authorization', `Bearer ${token}`);
      });
    },
  };
}

// When the proxy is off, Studio calls are refused here with the reason, rather
// than passed on unsigned: an unsigned call to a public Space would silently
// bill the network's logged-out allowance instead of the account.
function studioProxyOff(reason: string): Plugin {
  return {
    name: 'studio-proxy-off',
    configureServer(server) {
      server.middlewares.use(STUDIO_PREFIX, (_req, res) => {
        res.statusCode = 503;
        res.setHeader('Content-Type', 'text/plain');
        res.end(`Studio proxy is off: ${reason}`);
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const lan = mode === 'lan';
  const env = loadEnv(mode, process.cwd(), '');
  const token = env.HF_TOKEN;
  const space = env.STUDIO_SPACE_URL || DEFAULT_STUDIO_SPACE;

  // dev:lan serves the app to the whole LAN, and the proxy would let any device
  // on it spend the account's quota, so it is never on in that mode.
  const proxyOff = lan
    ? 'dev:lan serves the whole LAN, and the proxy spends the account quota'
    : !token
      ? 'HF_TOKEN is not set in .env.local'
      : null;

  return {
    plugins: [react(), ...(lan ? [basicSsl()] : []), ...(proxyOff ? [studioProxyOff(proxyOff)] : [])],
    server: {
      port: 5173,
      proxy: proxyOff ? undefined : { [STUDIO_PREFIX]: studioProxy(space, token) },
    },
    build: {
      target: 'es2022',
    },
  };
});
