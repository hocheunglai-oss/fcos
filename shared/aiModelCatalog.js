export const DEFAULT_DASHBOARD_AI_MODEL = 'gpt-5-mini-2025-08-07';
export const DASHBOARD_AI_PRICING_AS_OF = '2026-12-13';
export const DASHBOARD_AI_PRICING_SOURCE = 'https://developers.openai.com/api/docs/pricing';

const longContextRates = Object.freeze({
  aboveInputTokens: 272_000, inputMultiplier: 2, outputMultiplier: 1.5,
});

function pricing(inputPerMillion, cachedInputPerMillion, outputPerMillion, cacheWritePerMillion = null, longContext = null) {
  return Object.freeze({
    currency: 'USD',
    unitTokens: 1_000_000,
    serviceTier: 'standard',
    context: 'short',
    longContext,
    inputPerMillion,
    cachedInputPerMillion,
    cacheWritePerMillion,
    outputPerMillion,
    asOf: DASHBOARD_AI_PRICING_AS_OF,
    sourceUrl: DASHBOARD_AI_PRICING_SOURCE,
  });
}

const previousModels = [
  {
    id: 'gpt-4o-mini-2024-07-18',
    label: 'GPT-4o mini',
    description: 'Suitable for straightforward searches.',
    costTier: 'Lowest',
    pricing: pricing(0.15, 0.075, 0.60),
  },
  {
    id: DEFAULT_DASHBOARD_AI_MODEL,
    label: 'GPT-5 mini',
    description: 'Previous-generation model for existing manual selections.',
    costTier: 'Low',
    pricing: pricing(0.25, 0.025, 2.00),
  },
  {
    id: 'gpt-5.6-luna',
    label: 'GPT-5.6 Luna',
    description: 'Bounded lookups and classification.',
    costTier: 'Low',
    pricing: pricing(0.20, 0.02, 1.20, 0.25, longContextRates),
  },
  {
    id: 'gpt-5.6-terra',
    label: 'GPT-5.6 Terra',
    description: 'Higher accuracy for difficult multi-condition searches.',
    costTier: 'High',
    pricing: pricing(2.00, 0.20, 12.00, 2.50, longContextRates),
  },
  {
    id: 'gpt-5.6-sol',
    label: 'GPT-5.6 Sol',
    description: 'Detailed analysis, multi-condition searches, and reviewed recommendations.',
    costTier: 'High',
    pricing: pricing(5.00, 0.50, 30.00, 6.25, longContextRates),
  },
  {
    id: 'gpt-6-astra',
    label: 'GPT-6 Astra',
    description: 'Complex financial analysis and contractual drafting.',
    costTier: 'Highest',
    pricing: pricing(10.00, 1.00, 50.00, 12.50, longContextRates),
  },
];

export const DASHBOARD_AI_MODELS = Object.freeze([
  {
    id: 'gpt-6-luna', label: 'GPT-6 Luna', costTier: 'Lowest',
    description: 'Simple searches and email classification.',
    pricing: pricing(0.10, 0.01, 0.50, 0.125, longContextRates),
  },
  {
    id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', costTier: 'Low',
    description: 'Extract prices, units and dates from market images.',
    pricing: pricing(1, 0.05, 5, 1.25, longContextRates),
  },
  {
    id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', costTier: 'Medium',
    description: 'Multi-condition searches, routing recommendations and market analysis.',
    pricing: pricing(2, 0.10, 10, 2.50, longContextRates),
  },
  {
    id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', costTier: 'High',
    description: 'Complex market analysis and contractual drafting.',
    pricing: pricing(8, 0.40, 40, 10, longContextRates),
  },
  ...previousModels.map(model => ({ ...model, legacy: true })),
]);
