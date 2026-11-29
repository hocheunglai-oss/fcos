// Archive entries use the verified Production activation timestamp for this exact commit.
export const VERIFIED_DATED_NOTES = [
  {
    commit: '47bf8ba48d2c5e8ef7f04c5567403a9088b42192',
    releasedAt: '2026-11-29T02:05:35.271Z',
    title: 'Hong Kong release labels',
    changes: [
      'Show FCOS release dates and go-live times in Hong Kong time.',
      'Copy the exact build and deployment details from Settings when reporting an issue.',
    ],
  },
];

// Update this copy in the release candidate commit that introduces the changes.
export const CANDIDATE_NOTES = {
  title: 'Version Audit Trail',
  changes: [
    'Show the verified Hong Kong go-live time in the audit trail.',
    'Show dated release notes above the original version history.',
  ],
};
