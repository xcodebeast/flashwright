import { web } from '@e2e-dev/web';
import { defineConfig } from 'e2e';

export default defineConfig({
  targets: [{
    name: 'web',
    engine: web({ app: { url: process.env.APP_URL! }, viewport: { width: 1280, height: 720 } }),
  }],
  workers: Number(process.env.WORKERS),
  retries: 0,
  reporters: ['dot'],
  trace: 'off',
  video: 'off',
  telemetry: false,
});
