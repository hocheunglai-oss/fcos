import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transform } from 'esbuild';

const workspace = await readFile(new URL('../src/components/email-router/EmailRouterWorkspace.jsx', import.meta.url), 'utf8');
const notice = workspace.slice(workspace.indexOf('function ResultNotice('), workspace.indexOf('export default function EmailRouterWorkspace'));
const { code } = await transform(`
  export default function createNotice(React) {
    const Mail = () => null, CheckCircle2 = Mail, ShieldCheck = Mail, Loader2 = Mail, XCircle = Mail;
    const cn = (...names) => names.filter(Boolean).join(' ');
    const actionLabel = action => action;
    ${notice}
    return ResultNotice;
  }`, { loader: 'jsx', jsx: 'transform', format: 'esm' });
const { default: createNotice } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const ResultNotice = createNotice(React);
const render = props => renderToStaticMarkup(React.createElement(ResultNotice, { compact: true, ...props }));

test('desktop header reports mailbox loading, failure and recovery without exposing service errors', () => {
  for (const [props, label] of [
    [{ loading: true }, 'Loading mailbox…'],
    [{ unavailable: true }, 'Mailbox unavailable'],
    [{}, 'No mail action yet'],
  ]) {
    const html = render(props);
    assert.match(html, /role="status" aria-live="polite"/);
    assert.ok(html.includes(`<span class="hidden sm:inline">${label}</span>`), html);
    assert.match(html, /class="sm:hidden">Ready</);
    assert.doesNotMatch(html, /Ready for mail actions/);
  }
});

test('mailbox failures and refreshes never replace a real action outcome', () => {
  for (const [status, label] of [
    ['draft_created', 'Queued securely'], ['confirmed', 'Confirmed'],
    ['uncertain', 'Outcome uncertain'], ['submitted', 'Submitted'], ['failed', 'Failed'],
  ]) {
    const html = render({ loading: true, unavailable: true, result: { status, action: 'send', message: 'Original result' } });
    assert.ok(html.includes(label));
    assert.match(html, /Original result/);
    assert.doesNotMatch(html, /Mailbox unavailable|Loading mailbox|No mail action yet/);
  }
});
