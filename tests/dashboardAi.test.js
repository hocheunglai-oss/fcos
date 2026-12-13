import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DASHBOARD_AI_MODELS,
  DEFAULT_DASHBOARD_AI_MODEL,
  buildSelectedDashboardDateWhere,
  compileDashboardAiWhere,
  dashboardAiModel,
  dashboardAiUsageFromResponse,
  interpretDashboardAiSearch,
  isAllowedDashboardAiModel,
  normalizeDashboardAiPrompt,
  parseDashboardAiInterpretation,
} from '../api/_dashboardAi.js';

const field = (name, extra = {}) => ({
  name,
  filterable: true,
  ...extra,
});

const schema = {
  stem: {
    fields: [
      field('Name'),
      field('KeyStem__c'),
      field('Delivery_Date__c'),
      field('Expected_Delivery_Date__c'),
      field('Buyer_Name__c'),
      field('Account__c', { relationshipName: 'Account__r' }),
      field('Port__c', { relationshipName: 'Port__r' }),
      field('Vessel__c'),
      field('Dispute_Status__c'),
      field('Status__c'),
      field('Type__c'),
      field('Total_Invoice_Amount__c'),
      field('Total_Invoiced_Amount_From_Suppliers__c'),
      field('Costs_Total__c'),
      field('Gross_Profit__c'),
      field('Gross_Margin_Percentage__c'),
      field('Total_Volume__c'),
    ],
  },
  account: {
    fields: [
      field('Name'),
      field('Group_Name__c'),
      field('ParentId', { relationshipName: 'Parent' }),
    ],
  },
  lineItem: {
    fields: [
      field('STEM__c', { relationshipName: 'STEM__r' }),
      field('Cancelled__c'),
      field('Supplier_Name__c'),
      field('Product__c', { relationshipName: 'Product__r' }),
      field('Product_Name__c'),
    ],
  },
  extraCost: {
    fields: [
      field('STEM__c', { relationshipName: 'STEM__r' }),
      field('Cancelled__c'),
      field('Supplier_Name__c'),
      field('Name'),
      field('Description__c'),
      field('Product2Id__c', { relationshipName: 'Product2Id__r' }),
    ],
  },
  product: {
    fields: [
      field('Name'),
      field('Family'),
    ],
  },
  port: {
    fields: [
      field('Name'),
      field('Country__c'),
    ],
  },
};

const usageMigrationUrl = new URL(
  '../supabase/migrations/20260730190759_dashboard_ai_usage_tracking.sql',
  import.meta.url,
);

function readyInterpretation(overrides = {}) {
  return {
    version: 1,
    status: 'ready',
    interpretation: 'Extra cost contains SWAPS.',
    chips: ['Extra cost contains SWAPS'],
    includeCancelled: false,
    dateScope: {
      mode: 'selected_period',
      start: null,
      end: null,
      label: 'Selected Dashboard period',
    },
    groups: [{
      conditions: [{
        field: 'extra_cost',
        operator: 'contains',
        value: 'SWAPS',
        valueTo: null,
      }],
    }],
    clarification: {
      question: null,
      options: [],
    },
    ...overrides,
  };
}

test('retains the legacy manual model while keeping the provider model list server-controlled', () => {
  assert.equal(DEFAULT_DASHBOARD_AI_MODEL, 'gpt-5-mini-2025-08-07');
  assert.equal(dashboardAiModel(DEFAULT_DASHBOARD_AI_MODEL).label, 'GPT-5 mini');
  assert.equal(isAllowedDashboardAiModel(DEFAULT_DASHBOARD_AI_MODEL), true);
  assert.equal(isAllowedDashboardAiModel('gpt-5-mini; DROP TABLE'), false);
  assert.ok(DASHBOARD_AI_MODELS.every((model) => (
    model.id
    && model.label
    && model.costTier
    && model.pricing?.currency === 'USD'
    && model.pricing?.unitTokens === 1_000_000
  )));
});

test('calculates standard API cost from OpenAI token usage by interpretation model', () => {
  const usage = dashboardAiUsageFromResponse({
    id: 'resp_usage_1',
    service_tier: 'default',
    usage: {
      input_tokens: 1000,
      input_tokens_details: {
        cached_tokens: 200,
        cache_write_tokens: 100,
      },
      output_tokens: 100,
      output_tokens_details: {
        reasoning_tokens: 40,
      },
      total_tokens: 1100,
    },
  }, 'gpt-5.6-luna');

  assert.deepEqual(usage, {
    openAiResponseId: 'resp_usage_1',
    modelId: 'gpt-5.6-luna',
    serviceTier: 'default',
    inputTokens: 1000,
    cachedInputTokens: 200,
    cacheWriteInputTokens: 100,
    uncachedInputTokens: 700,
    outputTokens: 100,
    reasoningTokens: 40,
    totalTokens: 1100,
    estimatedCostUsd: 0.000289,
    pricingAsOf: '2026-12-13',
  });
});

test('normalizes bounded prompts and rejects empty or oversized input', () => {
  assert.equal(normalizeDashboardAiPrompt('  show   SWAPS  '), 'show SWAPS');
  assert.throws(() => normalizeDashboardAiPrompt('x'), /at least 3/);
  assert.throws(() => normalizeDashboardAiPrompt('x'.repeat(501)), /500 characters/);
});

test('compiles the SWAPS example against all supported extra-cost identity fields', () => {
  const where = compileDashboardAiWhere(readyInterpretation(), schema, {
    selectedYears: [2026],
    selectedMonths: [7],
  });

  assert.match(where, /Delivery_Date__c >= 2026-07-01/);
  assert.match(where, /Expected_Delivery_Date__c >= 2026-07-01/);
  assert.match(where, /Id IN \(SELECT STEM__c FROM STEM_Extra_Cost__c/);
  assert.match(where, /Cancelled__c = false/);
  assert.match(where, /Name LIKE '%SWAPS%'/);
  assert.match(where, /Description__c LIKE '%SWAPS%'/);
  assert.match(where, /Product2Id__r\.Name LIKE '%SWAPS%'/);
});

test('includes cancelled child records only when explicitly interpreted', () => {
  const where = compileDashboardAiWhere(readyInterpretation({ includeCancelled: true }), schema, {
    selectedYears: [2026],
    selectedMonths: [7],
  });
  assert.doesNotMatch(where, /Cancelled__c = false/);
});

test('compiles negative child searches as absence of a positive matching child', () => {
  const interpretation = readyInterpretation({
    groups: [{
      conditions: [{
        field: 'extra_cost',
        operator: 'not_contains',
        value: 'SWAPS',
        valueTo: null,
      }],
    }],
  });
  const where = compileDashboardAiWhere(interpretation, schema, {
    selectedYears: [2026],
    selectedMonths: [7],
  });
  assert.match(where, /Id NOT IN \(SELECT STEM__c FROM STEM_Extra_Cost__c/);
  assert.match(where, /Name LIKE '%SWAPS%'/);
  assert.doesNotMatch(where, /NOT \(Name LIKE/);
});

test('all-time scope removes the selected Dashboard period without removing record conditions', () => {
  const interpretation = readyInterpretation({
    dateScope: {
      mode: 'all_time',
      start: null,
      end: null,
      label: 'All history',
    },
  });
  const where = compileDashboardAiWhere(interpretation, schema, {
    selectedYears: [2026],
    selectedMonths: [7],
  });
  assert.doesNotMatch(where, /Delivery_Date__c/);
  assert.match(where, /STEM_Extra_Cost__c/);
});

test('builds multiple selected months as an OR date scope', () => {
  const where = buildSelectedDashboardDateWhere([2025, 2026], [1, 12]);
  assert.match(where, /2025-01-01/);
  assert.match(where, /2025-12-01/);
  assert.match(where, /2026-01-01/);
  assert.match(where, /2026-12-01/);
  assert.match(where, / OR /);
});

test('escapes user values instead of accepting AI-generated query fragments', () => {
  const interpretation = readyInterpretation({
    groups: [{
      conditions: [{
        field: 'extra_cost',
        operator: 'contains',
        value: "SWAPS' OR Name LIKE '%",
        valueTo: null,
      }],
    }],
  });
  const where = compileDashboardAiWhere(interpretation, schema, {
    selectedYears: [2026],
    selectedMonths: [7],
  });
  assert.doesNotMatch(where, /SWAPS' OR Name/);
  assert.match(where, /SWAPS\\' OR Name/);
});

test('fails closed when a requested Salesforce schema relationship is unavailable', () => {
  const missingProductLookup = {
    ...schema,
    extraCost: {
      fields: schema.extraCost.fields.filter((item) => item.name !== 'Product2Id__c'),
    },
  };
  assert.throws(
    () => compileDashboardAiWhere(readyInterpretation(), missingProductLookup, {
      selectedYears: [2026],
      selectedMonths: [7],
    }),
    /extra-cost product lookup/,
  );
});

test('validates clarification output before Salesforce can be queried', () => {
  const clarification = parseDashboardAiInterpretation({
    ...readyInterpretation(),
    status: 'needs_clarification',
    groups: [],
    interpretation: 'Supplier could mean line-item supplier or buyer.',
    clarification: {
      question: 'Which party should be searched?',
      options: ['Supplier', 'Buyer'],
    },
  });
  assert.equal(clarification.status, 'needs_clarification');

  assert.throws(() => parseDashboardAiInterpretation({
    ...clarification,
    clarification: { question: null, options: [] },
  }), /usable clarification/);
});

test('calls Responses API with structured output and sends no Salesforce record payload', async () => {
  const output = readyInterpretation();
  let requestBody;
  let recordedUsage;
  const fetchImpl = async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      async json() {
        return {
          id: 'resp_interpretation_1',
          service_tier: 'default',
          usage: {
            input_tokens: 500,
            input_tokens_details: { cached_tokens: 100 },
            output_tokens: 50,
            output_tokens_details: { reasoning_tokens: 10 },
            total_tokens: 550,
          },
          output: [{
            type: 'message',
            content: [{ type: 'output_text', text: JSON.stringify(output) }],
          }],
        };
      },
    };
  };

  const interpreted = await interpretDashboardAiSearch({
    prompt: 'show me all stems which has extra cost namely SWAPS',
    modelId: DEFAULT_DASHBOARD_AI_MODEL,
    selectedPeriodLabel: '2026 · Jul',
    today: '2026-07-31',
    safetyIdentifier: 'safe-user-hash',
    apiKey: 'sk-test-key',
    fetchImpl,
    onUsage: async (usage) => {
      recordedUsage = usage;
    },
  });

  assert.equal(interpreted.status, 'ready');
  assert.equal(requestBody.model, DEFAULT_DASHBOARD_AI_MODEL);
  assert.equal(requestBody.store, false);
  assert.equal(requestBody.service_tier, 'default');
  assert.deepEqual(requestBody.reasoning, { effort: 'medium' });
  assert.equal(requestBody.text.format.type, 'json_schema');
  assert.equal(requestBody.text.format.strict, true);
  assert.equal(requestBody.safety_identifier, 'safe-user-hash');
  assert.match(JSON.stringify(requestBody.input), /extra cost namely SWAPS/);
  assert.match(requestBody.input[0].content[0].text, /all history controls only dateScope\.mode=all_time/i);
  assert.match(requestBody.input[0].content[0].text, /Generic words such as stem, stems, record, and records identify the dataset/);
  assert.doesNotMatch(JSON.stringify(requestBody), /0012x|Salesforce record payload|Total_Invoice_Amount__c/);
  assert.equal(recordedUsage.openAiResponseId, 'resp_interpretation_1');
  assert.equal(recordedUsage.modelId, DEFAULT_DASHBOARD_AI_MODEL);
  assert.equal(recordedUsage.inputTokens, 500);
  assert.equal(recordedUsage.cachedInputTokens, 100);
  assert.equal(recordedUsage.outputTokens, 50);
  assert.equal(recordedUsage.estimatedCostUsd, 0.0002025);
});

test('rejects malformed structured output and upstream unavailability', async () => {
  await assert.rejects(() => interpretDashboardAiSearch({
    prompt: 'show SWAPS records',
    apiKey: 'sk-test-key',
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { output_text: '{"status":"ready"}' };
      },
    }),
  }), /interpretation was invalid/);

  await assert.rejects(() => interpretDashboardAiSearch({
    prompt: 'show SWAPS records',
    apiKey: 'sk-test-key',
    fetchImpl: async () => ({ ok: false }),
  }), /temporarily unavailable/);
});

test('keeps Dashboard AI usage storage service-only and exposes an invoker summary', async () => {
  const sql = await readFile(usageMigrationUrl, 'utf8');
  assert.match(sql, /create table if not exists public\.dashboard_ai_usage_events/i);
  assert.match(sql, /openai_response_id text not null unique/i);
  assert.match(sql, /actor_id uuid references public\.user_profiles\(id\) on delete set null/i);
  assert.match(sql, /alter table public\.dashboard_ai_usage_events enable row level security/i);
  assert.match(
    sql,
    /revoke all on table public\.dashboard_ai_usage_events from public, anon, authenticated/i,
  );
  assert.match(sql, /grant all on table public\.dashboard_ai_usage_events to service_role/i);
  assert.match(sql, /create or replace function public\.dashboard_ai_usage_summary/i);
  assert.match(sql, /security invoker/i);
  assert.match(
    sql,
    /revoke all on function public\.dashboard_ai_usage_summary\(date\) from public, anon, authenticated/i,
  );
  assert.match(
    sql,
    /grant execute on function public\.dashboard_ai_usage_summary\(date\) to service_role/i,
  );
});

test('routes early buyer payment analysis without forcing a STEM text condition', async () => {
  const interpretation = readyInterpretation({ analysis: 'buyer_payment_timing', groups: [] });
  assert.equal(parseDashboardAiInterpretation(interpretation).analysis, 'buyer_payment_timing');
  assert.match(compileDashboardAiWhere(interpretation, schema, { selectedYears: [2026], selectedMonths: [9] }), /2026-09-01/);
  const result = await interpretDashboardAiSearch({
    prompt: 'which buyers usually pay earlier than buyer payment due date if buyer invoices are created earlier?',
    apiKey: 'test-key', selectedPeriodLabel: 'September 2026', today: '2026-10-05',
    fetchImpl: async (_url, options) => {
      const request = JSON.parse(options.body);
      assert.ok(request.text.format.schema.required.includes('analysis'));
      assert.match(request.input[0].content[0].text, /at least 7 calendar days/);
      assert.match(request.input[0].content[0].text, /full settlement strictly before due/);
      assert.match(request.input[0].content[0].text, /different threshold or invoice sent-date analysis needs clarification/);
      return { ok: true, json: async () => ({ output_text: JSON.stringify(interpretation) }) };
    },
  });
  assert.equal(result.analysis, 'buyer_payment_timing');
  assert.throws(() => parseDashboardAiInterpretation(readyInterpretation({ analysis: 'arbitrary_sql' })));
  assert.throws(() => parseDashboardAiInterpretation(readyInterpretation({ groups: [] })), /supported record condition/);
});

test('all-history buyer payment analysis has a safe nonempty scope predicate', () => {
  const interpretation = parseDashboardAiInterpretation(readyInterpretation({ analysis: 'buyer_payment_timing', groups: [], dateScope: { mode: 'all_time', start: null, end: null, label: 'All history' } }));
  assert.equal(compileDashboardAiWhere(interpretation, schema), 'Id != null');
});

test('prices actual standard model usage including the long-context boundary', () => {
  const price = (id, input) => dashboardAiUsageFromResponse({ usage: {
    input_tokens: input, output_tokens: 1000, input_tokens_details: { cached_tokens: 1000, cache_write_tokens: 1000 },
  } }, id).estimatedCostUsd;
  assert.equal(price('gpt-6-luna', 3000), 0.000735);
  assert.equal(price('gpt-6.1-terra', 3000), 0.0073);
  assert.equal(price('gpt-6.2-sol', 272000), 0.5526);
  assert.equal(price('gpt-6.2-sol', 272001), 1.100204);
  assert.equal(price('gpt-6.3-astra', 3000), 0.0584);
  assert.throws(() => price('auto', 3000), /unsupported/);
});
