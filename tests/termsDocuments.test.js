import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compareClauses } from '../api/_termsDocuments.js';

test('compares original and revised clause text without silently carrying approval', () => {
  const result = compareClauses(
    [{ id: 'a', number: '1', text: 'Original text' }],
    [{ id: 'b', number: '1', text: 'Changed text' }],
  );
  assert.deepEqual(result.changes, [{ kind: 'edited', previousId: 'a', currentId: 'b' }]);
  assert.deepEqual(result.needsReview, ['a']);
});
test('flags duplicate matches as ambiguous', () => {
  const result = compareClauses(
    [{ id: 'a', number: '1', text: 'Same' }],
    [
      { id: 'b', number: '2', text: 'Same' },
      { id: 'c', number: '3', text: 'Same' },
    ],
  );
  assert.equal(result.changes[0].kind, 'ambiguous');
});

import JSZip from 'jszip';
import { parseDocument, analyzeExcerpts, buildOutput } from '../api/_termsDocuments.js';
const mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
async function fixture() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file(
    'word/document.xml',
    '<w:document xmlns:w="urn:test"><w:body><w:p><w:r><w:t>1. Original terms</w:t></w:r></w:p><w:p><w:r><w:t>ANNEX A</w:t></w:r></w:p></w:body></w:document>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}
test('extracts Word paragraphs and refuses mislabeled input', async () => {
  const parsed = await parseDocument({ bytes: await fixture(), mimeType });
  assert.equal(parsed.clauses[0].text, '1. Original terms');
  assert.equal(parsed.clauses[0].number, '1');
  assert.match(parsed.clauses[1].number, /Annex A/i);
  await assert.rejects(parseDocument({ bytes: Buffer.from('fake'), mimeType: 'application/pdf' }), /signature/);
});
test('validates provider quotes against exact selected sources', async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({
      output: [
        {
          content: [
            {
              type: 'output_text',
              text: JSON.stringify({
                findings: [
                  { sourceId: 'customer:1', quote: 'actual', references: [{ sourceId: 'gtc:1', quote: 'invented' }] },
                ],
              }),
            },
          ],
        },
      ],
      usage: { total_tokens: 3 },
    }),
  });
  const result = await analyzeExcerpts({
    excerpts: [
      { id: 'customer:1', text: 'actual text' },
      { id: 'gtc:1', text: 'reference' },
    ],
    model: 'test',
    apiKey: 'test',
    fetchImpl,
  });
  assert.equal(result.findings[0].verified, false);
  assert.equal(result.usage.total_tokens, 3);
});
test('external outputs exclude private records and redline has tracked changes', async () => {
  const approvedExternal = [{ number: '1', wording: '1. Approved text', explanation: 'Public explanation' }];
  const records = [{ number: '1', rationale: 'CONFIDENTIAL MARKER', fallback: 'PRIVATE' }];
  for (const kind of ['proposal', 'email']) {
    const result = await buildOutput({ kind, records, approvedExternal });
    assert.doesNotMatch(result.text, /CONFIDENTIAL|PRIVATE/);
  }
  const source = await parseDocument({ bytes: await fixture(), mimeType });
  await assert.rejects(buildOutput({ kind: 'redline', source, approvedExternal }), /verified/);
  source.baselineVerified = true;
  const result = await buildOutput({ kind: 'redline', records, source, approvedExternal });
  const zip = await JSZip.loadAsync(result.bytes);
  const xml = await zip.file('word/document.xml').async('string');
  assert.match(xml, /<w:del /);
  assert.match(xml, /<w:ins /);
  assert.doesNotMatch(xml, /CONFIDENTIAL|PRIVATE/);
  assert.deepEqual(
    Object.keys(zip.files)
      .filter((x) => !zip.files[x].dir)
      .sort(),
    ['[Content_Types].xml', '_rels/.rels', 'word/document.xml'],
  );
});

test('drafting sends only allowlisted fields and preserves exact approved wording', async () => {
  const { draftExternal } = await import('../api/_termsDocuments.js');
  const fetchImpl = async (_, options) => {
    assert.doesNotMatch(options.body, /PRIVATE/);
    return {
      ok: true,
      json: async () => ({
        output: [
          {
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ explanations: [{ number: '1', explanation: 'Clear explanation' }] }),
              },
            ],
          },
        ],
        usage: { total_tokens: 4 },
      }),
    };
  };
  const result = await draftExternal({
    approvedExternal: [{ number: '1', wording: 'Exact wording', explanation: 'Text', rationale: 'PRIVATE' }],
    model: 'test',
    apiKey: 'test',
    fetchImpl,
  });
  assert.deepEqual(result.approvedExternal, [
    { number: '1', wording: 'Exact wording', explanation: 'Clear explanation' },
  ]);
  assert.equal(result.requiresApproval, true);
});

test('marks exact adjacent clause splits for review', () => {
  const result = compareClauses(
    [{ id: 'a', number: '1', text: 'First part second part' }],
    [
      { id: 'b', number: '1', text: 'First part' },
      { id: 'c', number: '2', text: 'second part' },
    ],
  );
  assert.deepEqual(result.changes[0], { kind: 'split', previousId: 'a', currentId: null, currentIds: ['b', 'c'] });
  assert.deepEqual(result.needsReview, ['a']);
});

test('groups PDF lines across page boundaries while preserving every line and anchor', async () => {
  // A parser-injected PDF fixture exercises the real grouping logic independently
  // of source-specific document text.
  const { groupExtractedPages } = await import('../api/_termsDocuments.js');
  const pages = [
    { number: 1, text: 'Preamble\nCLAUSE 1. Heading\n1.1 First line\ncontinued' },
    { number: 2, text: 'more text\nClause 3.4.\n1.2 Second line\nend' },
  ];
  const groups = groupExtractedPages(pages);
  assert.deepEqual(
    groups.map((g) => g.number),
    [null, '1', '1.1', '1.2'],
  );
  assert.equal(groups.map((g) => g.text).join('\n'), pages.map((p) => p.text).join('\n'));
  assert.deepEqual(groups[2].source.spans.at(-1), { page: 2, paragraph: 2 });
});

test('reconstructs Word list numbering, overrides and nested references', async () => {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  const p = (id, level, text) =>
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
  zip.file(
    'word/document.xml',
    `<w:document xmlns:w="urn:test"><w:body>${p(1, 0, 'Heading')}${p(2, 0, 'Item')}${p(2, 1, 'Detail')}${p(2, 0, 'Next item')}</w:body></w:document>`,
  );
  zip.file(
    'word/numbering.xml',
    `<w:numbering xmlns:w="urn:test"><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="(%1)"/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerRoman"/><w:lvlText w:val="(%2)"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="4"/></w:lvlOverride></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num></w:numbering>`,
  );
  const parsed = await parseDocument({ bytes: await zip.generateAsync({ type: 'nodebuffer' }), mimeType });
  assert.deepEqual(
    parsed.clauses.map((c) => c.number),
    ['4', '4(a)', '4(a)(i)', '4(b)'],
  );
});
test('analysis requests nonstored provider responses and identifies missing source results', async () => {
  const fetchImpl = async (_, options) => {
    assert.equal(JSON.parse(options.body).store, false);
    return {
      ok: true,
      json: async () => ({ output: [{ content: [{ type: 'output_text', text: '{"findings":[]}' }] }] }),
    };
  };
  const result = await analyzeExcerpts({
    excerpts: [{ id: 'policy:1', text: 'Policy' }],
    model: 'test',
    apiKey: 'test',
    fetchImpl,
  });
  assert.deepEqual(result.missingSources, ['policy:1']);
});
