// Archive entries use the verified Production activation timestamp for this exact commit.
export const VERIFIED_DATED_NOTES = [
  {
    buildId: '8c93d70ed8e81b8bfd2a5f57dc38400c5222067dcca75b7d9f4c32b946122119',
    commit: '47bf8ba48d2c5e8ef7f04c5567403a9088b42192',
    releasedAt: '2026-11-29T02:05:35.271Z',
    title: 'Hong Kong release labels',
    changes: [
      'Show FCOS release dates and go-live times in Hong Kong time.',
      'Copy the exact build and deployment details from Settings when reporting an issue.',
    ],
  },
  {
    buildId: '741f5706233f105ccb7d206bdc3574144f7169a71c8b7af6b2e5887fd102e84f',
    commit: '5adef56090fd86390ef01acb71ef7880e22b4a42',
    releasedAt: '2026-11-29T16:16:38.546Z',
    title: 'Version Audit Trail',
    changes: [
      'Show the verified Hong Kong go-live time in the audit trail.',
      'Show dated release notes above the original version history.',
    ],
  },
];

// Update this copy in the release candidate commit that introduces the changes.
export const CANDIDATE_NOTES = {
  title: 'AI model settings and usage',
  changes: [
    'Choose current OpenAI models or let FCOS select a model for each task.',
    'See automatic routing choices and estimated usage costs in Administration.',
    'Keep saved model choices and historical usage when the model catalog expands.',
  ],
};
