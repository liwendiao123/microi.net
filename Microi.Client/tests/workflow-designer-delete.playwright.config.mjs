import { defineConfig } from '@playwright/test';
import path from 'node:path';

const output = path.resolve(process.env.PW_WORKFLOW_DELETE_OUTPUT || '../.tmp/microi-e2e/workflow-designer-delete');
export default defineConfig({
    testDir: '.',
    testMatch: 'workflow-designer-delete.e2e.spec.mjs',
    timeout: 180_000,
    workers: 1,
    fullyParallel: false,
    outputDir: path.join(output, 'test-results'),
    reporter: [['list'], ['json', { outputFile: path.join(output, 'playwright-result.json') }]],
    use: {
        browserName: 'chromium',
        channel: process.env.PW_BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
        headless: true,
        viewport: { width: 1920, height: 1080 },
        trace: 'off',
        video: 'off'
    }
});
