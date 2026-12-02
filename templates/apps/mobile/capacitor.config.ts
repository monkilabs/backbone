import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: '{{appId}}',
  appName: '{{projectName}}',
  // Relative to apps/mobile, where `cap` runs; must match vite.config.ts build.outDir.
  webDir: '../../dist/apps/mobile',
};
export default config;
