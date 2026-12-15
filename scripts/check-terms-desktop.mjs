import { build } from 'esbuild';
import { webkit } from 'playwright';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const dir = process.cwd();
mkdirSync('outputs/terms', { recursive: true });
const result = await build({
  stdin: {
    contents:
      "import React from 'react';import {createRoot} from 'react-dom/client';import Terms from './src/pages/TermsManagement.jsx';createRoot(document.querySelector('#app')).render(<Terms/>);",
    resolveDir: dir,
    loader: 'jsx',
  },
  bundle: true,
  write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
  alias: { '@': dir + '/src' },
  plugins: [
    {
      name: 'mock',
      setup(b) {
        b.onResolve({ filter: /appClient$/ }, () => ({ namespace: 'mock', path: 'client' }));
        b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
          contents: 'export const appClient={functions:{invoke:async(_,body)=>({data:window.fixture})}}',
        }));
      },
    },
  ],
});
const browser = await webkit.launch();
try {
  const p = await browser.newPage({ viewport: { width: 1500, height: 980 } });
  p.setDefaultTimeout(3000);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.route('**/*', (r) => r.abort());
  await p.setContent('<div id="app"></div>');
  await p.addStyleTag({
    content: readFileSync('dist/assets/' + readdirSync('dist/assets').find((x) => /^index-.*css$/.test(x)), 'utf8'),
  });
  await p.evaluate(() => {
    window.fixture = {
      userId: 'm',
      users: [{ id: 'm', name: 'Vincent' }],
      manager: true,
      notifications: [],
      references: [],
      agreements: [
        {
          id: 'a',
          ownerId: 'm',
          title: 'Marine fuel agreement',
          customer: 'Example customer · Preview',
          entities: ['FC HK'],
          versions: [
            {
              id: 'v',
              label: 'V1',
              clauses: [
                {
                  id: 'c',
                  number: '9.4',
                  title: 'Withholding',
                  text: 'The buyer may withhold the disputed amount.',
                  assessment: {
                    risk: 'Critical',
                    reasoning: 'Exposure while the claim remains open.',
                    references: [
                      { sourceId: 'bimco:8', quote: 'Payment in full.' },
                      { sourceId: 'gtc:11', quote: 'Payment terms.' },
                    ],
                  },
                },
              ],
            },
          ],
          events: [],
          jobs: [],
          outputs: [],
          decisions: [],
          files: [],
          renewals: [],
          checks: [],
          approvals: [],
          drafts: [],
        },
      ],
    };
  });
  await p.addScriptTag({ content: result.outputFiles[0].text });
  await p.getByText('Marine fuel agreement', { exact: true }).click();
  await p.screenshot({ path: 'outputs/terms/review.png', fullPage: true });
  for (const name of ['Workspace', 'Comparison', 'FC decision']) {
    await p.getByRole('button', { name: '? ' + name + ' help' }).click();
    assert(await p.locator('dialog[open] table').isVisible());
    if (name === 'Comparison') await p.screenshot({ path: 'outputs/terms/help.png' });
    await p.keyboard.press('Escape');
    await p.locator('dialog[open]').waitFor({ state: 'hidden' });
  }
  for (const name of [
    'History',
    'Outputs',
    'Entities',
    'Lifecycle',
    'Outlook',
    'References',
    'Files',
    'Settings',
    'Review',
  ]) {
    await p.getByRole('button', { name, exact: true }).click();
    for (const h of await p
      .locator('button:visible')
      .filter({ hasText: / help$/i })
      .all()) {
      await h.click();
      assert(await p.locator('dialog[open]').isVisible());
      await p.keyboard.press('Escape');
    }
  }
  assert.deepEqual(errors, []);
  console.log('WebKit workspace, tabs, help dialogs and Escape passed');
} finally {
  await browser.close();
}
