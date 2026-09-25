// The server the Studio UI tests run against: the mock Space, and the app's own dev server with
// its real proxy (vite.config.ts) pointed at the mock. Started by playwright.studio.config.ts.
//
// The mock's address and token go into process.env, which Vite's loadEnv ranks above
// .env.local, so a real HF_TOKEN or STUDIO_SPACE_URL there is not used. That is checked, not
// assumed: before the tests may start, a request through the proxy has to reach the mock.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { MOCK_TOKEN, startMockSpace } from './mockSpace.mjs';

export const MOCK_PORT = 5196;
export const APP_PORT = 5198;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

await startMockSpace(MOCK_PORT);
process.env.STUDIO_SPACE_URL = `http://127.0.0.1:${MOCK_PORT}`;
process.env.HF_TOKEN = MOCK_TOKEN;

const server = await createServer({
  root: ROOT,
  configFile: path.join(ROOT, 'vite.config.ts'),
  server: { port: APP_PORT, strictPort: true },
  logLevel: 'error',
});
await server.listen();

const ping = await fetch(`http://localhost:${APP_PORT}/studio-space/__mock/ping`)
  .then((r) => r.text())
  .catch((e) => `unreachable: ${e}`);
if (ping !== 'mock-space') {
  console.error(`The Studio proxy does not reach the mock Space (${ping}); refusing to run tests.`);
  await server.close();
  process.exit(1);
}
console.log(`Studio test server: app on ${APP_PORT}, proxy -> mock Space on ${MOCK_PORT}`);
