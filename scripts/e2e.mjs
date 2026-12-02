// Runs Playwright with the browsers kept inside node_modules (PLAYWRIGHT_BROWSERS_PATH=0), the same on every system.
// Install them once with: PLAYWRIGHT_BROWSERS_PATH=0 npx playwright install chromium
import { spawnSync } from 'node:child_process';

const result = spawnSync(process.execPath, ['node_modules/playwright/cli.js', 'test', ...process.argv.slice(2)], {
  stdio: 'inherit', env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: '0' },
});
process.exit(result.status ?? 1);
