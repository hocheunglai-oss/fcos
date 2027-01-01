import { nomBForwardCandidateSha, nomBForwardLive } from './outlook-nom-b-forward-stage-pin.mjs';
export const dashboardExpectedProfitPaths = Object.freeze([
  'api/_decisionDashboard.js',
  'api/functions/[name].js',
  'src/components/dashboard/DashboardAnalytics.jsx',
  'src/components/dashboard/DashboardKpis.jsx',
  'src/content/page-methodologies.json',
  'src/lib/pageMethodologies.js',
  'tests/dashboardAnalyticsChart.test.js',
  'tests/decisionDashboard.test.js',
  'tests/performanceArchitecture.test.js',
]);

export const workNotificationActionPaths = Object.freeze([
  'src/components/WorkNotifications.jsx',
  'tests/workNotificationActions.test.js',
]);
export const workNotificationSidebarPath = 'src/components/Layout.jsx';

export const dashboardGpAxisPaths = Object.freeze([
  'src/components/dashboard/DashboardAnalytics.jsx',
  'src/components/dashboard/monthlyGrossProfitAxis.js',
  'tests/dashboardAnalyticsChart.test.js',
]);

export const outlookStartupScope = 'outlook-startup-nom-b';
export const nomBPairedPilotScope = 'nom-b-paired-pilot-stage';
export const nomBPilotCspScope = 'nom-b-paired-pilot-csp-stage';
export const nomBRevisionStageScope = 'nom-b-revision-pilot-stage';
export const alignedNomBPilotScope = 'nom-b-paired-pilot-aligned-stage';
export const gmDirectCharges = Object.freeze({
  scope: 'gm-direct-charges',
  candidate: Object.freeze({
    sha: '163e32fb499a451e1360d289ac406d6e76b37d41',
    sourceDigest: '1a6b34ed72475216d9b36bc784b4230c174f9eadd89bb7863b5aab3209a16d72',
    lockDigest: '8d212b18bd5f5016717c8cc844a7bed0665b43e41690e7bfc9710c8d54560ea5',
  }),
});
export const hkAgentCharges = Object.freeze({
  scope: 'hk-agent-charge-readiness',
  candidate: Object.freeze({
    sha: 'a8491e1e4ffc4f3fe177776dc32eaa8e9fe1ac3f',
    sourceDigest: '8b22ea7572c3694d93fdb3b0f8911e830eaffd112f43732ef299b914e5d4de0c',
    lockDigest: '8d212b18bd5f5016717c8cc844a7bed0665b43e41690e7bfc9710c8d54560ea5',
  }),
});

// These reviewed patches touch shared or security-relevant paths. Admit the
// exact before/after blobs, including each regression test.
const alignedNomBPilotBlobs = Object.freeze([
    ['api/_nominationFiling.js', '17618cc2dab482e198374d6b8382ec56cbaf547f', '2e609816192611a3d9a2a47ed6bfb458a30f914f'],
    ['api/_nominationFilingGateway.js', 'dce1e9743d6ba148bbf77f721a2dbb21d068f679', 'e3231c949c923fc3be5517c8fef3e9356871b556'],
    ['api/_nominationFilingLedger.js', '77ddf7453495865fca486313427ed8b64e4b9440', '77b995c5afc1a23ac1557702566462f1e7f97c24'],
    ['api/_nominationPilotPair.js', null, 'e47e9b8b6ed34b8109ebe8521cc5cfc4f9063225'],
    ['api/_nominationPilotSalesforce.js', null, '3dabfaa109982c5848c9a6217766869d8412d85e'],
    ['api/outlook/nomination-filing.js', '06db09870ea8c2b321fe87750582eb9755700a1f', '8d9a9d01af2ecab0fc94ceaa111d318ec9417af1'],
    ['e2e/outlook-pilot-review.spec.js', null, '97e7b88e4f1f57071a3d269d5e0310f95a394c18'],
    ['scripts/lib/nom-b-pilot-grants.mjs', null, '4e0fe6490b5e33b9a52afb2e505885c956ef41d7'],
    ['src/outlookFiling/api.js', '058aa6d22005ae748ff1900e0aa87752215bed35', 'bcd10f89279f5d2f906a86e70ab444729920dc56'],
    ['src/outlookFiling/review.jsx', '2cb75f488b17e24f092a12b53c53d6d99b577e6d', '01376fd6b5cc0aa4dac5cc99fabce1c90d5d095f'],
    ['tests/authenticatedBodyLimits.test.js', '0958cc06faad8969b81e9e7fb723f98d68a69f07', '148f03fd9e391bffb304d1515dfbb6b3054f10b7'],
    ['tests/outlookHostedFilingConnection.test.js', 'fbb9db16f90560009cab5c534b111b5372e60d16', '09c56fd17bcc602eb0876d32f760335a8094a6d7'],
    ['tests/outlookNominationPilotSalesforce.test.js', null, '7752a58143072d02d3bf6e165f731faa30d1ae17'],
    ['tests/outlookPilotGrantPlan.test.js', null, '3412025b4d08f6806a2b97021c0542318ee7e6a7'],
    ['tests/outlookPilotLifecycle.test.js', null, 'de0ef6b1f2208bdeab5cdc75ef92a5e916b056e4'],
    ['tests/outlookPilotMailbox.test.js', '3529a4f3dc375a34890ec1284be358a25efebf13', '261d347ed4b73c5c777cb37e4ec8500b4fdbecda'],
    ['tests/outlookPilotPair.test.js', null, 'ba7b89a3b669fba78d67a2be6edf8e8a32df4258'],
    ['tests/outlookPilotPdf.test.js', null, 'a81d582f22a4ed41d5690cf45a0ca1bde01bd79b'],
].map(row => Object.freeze(row)));

export const issuedReceivableRelease = Object.freeze({
  scope: 'issued-buyer-receivables',
  candidate: Object.freeze({
    "sha": "58250220c01db1717a6f02dce596cba1162ec8bd",
    "sourceDigest": "9397d34029e0112007751bc295788ba29d0b4fcb51f57b77b81432fec2f69c65",
    "lockDigest": "8d212b18bd5f5016717c8cc844a7bed0665b43e41690e7bfc9710c8d54560ea5"
}),
});

export const reviewedRoutineReporterBlobs = Object.freeze({
  [issuedReceivableRelease.scope]: [
    ['api/_buyerFinancialAmount.js', 'eae945efeca9d3708b03b96d345a0ee0fc4a241b', '57cccf48758430c8d31506eac0ea617ea0391d12'],
    ['api/_dashboardAccountInsight.js', 'a692648c7cdf09f598ffdd707279ed55fa28a4ab', 'e9a3d0fc16b772bb4f7528a93c3230cb4cb75a8c'],
    ['api/_dashboardAccountInsightService.js', '59de5e99180b1606cdfa9ac403e3dfcc904f1df1', 'b3c72b59d43877e75dd48af548d140cc0f6a6e92'],
    ['api/_dashboardBuyerPaymentAnalysisService.js', 'dea972ae424564ff08c52b97e6a5d288d27ee0a2', '5313408524cea07520a951eb6e93a00ae5309930'],
    ['api/functions/[name].js', 'e3aca22e49f3e884677cccf746638690a8c71cbb', 'a69778151c0ed9c4ab90726751463ff749762fed'],
    ['tests/buyerFinancialAmount.test.js', '7f0caac668cdb550a157e08810601c3e5206913e', '4f54c52900b3bb248fda9c2f4c953ca59bc4fe50'],
    ['tests/buyerInvoiceHorizon.test.js', 'abe45df36d22eef3ad75c08118c9051cf908c6bb', '47a3d56873255b0b3cb2e1af91e9ede5c3fb2c17'],
    ['tests/cancelledStemBrokerRegister.test.js', '9bdbb22359a3b6736450096d933410f8b33ddd95', 'ebd0b46b561d0c18a2389975f7733ed94b9d57cc'],
    ['tests/dashboardBuyerPaymentAnalysisService.test.js', 'b3157c4b2077c82b7a504c6efc5f5be266781cd6', '20f8b8bbeb648fc98eb316d83dcc1dfe685c7c16'],
    ['tests/financialQuantity.test.js', '1da821b34ae35dc7cd45ecf9c9cab8ae4fffb2a8', 'a5a0196a02c843fd2c1a8e741b720f358bc8dacc'],
  ],
  [gmDirectCharges.scope]: [
    ['e2e/fixtures/variable-charge-review.jsx', '10c96d7531db8bb51f66e8162d83883f1af3dd2d', '6a769381c84e74fb3a4b5f35d8be6c028db7265f'],
    ['e2e/variable-charge-review.spec.js', 'dfeb3a460561e74e913bfeffdba9da86ad3bf9a7', '38ad8bc9ed91c048ca7fdac66650f5a2e37e8e0b'],
    ['src/components/payments/VariableCharges.jsx', 'bb39ce2711af1c2549141f86554e2f373d97cd77', '17c69fb133af5d995807070878d9960fb19ff57a'],
    ['src/content/page-methodologies.json', 'ca2fbf40378687798735953d4168d8ac001304c7', 'a24b0a721d24c5a510814641b0966da18640b0f0'],
    ['src/content/page-user-manuals.json', '062b617d63d16df685541b05434d9c3baad36207', 'a76d28de849e7fa54b6a3e4c881b2532ca47d12b'],
    ['src/lib/pageMethodologies.js', '4c50e9ddb6cf4d0c77d38b3446cc10dfa3b82c60', 'ad1e835215d231461373894f8799cb45f08f031a'],
    ['src/lib/pageUserManuals.js', '46cd38162d47c2ede7efab8961759a7db26435c4', '840c60468b7720467aa326f721a4350fed73f747'],
  ],
  [hkAgentCharges.scope]: [
    ['api/_variableCharges.js', '1f95b834b7b6d8bb6d75c590a3b5972e71161c5f', '77b9bffd8b05553a27057fae30b35d45e1a279d6'],
    ['e2e/fixtures/variable-charge-review.jsx', 'c257ca8ac50075ccf8c2b84c8f51dff242187391', '10c96d7531db8bb51f66e8162d83883f1af3dd2d'],
    ['e2e/variable-charge-review.spec.js', '2ce65f4c455c75f865dbc67a3b21cb8d3c5fdf80', 'dfeb3a460561e74e913bfeffdba9da86ad3bf9a7'],
    ['src/components/payments/VariableCharges.jsx', 'ce50c026c364dc63cc39bfcf6b86ab90d550c6c8', 'bb39ce2711af1c2549141f86554e2f373d97cd77'],
    ['src/content/page-methodologies.json', 'ab73cd07f0e8d42a69ce7dbb9919ccf6ec05c1df', 'ca2fbf40378687798735953d4168d8ac001304c7'],
    ['src/content/page-user-manuals.json', '2877810c5ae6d95582acabb5bf3757a0de90ae97', '062b617d63d16df685541b05434d9c3baad36207'],
    ['src/lib/pageMethodologies.js', '931955f24430f5c138a1bc3b88c1f4319303f156', '4c50e9ddb6cf4d0c77d38b3446cc10dfa3b82c60'],
    ['src/lib/pageUserManuals.js', '7b08c6517fda069b89016f917c1bd2ad1d464b76', '46cd38162d47c2ede7efab8961759a7db26435c4'],
    ['tests/variableChargeBuyerScope.test.js', 'f4d6e304fd4f063ddf6b4c523d0fda292a4f9a56', 'aa5518207c18422ffb5ed93835badb54367c6c0f'],
    ['tests/variableChargeReviewToggle.test.js', 'd8292b94a58f48120330d3e98b78e2b588a3e62e', '25cd7bd9a1d2f6a677e9b485bfe5338fb8d8e6a7'],
  ],
  'port-clearance-currency-evidence': [
    ['api/_variableCharges.js', '7aec1c552ddbbe18a51a7a4cd5a081ccc6f3a4d4', 'e11bbd804854571df81b691713961a14950b34ac'],
    ['e2e/fixtures/variable-charge-review.jsx', '2d031b11acca9808b98ee31bdf9b088a312fbc5b', 'c8569a1e0f68591dd0c426e4b44cb9543a23aee7'],
    ['e2e/variable-charge-review.spec.js', 'c676b664f7f7e480c1249f6930513a40054e87e3', 'be5f22f237ae36f146a711586e31322714e017e3'],
    ['src/components/payments/VariableCharges.jsx', '7c0f715288c1765bc5eb18028bb80467bf94eb49', '5f16d957ac6e5eefa078bd01739e6e1f2b3606a1'],
    ['tests/variableChargeReviewToggle.test.js', 'b5643f6a7129625d8d16257b484daf034fefade1', 'd8292b94a58f48120330d3e98b78e2b588a3e62e'],
  ],
  'hk-itemized-variable-charges': [
    ['api/_variableCharges.js', 'e708ebea51af8082266a87d41b91c3004b01ccb4', '7aec1c552ddbbe18a51a7a4cd5a081ccc6f3a4d4'],
    ['e2e/fixtures/variable-charge-review.jsx', '5f1156a8a51f333dc24f3c510532d93cacc92eca', '2d031b11acca9808b98ee31bdf9b088a312fbc5b'],
    ['e2e/variable-charge-review.spec.js', '6733cc28d90a170484be99ff8a7229dbc2e2f923', 'c676b664f7f7e480c1249f6930513a40054e87e3'],
    ['src/components/payments/VariableCharges.jsx', '525552ec329a0e0995e639c3e08181eff740201b', '7c0f715288c1765bc5eb18028bb80467bf94eb49'],
    ['tests/variableChargePairedWrites.test.js', 'aa15d328460c7e9cf783652d38179239d870116e', '24b5d2d66fbdb476f2767cb7c3204b3c990be349'],
    ['tests/variableChargeReviewToggle.test.js', '30dc69d5981e7bc106d22365fb87a244a52f5e3b', 'b5643f6a7129625d8d16257b484daf034fefade1'],
  ],
  'variable-charge-gm-editor': [
    ['e2e/variable-charge-review.spec.js', 'e05328456af379e0f405127c881953b531f3ed0c', '6733cc28d90a170484be99ff8a7229dbc2e2f923'],
    ['src/components/payments/VariableCharges.jsx', '977b40c36864accef8fc2f6ea4ad1218e61f6073', '525552ec329a0e0995e639c3e08181eff740201b'],
  ],
  'dashboard-selected-year': [
    ['api/_decisionDashboard.js', 'a4d7bf2360d2624a30649e5f691e3bffd7ddba21', '8bdcbbc3851102e498200da9e032b041ae3fefc0'],
    ['api/functions/[name].js', '167b2573fdd83b3b120e460d2daeda86185d1ffc', '4d38547c5e10baa0ae6b4d9e1493d977a3843bcb'],
    ['src/components/dashboard/DashboardAnalytics.jsx', '6c1a60091057b4b610626e319d4259534a4b0a05', '61e5d7f03bd92bd6ad1b6007ab3e9ad3fa5b8674'],
    ['src/lib/dashboardFilters.js', 'b19d78a77abd0a55e66b049da249745dd5cc33f6', '2ea0f7ce13d1dec7bd3b977bbb7a08ccf35826e8'],
    ['src/pages/DashboardSettings.jsx', '3e9f8a68ca9f071f009fa9b0718031c3cf16d554', '871981560dc30804124ed5bdbdd4a150fb0c95df'],
    ['tests/dashboardFilters.test.js', 'e59276e77ed936efdd6dcda9bc71f12f5fa4fcaf', '5632d897f33f22883a05212d38c0c21d0322650e'],
    ['tests/decisionDashboard.test.js', '1dbbf12c002da9a5dc09bc6d0ed5170007728cf5', 'b244d33b15679d135a0af4a1c39929db76800107'],
  ],
  'nom-b-disabled-filing-client': [
    ['api/_nominationPilotSalesforce.js', null, '7d878e95335a2ab81412b578e585a277f3702c7c'],
    ['api/outlook/nomination-filing.js', '06db09870ea8c2b321fe87750582eb9755700a1f', '1a8087bf5afd4143796f0ab34527835fa82ca4c6'],
    ['tests/outlookNominationPilotSalesforce.test.js', null, '484ba3078061ccc553c1b07533c3015695bdf59e'],
    ['tests/outlookPilotMailbox.test.js', '3529a4f3dc375a34890ec1284be358a25efebf13', '9dfbc33581102c5b465e0401871198787ceb26bd'],
  ],
  [alignedNomBPilotScope]: alignedNomBPilotBlobs,
  [nomBRevisionStageScope]: [
    ['api/_nominationFiling.js', '17618cc2dab482e198374d6b8382ec56cbaf547f', 'ee96d4e1506ff74f404b9e62663458f21f31ab51'],
    ['api/_nominationFilingGateway.js', 'dce1e9743d6ba148bbf77f721a2dbb21d068f679', 'b8b13a3127e6ff074e463428c152abe84499e642'],
    ['api/_nominationFilingLedger.js', '77ddf7453495865fca486313427ed8b64e4b9440', '77b995c5afc1a23ac1557702566462f1e7f97c24'],
    ['api/_nominationPilotPair.js', null, 'e47e9b8b6ed34b8109ebe8521cc5cfc4f9063225'],
    ['api/_nominationPilotSalesforce.js', null, '51b03e6649caa3e4c8839c2b9c2d3450b473569c'],
    ['api/outlook/nomination-filing.js', '06db09870ea8c2b321fe87750582eb9755700a1f', '0991708fcf110eb8f813a03302045ef1f01177f2'],
    ['e2e/outlook-pilot-review.spec.js', null, '74193d2cd45776eb4469cd7b956caa060b5dfee9'],
    ['scripts/lib/nom-b-pilot-grants.mjs', null, '4e0fe6490b5e33b9a52afb2e505885c956ef41d7'],
    ['scripts/render-outlook-nom-b-manifest.mjs', 'f3b4c8c16e0df23aa519eef3e699d46361b1d873', '6056997acf97b8ef340147a4dc5278bb383be250'],
    ['src/outlook/hostedSources.js', 'f6ff30314ddfe119b8d348c2ab0b05cff7f5d8c3', '7effe297d78acc9c66f81410cadeeb1a24b7140f'],
    ['src/outlookFiling/api.js', '058aa6d22005ae748ff1900e0aa87752215bed35', '7e3656fa73b17bf5c648b1d2b2f030b64c4308d5'],
    ['src/outlookFiling/review.jsx', '2cb75f488b17e24f092a12b53c53d6d99b577e6d', 'a22fbae04597f9d3946f5c580df0f04b51d06b23'],
    ['tests/authenticatedBodyLimits.test.js', '0958cc06faad8969b81e9e7fb723f98d68a69f07', '148f03fd9e391bffb304d1515dfbb6b3054f10b7'],
    ['tests/outlookHostedBuildBudget.test.js', '7c79bfe704adf0ca42231696440562eba48b203a', 'db96335cc83e6019b2441c561ebf2b0dd752cd5a'],
    ['tests/outlookHostedFilingConnection.test.js', 'fbb9db16f90560009cab5c534b111b5372e60d16', '09c56fd17bcc602eb0876d32f760335a8094a6d7'],
    ['tests/outlookHostedSources.test.js', '4ab56e2a1a343f48515a06027bd4367d6bb713d4', 'c52965eddc03b3126cccea423c28d17a1fde7b3c'],
    ['tests/outlookNominationPilotSalesforce.test.js', null, '7752a58143072d02d3bf6e165f731faa30d1ae17'],
    ['tests/outlookPilotGrantPlan.test.js', null, '3412025b4d08f6806a2b97021c0542318ee7e6a7'],
    ['tests/outlookPilotLifecycle.test.js', null, '5a4c92fa741f8b71197b34525f0e0e4d865b5c08'],
    ['tests/outlookPilotMailbox.test.js', '3529a4f3dc375a34890ec1284be358a25efebf13', '261d347ed4b73c5c777cb37e4ec8500b4fdbecda'],
    ['tests/outlookPilotPair.test.js', null, 'ba7b89a3b669fba78d67a2be6edf8e8a32df4258'],
    ['tests/outlookPilotPdf.test.js', null, 'a81d582f22a4ed41d5690cf45a0ca1bde01bd79b'],
    ['vercel.json', '267b70181bf6c1533d9c6a80c2a94c0eb1f218c6', '42b346479540cd74fbaad858be3f8b6c60b5d855'],
  ],
  [nomBPilotCspScope]: [
    ...alignedNomBPilotBlobs,
    ['scripts/render-outlook-nom-b-manifest.mjs', 'f3b4c8c16e0df23aa519eef3e699d46361b1d873', '6056997acf97b8ef340147a4dc5278bb383be250'],
    ['tests/outlookHostedBuildBudget.test.js', '7c79bfe704adf0ca42231696440562eba48b203a', 'db96335cc83e6019b2441c561ebf2b0dd752cd5a'],
    ['vercel.json', '267b70181bf6c1533d9c6a80c2a94c0eb1f218c6', '42b346479540cd74fbaad858be3f8b6c60b5d855'],
  ],
  [nomBPairedPilotScope]: [
    ['api/_nominationFiling.js', '17618cc2dab482e198374d6b8382ec56cbaf547f', '2e609816192611a3d9a2a47ed6bfb458a30f914f'],
    ['api/_nominationFilingLedger.js', '77ddf7453495865fca486313427ed8b64e4b9440', '77b995c5afc1a23ac1557702566462f1e7f97c24'],
    ['api/_nominationPilotPair.js', null, 'e47e9b8b6ed34b8109ebe8521cc5cfc4f9063225'],
    ['api/_nominationPilotSalesforce.js', null, '76aa6cdd6fbeb2fa847abb893a8da8558e39d886'],
    ['api/outlook/nomination-filing.js', '06db09870ea8c2b321fe87750582eb9755700a1f', '8d9a9d01af2ecab0fc94ceaa111d318ec9417af1'],
    ['e2e/outlook-pilot-review.spec.js', null, '97e7b88e4f1f57071a3d269d5e0310f95a394c18'],
    ['scripts/lib/nom-b-pilot-grants.mjs', null, '4e0fe6490b5e33b9a52afb2e505885c956ef41d7'],
    ['src/outlook/hostedSources.js', 'f6ff30314ddfe119b8d348c2ab0b05cff7f5d8c3', '8da52d713ab4164555af30acca7be92ea132834e'],
    ['src/outlookFiling/api.js', '058aa6d22005ae748ff1900e0aa87752215bed35', 'bcd10f89279f5d2f906a86e70ab444729920dc56'],
    ['src/outlookFiling/review.jsx', '2cb75f488b17e24f092a12b53c53d6d99b577e6d', '01376fd6b5cc0aa4dac5cc99fabce1c90d5d095f'],
    ['src/outlookFiling/startupReview.jsx', '038b480fa23abb8b803ea2e9ef7cd25e04a04ce3', '947c92c238c7129cb775e049526fef6c8d3143b7'],
    ['tests/authenticatedBodyLimits.test.js', '0958cc06faad8969b81e9e7fb723f98d68a69f07', '148f03fd9e391bffb304d1515dfbb6b3054f10b7'],
    ['tests/outlookHostedFilingConnection.test.js', 'fbb9db16f90560009cab5c534b111b5372e60d16', '09c56fd17bcc602eb0876d32f760335a8094a6d7'],
    ['tests/outlookHostedSources.test.js', '4ab56e2a1a343f48515a06027bd4367d6bb713d4', '1ed8ffd0b6a67442999e398b5b4d9b345fc49927'],
    ['tests/outlookNominationPilotSalesforce.test.js', null, '72f75b07037a924d59e2fe50ea681f41df6c9ab6'],
    ['tests/outlookPilotGrantPlan.test.js', null, '3412025b4d08f6806a2b97021c0542318ee7e6a7'],
    ['tests/outlookPilotLifecycle.test.js', null, 'de0ef6b1f2208bdeab5cdc75ef92a5e916b056e4'],
    ['tests/outlookPilotMailbox.test.js', '3529a4f3dc375a34890ec1284be358a25efebf13', '261d347ed4b73c5c777cb37e4ec8500b4fdbecda'],
    ['tests/outlookPilotPair.test.js', null, 'ba7b89a3b669fba78d67a2be6edf8e8a32df4258'],
    ['tests/outlookPilotPdf.test.js', null, 'a81d582f22a4ed41d5690cf45a0ca1bde01bd79b'],
    ['tests/outlookStartupIdentity.test.js', '946e22f8f3b2aca4c6b6c63e193abab9e1ba1956', '437eae6599dc3dd222401fd08000d6a9d1c18332'],
  ],
  'nom-b-disabled-filing-hong-kong': [
    ['api/_nominationPilotSalesforce.js', null, '7d878e95335a2ab81412b578e585a277f3702c7c'],
    ['api/outlook/nomination-filing.js', '06db09870ea8c2b321fe87750582eb9755700a1f', '1a8087bf5afd4143796f0ab34527835fa82ca4c6'],
    ['src/outlook/hostedSources.js', 'f6ff30314ddfe119b8d348c2ab0b05cff7f5d8c3', '8da52d713ab4164555af30acca7be92ea132834e'],
    ['src/outlookFiling/startupReview.jsx', '038b480fa23abb8b803ea2e9ef7cd25e04a04ce3', '947c92c238c7129cb775e049526fef6c8d3143b7'],
    ['tests/outlookHostedSources.test.js', '4ab56e2a1a343f48515a06027bd4367d6bb713d4', '1ed8ffd0b6a67442999e398b5b4d9b345fc49927'],
    ['tests/outlookNominationPilotSalesforce.test.js', null, '484ba3078061ccc553c1b07533c3015695bdf59e'],
    ['tests/outlookPilotMailbox.test.js', '3529a4f3dc375a34890ec1284be358a25efebf13', '9dfbc33581102c5b465e0401871198787ceb26bd'],
    ['tests/outlookStartupIdentity.test.js', '946e22f8f3b2aca4c6b6c63e193abab9e1ba1956', '437eae6599dc3dd222401fd08000d6a9d1c18332'],
  ],
  'nom-b-weekly-ken-ito': [
    ['api/_missingNomBWeekly.js', '83a914c078bd94e3e7283d7e94a83afe7cadb78c', '32e8f4a2d021381baa9f22e396e966a545837f57'],
    ['tests/missingNomBWeekly.test.js', '0b108d7a59188ed1940dba091a970bb8e1e1371a', '44cfd1a0651a47669f605eb485174fce679da361'],
  ],
  'dashboard-december-reconciliation': [
    ['api/_dashboardVolume.js', '76c7e1c87a16d5b71ec8394a6eecfc186e2a20be', '07d9ab0aa68519ecdcd35257b6946c2baeb8a099'],
    ['api/_decisionDashboard.js', 'a3e2457a95d0a4299627fcd0ce66cfd1cb4e2040', 'a4d7bf2360d2624a30649e5f691e3bffd7ddba21'],
    ['api/functions/[name].js', '62b9570d7876736d53d3bc3ca67319e8fcd91a44', 'c0d1d4e5a2cde99ab6d48cd287bfd992b44e4770'],
    ['src/pages/DashboardSettings.jsx', '2c9751a8020c3f694051c177601c026373bd9670', '3e9f8a68ca9f071f009fa9b0718031c3cf16d554'],
    ['tests/dashboardVolume.test.js', '92e345e855e0e326beef1400e3b936317647c720', '9fe38caaba52fd893fe1df37e9eb094a6b8628a2'],
    ['tests/decisionDashboard.test.js', '5712c44c15f15711fa02bb5733b0f4db24eb1ec8', '1dbbf12c002da9a5dc09bc6d0ed5170007728cf5'],
  ],
  'variable-charge-bdn-delivery': [
    ['api/_variableCharges.js', '5c877cbb3c2092423edfb639521c05d4fcd5f021', 'dcf74104da9adcf2f74f7c5cbb289e8ea8a924cd'],
    ['src/components/payments/VariableCharges.jsx', '1408d67b662b0e4fb8bad3e5e0ba2e81a330feba', '10b9a5e484fff3d3e5abbf2fad0cd994c37fd6c0'],
    ['src/content/page-methodologies.json', 'e58977d32e2bd5f91a6d41dcfd900982af91c7be', 'b74426b256d9fc90c2b848445d939ad4f7ff47b8'],
    ['src/lib/pageMethodologies.js', 'fac33bd81b257dc7f02d10b7aed751d60a4f3bf7', '57c5b7171064d3ea386c89b34826554f298ef9e4'],
    ['tests/shipAgentCharges.test.js', '55f876864692fcd0b251bd9a12324e5f5874957f', '333408ea76fb554a0b54a2d58cd808cd66231c2c'],
  ],
  'outlook-native-handoff-fix': [
    ['src/outlook/hostedSources.js', 'b0dc17ccaaf1ce4e58a4ac6bda106e736a581f5f', 'f6ff30314ddfe119b8d348c2ab0b05cff7f5d8c3'],
    ['src/outlookFiling/handoff.js', '7ea3b3f00f63ba5cdb2e032a2421cb098622c892', 'cf337e75a9cd13c360831896d4ffb2976d07d867'],
    ['tests/outlookHostedHandoff.test.js', 'fe44afd824d4f36693fe647466741acd9565af33', '6a51e8c697d56d18cceb0a2fa331b7adc1f0d7d6'],
    ['tests/outlookHostedSources.test.js', 'c4eea73b69ed1b7205dbcee5870bab8ad25bd0ab', '4ab56e2a1a343f48515a06027bd4367d6bb713d4'],
  ],
  'bimco-priority': [
    ['api/_termsManagement.js', '37d139dc3de3f05a749727cfdb768918cd4bd3d7', 'd4d2403d763eb502b1351d519208942ee3b53b99'],
    ['src/components/terms/PositionQueue.jsx', null, 'f8ae4fd4e8821ec865bc622c9a83d63e59777614'],
    ['src/components/terms/TermsTools.jsx', '4ce61de5f53ae7b50f26099fbe84f26c2515de53', '7946d069c079490e05767982fc904a1509a01cd5'],
    ['src/components/terms/positionPriority.js', null, 'da048a1b64906281d33b962edfa0c48b459132cd'],
    ['tests/termsPositionPriority.test.js', null, 'edf284b63f9f61d689e567d8a1f2a952662cf686'],
  ],
  'bimco-prefill': [
    ['src/components/terms/TermsTools.jsx', '1564aeb58258e7e59b2d75a23d000ec963a99438', '4ce61de5f53ae7b50f26099fbe84f26c2515de53'],
    ['src/components/terms/positionDraft.js', null, '6af41a83b1a15cbe7645811ab8d76ac6d728da4b'],
    ['tests/termsPositionDraft.test.js', null, '98cc6432410a6cb6f62d569281bdc3687244648c'],
  ],
  'outlook-hosted-nom-b': [
    ['vercel.json', 'a89285987cfecde6013012b23fcf6970e9930d6d', '6157a2219047e4516d465e8d51f9a28783b909f4'],
    ['docs/outlook-hosted-nom-b.md', null, '19bf1129c69cb9810a25473a1c6a6bc6c1d779bc'],
    ['outlook/nom-b-review.html', null, '30f1c04e09a4713a21550f07fad071f57094a8ae'],
    ['outlook/nom-b.html', null, '19a074e45d38b10606884194a040cb19194d2d76'],
    ['scripts/lib/outlook-build-budget.mjs', null, 'e6aeb1a00ff9bb4157d845d6a7bc262845cf5990'],
    ['scripts/render-outlook-nom-b-manifest.mjs', null, '8e5ffeb48bb169f2421babb5cfabd229a96afec0'],
    ['src/outlook/HostedNomBReview.jsx', null, 'faa54b52494e3806f60438c769b92cc2124117a8'],
    ['src/outlook/PdfPreview.jsx', null, 'eb2e7b9bef57868d86811b6214d9f5b1660b70ef'],
    ['src/outlook/hostedSources.js', null, 'b0dc17ccaaf1ce4e58a4ac6bda106e736a581f5f'],
    ['src/outlookFiling/api.js', null, '36cb71b78877bba0c5784a6cfdc184417daf9921'],
    ['src/outlookFiling/handoff.js', null, '7ea3b3f00f63ba5cdb2e032a2421cb098622c892'],
    ['src/outlookFiling/outlook.css', null, '7ff144557596de38e55a436b308a3b3a8a03dd85'],
    ['src/outlookFiling/pane.jsx', null, '9733ad04ab84d5f3acd5da1936970a22fcb89253'],
    ['src/outlookFiling/review.jsx', null, '099c220ab71eef9bb3f158e5f2f2acfba60109a7'],
    ['tests/outlookHostedBuildBudget.test.js', null, '890ea142945fc609a8deada12bc60e8c169d3203'],
    ['tests/outlookHostedFilingConnection.test.js', null, '3c0cc395292c7bcdf4e8520d16aae22c28d170ee'],
    ['tests/outlookHostedHandoff.test.js', null, 'fe44afd824d4f36693fe647466741acd9565af33'],
    ['tests/outlookHostedSources.test.js', null, 'c4eea73b69ed1b7205dbcee5870bab8ad25bd0ab'],
    ['vite.config.js', '99eb1eeb3b8fdd8061070391e86856106cc8c808', '7578b88d1bc97a638f385530d1ea4330a1a58025'],
  ],
  [outlookStartupScope]: [
    ['api/_authenticatedFunction.js', 'e5e994cefdb9780481be7cedf80dad0e5d1b855d', '679e77d3ae7c2241e3139db7530c15efe1d37844'],
    ['api/_fcunoIdentityFederation.js', '807b86498285a00192a64d252b2b327d7d72b6fa', '19a6e6f5a8da9b669ac764c9309b13dcef715d71'],
    ['api/_outlookPilotMailbox.js', null, '24503e73a912b5b6d10b2eed2980b3109a72e2cb'],
    ['api/outlook/nom-b-preview-identity.js', null, '4530b65e55966dd7cb31cc16fadc1cdc54d894e0'],
    ['api/outlook/nomination-filing.js', 'b944e998f632d0b89ba0a8e5f2346617de7d1116', '06db09870ea8c2b321fe87750582eb9755700a1f'],
    ['outlook/nom-b-startup-review.html', null, '23fb09cead70420c773ea91dc361314ca2569644'],
    ['outlook/nom-b-startup.html', null, '8faad268c06e676628e91a8d143d52c74d64de8d'],
    ['package-lock.json', 'f27828adc91c24f39de73692cd130b390c4976ef', 'a0e434965923b52d5e254cd70cf2353dd1d8230e'],
    ['package.json', '30919599d72d1d5a463445d7f32fd4f040186bc7', '6d14d5af0ffd28959e5183f21446529d62f03914'],
    ['scripts/lib/outlook-startup-build.mjs', null, 'f0814209432a7c0c886e543ee6dc6ca685323dfa'],
    ['scripts/lib/outlook-startup-hosted.mjs', null, '9ae6d400fe2183d23fc09c72354859ebc5bc83b1'],
    ['scripts/lib/outlook-startup-identity.mjs', null, '267f8e4dee7f7f1c978328d76d3a4ff344b78381'],
    ['scripts/lib/outlook-startup-policy.mjs', null, '77751db0e61adf871aaa1af521613aaf62afe1db'],
    ['scripts/package-outlook-startup-hosted.mjs', null, '4a2df7a28572b07dbfd42642681746981a08bf43'],
    ['scripts/render-outlook-nom-b-manifest.mjs', '8e5ffeb48bb169f2421babb5cfabd229a96afec0', 'f3b4c8c16e0df23aa519eef3e699d46361b1d873'],
    ['scripts/serve-outlook-startup-local.mjs', null, '6bd2f99d1c47aa216dd009512914e66bde062f50'],
    ['src/outlook/HostedNomBReview.jsx', 'faa54b52494e3806f60438c769b92cc2124117a8', 'f40426b5aa9e6098b5bbf74b281a2aae7014f787'],
    ['src/outlookFiling/api.js', '36cb71b78877bba0c5784a6cfdc184417daf9921', '058aa6d22005ae748ff1900e0aa87752215bed35'],
    ['src/outlookFiling/handoff.js', 'cf337e75a9cd13c360831896d4ffb2976d07d867', 'd3353ceb1c29af24ad35eeb34bc07a1cd5095348'],
    ['src/outlookFiling/mailboxToken.js', null, '1cb50f7db98239335030c9fdea572cb39dde18a1'],
    ['src/outlookFiling/pane.jsx', '9733ad04ab84d5f3acd5da1936970a22fcb89253', '8737afdf1373e48ce622442426097b7476967c10'],
    ['src/outlookFiling/review.jsx', '099c220ab71eef9bb3f158e5f2f2acfba60109a7', '2cb75f488b17e24f092a12b53c53d6d99b577e6d'],
    ['src/outlookFiling/startup.jsx', null, '77a4de5533c87471aef8d2592e3082c020711016'],
    ['src/outlookFiling/startupIdentity.js', null, '7f4d65ad50d1593c3e99b43c5ef9712e6b2cbff6'],
    ['src/outlookFiling/startupReview.jsx', null, '038b480fa23abb8b803ea2e9ef7cd25e04a04ce3'],
    ['tests/nomBPreviewIdentity.test.js', null, '630b46e973cb023175366109c98dff80055d73bf'],
    ['tests/outlookHostedBuildBudget.test.js', '890ea142945fc609a8deada12bc60e8c169d3203', '7c79bfe704adf0ca42231696440562eba48b203a'],
    ['tests/outlookHostedFilingConnection.test.js', '3c0cc395292c7bcdf4e8520d16aae22c28d170ee', 'fbb9db16f90560009cab5c534b111b5372e60d16'],
    ['tests/outlookHostedHandoff.test.js', '6a51e8c697d56d18cceb0a2fa331b7adc1f0d7d6', 'bc17607c52fe6f0f11bc347d6fa162cc68937e7b'],
    ['tests/outlookHostedMailboxToken.test.js', null, '3b561e44e74d638a2fc6005d4569840b910149fb'],
    ['tests/outlookPilotMailbox.test.js', null, '3529a4f3dc375a34890ec1284be358a25efebf13'],
    ['tests/outlookStartupIdentity.test.js', null, '946e22f8f3b2aca4c6b6c63e193abab9e1ba1956'],
    ['vercel.json', '6157a2219047e4516d465e8d51f9a28783b909f4', '267b70181bf6c1533d9c6a80c2a94c0eb1f218c6'],
    ['vite.config.js', '7578b88d1bc97a638f385530d1ea4330a1a58025', 'd9a470c0b35c60a3e4222a4a4fd59ba3754371fe'],
    ['vite.outlook-startup.config.mjs', null, '72ef10881bd62419a7d49e2674375fb7cb1a4bec'],
  ],
  'buyer-invoice-overdue': [
    ['api/functions/[name].js', 'ee4e3b388a370367b4db6b4c172ff3b64b3c1d67', 'd64dc2cd7d0767ad8dddcb4f9f1cfae675feee0c'],
    ['src/lib/buyerInvoiceHorizon.js', '21edcf5d6d65ad31ae5d3845620aa9faf3251aff', 'c81dd42c712edf400889576b57a4b83f88d9bbc1'],
    ['src/lib/datedReleaseNotes.js', '51db50031596c8780195202b3c60ca18d6773a18', 'fb9e8d9cef24484ef34cb9296ced95217ce1b04e'],
    ['src/pages/BuyerInvoices.jsx', '60ce46e00f9869c836c2b4e9fa1ee40d894d9d0d', '16cb8ad29a10b048c87228b53e507e3bcda25840'],
    ['tests/buyerInvoiceHorizon.test.js', 'f8e32f94fd3867b52d2a6d11c1901978c34bc137', 'abe45df36d22eef3ad75c08118c9051cf908c6bb'],
  ],
  'cache-refresh-callbacks': [
    ['src/api/appClient.js', '4943fc4d5bc659bb05f825dc5b251f4eaa59d57a', '1e48cdc8a1363ed661f68a66d83dd492256fe498'],
    ['tests/appClientLostSave.test.js', '13e824e903046f63b1a0e0e9a58f337f4cb5d0a8', '273354103a930a6f0ecd25c05a85436183f33e44'],
  ],
  'email-router-mailbox-status': [
    ['src/components/email-router/EmailRouterWorkspace.jsx', 'e41d0bd1c03a3cd57ce75622ddd5ba016b8b6b4e', '79d7b37c61b6e9650e71ce76a5f9b73a559b2ef7'],
    ['tests/emailRouterMailboxStatus.test.js', null, 'fe30159222c8ce418a784b9aaea7914d452891ed'],
    ['tests/emailRouterSchema.test.js', 'c77db38c4245a9149764fc2200a83b697d38e70c', '6f293a468e985239ab09e70655eb9fa0dc8c40f2'],
  ],
  'hedge-preview-capabilities': [
    ['api/_hedgeDeskService.js', '328525b346bf3c83ec6d485251cc4ca6bc020456', 'f86373a4852d4ed677277daabdfb678decdceaa1'],
    ['tests/stagedModuleReads.test.js', '4d5aba413d040fe081b4a3da38800f9aded4a0bc', 'd8017a21d2ed98fcb4ca6acc785d61d0dd0139a5'],
  ],
  'fcos-updates-verified-notes': [
    ['api/_fcosUpdates.js', '4ecdb73dabee7ca55ce5866aebdf1bd76080619a', '45aa446a4179fca32315b290908d105bd1a642c1'],
    ['api/_releaseHistory.js', null, 'ea7b5e9ed187b728fe5a6a29b0a0b27d84255233'],
    ['api/release-label.js', '72cf278433fd778bc64ae315a0cf5222d85e14b4', '969d1b1d631f50718a1af5c581b4e4f746970977'],
    ['src/components/admin/FcosUpdatesPanel.jsx', '8f64f9843342c0c756176aa27a9be7ed97a92972', 'f309b7c56cf2765580c0b578f65d5ef004ef8339'],
    ['src/content/page-methodologies.json', '0014df93ce5732b41d21ca4c623bb9a41ef0275c', 'e58977d32e2bd5f91a6d41dcfd900982af91c7be'],
    ['src/lib/pageMethodologies.js', '047fc8c204b5e4b98e02393f593ed2cf79a94723', 'fac33bd81b257dc7f02d10b7aed751d60a4f3bf7'],
    ['src/lib/releaseLabel.js', 'f670b5c0e43ea3911f30de85410290b81cbd2d5a', '44504cd83c5481e4d15583feecac120abe49a741'],
    ['tests/fcosUpdates.test.js', '5c5a9666665067d500a1ddbc50e0ccd0a42ceb06', '8bbbfd7a045447a63a4e0a4df2351d6d23724177'],
  ],
  'settings-connection-attestation': [
    ['api/connection-attestation.js', '245f49a10bf5de0ad12de3b847b21d5ff9295b19', 'd4ff98fed7459d05b370b72ecfa355e2e1ab0699'],
    ['src/components/settings/ConnectionChecklist.jsx', '1b650c6fb3c201850d77917dff9dd924969ca089', '45957296c1d099d1c2f8cf68275180bf29356727'],
    ['src/lib/connectionChecklist.js', '5fbe1fa76641b6e20a064d501a8faaf121513040', 'a8e300fe03cdecb5652355081cf2c94631f0a25a'],
    ['tests/connectionAttestationEndpoint.test.js', 'd94dcbd8c38b242d26855253871dd2caa69c29fb', 'c74d0586fb4ed5ddfa4d5a75a7ea92e02b775348'],
    ['tests/connectionChecklist.test.js', 'b1a1f8fafcff0e8149a89d577f4ccf6b8f8750f7', 'd8d95a6da8dc4566991ec54387199950819ce40e'],
  ],
  'markets-incident-review': [
    ['api/_systemIncidentRecovery.js', '311e391a734672169eaa4d120d8f55a2a7ddfadd', 'afebcee6ae3180dbe9377460054fdaf7976ec605'],
    ['api/functions/[name].js', '49fa11e4406795d5c98173230cbb808619bc1e01', '30098e7e281927a2bed7e2d42c9119e6f80ca134'],
    ['shared/systemIncidentPresentation.js', '8648d8a573442edb10e227e66273368da277b5e4', '6450dcf7ec687e5b70910c93a8acde03b0d16598'],
    ['tests/appWorkflowRecovery.test.js', '0d60aec5e535fe4a73cf5979654fa395897b94bb', '98aecc7f5c8fde2334e9e0ccfa7ec4c023a1c658'],
    ['tests/systemErrorNotifications.test.js', '55efb3c26edacfba4e77698629ff66ac89ae9e39', 'e22a8ee7ed6028edf4fb600a535531cde3d0c7d9'],
  ],
});

const scopes = Object.freeze([
  ['nom-b-document-signature', 'api/_missingNomB.js', ['tests/missingNomBBackend.test.js']],
  ['markets', 'api/_marketIntelligenceTrading.js', ['tests/marketFallbackCalendarParity.test.js', 'tests/marketYearBoundaryFallback.test.js']],
]);

export function routineReporterScope(paths) {
  if (!Array.isArray(paths) || new Set(paths).size !== paths.length) return null;
  if (paths.length === dashboardExpectedProfitPaths.length
    && dashboardExpectedProfitPaths.every(path => paths.includes(path))) return 'dashboard-expected-profit';
  if (paths.length === dashboardGpAxisPaths.length
    && dashboardGpAxisPaths.every(path => paths.includes(path))) return 'dashboard-gp-axis';
  for (const [scope, entries] of Object.entries(reviewedRoutineReporterBlobs)) {
    if (paths.length === entries.length && entries.every(([path]) => paths.includes(path))) return scope;
  }
  if (workNotificationActionPaths.every(path => paths.includes(path))
    && (paths.length === workNotificationActionPaths.length
      || paths.length === workNotificationActionPaths.length + 1 && paths.includes(workNotificationSidebarPath))) {
    return 'work-notification-actions';
  }
  for (const [scope, app, tests] of scopes) {
    if (paths.includes(app) && paths.every(path => path === app || tests.includes(path))) return scope;
  }
  return null;
}

export const outlookTermsRecoveryCandidate = '7609aed6194e06cd1d8513f5fb37d21e14233587';
export const outlookTermsRecoveryId = 'rapid-7609aed6194e-routine-app-v2';

export function routineReporterReleaseId(sha) {
  // The first staging operation is journaled with an incomplete immutable runtime.
  return sha === outlookTermsRecoveryCandidate ? outlookTermsRecoveryId : `rapid-${sha.slice(0, 12)}-routine-app-v1`;
}

// Only this already-qualified Updates candidate can use the separate recovery journal.
export const updatesRecoveryCandidate = '4a288be0f78cbdcb8365542bc6380ef915a743b7';
export const updatesRecoveryId = routineReporterReleaseId(updatesRecoveryCandidate) + '-label-recovery';
export const decemberDashboardRecoveryCandidate = '47f50b5dcf25c3678558314e8ae63c22012d593e';
export const decemberDashboardRecoveryId = routineReporterReleaseId(decemberDashboardRecoveryCandidate) + '-lineage-recovery';
export const decemberDashboardPilotRecoveryId = routineReporterReleaseId(decemberDashboardRecoveryCandidate) + '-terms-continuity';
export const nomBDisabledFilingCandidate = '1326923df1f94ea0fc01cc230ac0ca72b2fa134c';
export const nomBDisabledFilingRecoveryId = routineReporterReleaseId(nomBDisabledFilingCandidate) + '-source-admission';
export const nomBDisabledFilingLineageRecoveryId = routineReporterReleaseId(nomBDisabledFilingCandidate) + '-pending-trader-lineage';
export const nomBDisabledFilingHongKong = Object.freeze({
  scope: 'nom-b-disabled-filing-hong-kong',
  prNumber: 551,
  candidate: Object.freeze({
    sha: '40c3ef9063ef4b0d48cc5ef42829d50a7b367e76',
    sourceDigest: 'c8cbb2319ea7b37ca763e891849eea79dd6a570943cdfa3b400418e48200a08d',
    lockDigest: '8d212b18bd5f5016717c8cc844a7bed0665b43e41690e7bfc9710c8d54560ea5',
  }),
});
export const nomBOAuthPortClearanceSource = Object.freeze({
  sha: '3fe4ba1ff2ec5fefb94c9bd6c00811ff52a7dda9',
  sourceDigest: 'daf5f5cc90d625e29b1c5dd319a2dd721f34802c27b661df1d85f5b9e3fa0aa2',
  lockDigest: '8d212b18bd5f5016717c8cc844a7bed0665b43e41690e7bfc9710c8d54560ea5',
});
export const nomBOAuthPortClearanceDeployment = 'dpl_AkAqX6oMxoeff3DsrPaBJy3khvCn';

export const nomBDisabledFilingAfterPortClearance = Object.freeze({
  scope: nomBDisabledFilingHongKong.scope,
  prNumber: 560,
  candidate: Object.freeze({
    sha: 'caea066823eabe2af0be189e2f6bc45bdf790836',
    sourceDigest: 'c88c28d5579cc546007117ad55ece274e9076edc4ffb8e487110ef8d6c906e42',
    lockDigest: nomBDisabledFilingHongKong.candidate.lockDigest,
  }),
});
export const nomBDisabledAfterReview = Object.freeze({
  scope: nomBDisabledFilingHongKong.scope,
  prNumber: 576,
  candidate: Object.freeze({
    sha: '00d0d3f474bd3cce2e3df71c1fb421648c69876b',
    sourceDigest: '7f78bef120c46ead78ee0f7d5924fe84b81c1c4483a65bff639529a3c492976f',
    lockDigest: nomBDisabledFilingHongKong.candidate.lockDigest,
  }),
});
export const nomBPairedPilotStage = Object.freeze({
  scope: nomBPairedPilotScope,
  prNumber: 578,
  previousSha: 'f8c2d64b9f8b33631c5ee7507083d06bbd323aee',
  previousRef: 'codex/exception-review-completeness',
  intermediateRef: 'codex/nom-b-disabled-after-exceptions',
  headRef: 'codex/nom-b-pilot-pdf-binding',
  commits: Object.freeze([nomBDisabledAfterReview.candidate.sha, 'b348132fbe53e9e9c17d08c7374a0f7f721b4204', '1e30b4b3470bb8952b9ca49e0a46c8f78c19dc02']),
  candidate: Object.freeze({
    sha: '1e30b4b3470bb8952b9ca49e0a46c8f78c19dc02',
    sourceDigest: '75cfeccf555c264b5eea2dd7d5c069c8964c18543b908c3c7bd45f07172b42f5',
    lockDigest: '8d212b18bd5f5016717c8cc844a7bed0665b43e41690e7bfc9710c8d54560ea5',
  }),
});
export const alignedNomBPilotStage = Object.freeze({
  scope: alignedNomBPilotScope,
  prNumber: 589,
  previousSha: '163e32fb499a451e1360d289ac406d6e76b37d41',
  previousDeploymentId: 'dpl_9dKWa65yfGyvyqPZfAtGVUXQXhDm',
  previousRef: 'codex/gm-direct-charge-20261228',
  headRef: 'codex/nom-b-pilot-live-163e32fb',
  candidate: Object.freeze({
    sha: 'b435b36c3671f23a2b35a78c628222aaedf5c948',
    sourceDigest: '550c5bd8dc27461a08dccc1660daaac91df5c454f50bc0bf1083d18a3536b97c',
    lockDigest: '8d212b18bd5f5016717c8cc844a7bed0665b43e41690e7bfc9710c8d54560ea5',
  }),
});
export const nomBPilotCspStage = Object.freeze({
  ...alignedNomBPilotStage,
  scope: nomBPilotCspScope,
  prNumber: 591,
  headRef: 'codex/nom-b-pilot-csp-20261229',
  candidate: Object.freeze({
    ...alignedNomBPilotStage.candidate,
    sha: 'e10db7f33c24fe5130d128b847b77f5108604896',
    sourceDigest: '43dc241f5a9f3fe763b7fb376aec6bc928905a5f1359f3489dc3f9d694365076',
  }),
  parent: alignedNomBPilotStage.candidate.sha,
});
export const nomBRevisionStage = Object.freeze({
  ...alignedNomBPilotStage,
  scope: nomBRevisionStageScope,
  prNumber: 599,
  headRef: 'codex/nom-b-outlook-revisions-app',
  reviewBase: Object.freeze({ sha: nomBPilotCspStage.candidate.sha, ref: nomBPilotCspStage.headRef }),
  lineage: Object.freeze([
    alignedNomBPilotStage.candidate.sha,
    nomBPilotCspStage.candidate.sha,
    '9b1ae620911def376a64863f702d0634e194316a',
  ]),
  candidate: Object.freeze({
    ...alignedNomBPilotStage.candidate,
    sha: 'bf1fe71e8fcecc0bb2f1df92500e31a39f9ac67f',
    sourceDigest: 'a211de9a2655842de32948599cf4e2bbbb6f4adfa96154d37ab545833f9cfa16',
  }),
});
export const nomBForwardStage = Object.freeze({
  ...nomBRevisionStage,
  prNumber: 633,
  previousSha: nomBForwardLive.sha,
  previousDeploymentId: nomBForwardLive.deploymentId,
  previousRef: 'codex/sc-legacy-hosted-acl',
  headRef: 'codex/nom-b-revision-on-ac2093a7',
  reviewBase: undefined,
  reviewedParent: nomBRevisionStage.candidate.sha,
  candidate: Object.freeze({
    sha: nomBForwardCandidateSha,
    sourceDigest: 'cc3c631f69a6e5d78b1a14d9256a6ce13823ef38ced1cf84cb94514bdf4dcdaf',
    lockDigest: nomBRevisionStage.candidate.lockDigest,
  }),
});
export const alignedNomBPilotStages = Object.freeze([alignedNomBPilotStage, nomBPilotCspStage, nomBRevisionStage, nomBForwardStage]);
export function findAlignedNomBPilotStage(scope, sha, releaseId) {
  return alignedNomBPilotStages.find(release => sha === release.candidate.sha || releaseId === routineReporterReleaseId(release.candidate.sha))
    ?? alignedNomBPilotStages.find(release => scope === release.scope);
}
// The original Dashboard staging journal contains only its preflight failure.
export const dashboardSelectedYearCandidate = '8ea9afa2c2f7303931a18af2e8a27cdf643dccc9';
export const dashboardSelectedYearLineageRecoveryId = routineReporterReleaseId(dashboardSelectedYearCandidate) + '-pending-trader-lineage';
export function matchesRoutineRelease(sha, releaseId) {
  return releaseId === routineReporterReleaseId(sha)
    || (sha === dashboardSelectedYearCandidate && releaseId === dashboardSelectedYearLineageRecoveryId)
    || (sha === updatesRecoveryCandidate && releaseId === updatesRecoveryId)
    || (sha === nomBDisabledFilingCandidate && [nomBDisabledFilingRecoveryId, nomBDisabledFilingLineageRecoveryId].includes(releaseId))
    || (sha === decemberDashboardRecoveryCandidate
      && [decemberDashboardRecoveryId, decemberDashboardPilotRecoveryId].includes(releaseId));
}

// PR #514 adds only the pinned MSAL browser package and its pinned transitive dependency.
export const outlookStartupRelease = Object.freeze({
  prNumber: 514,
  previousSha: decemberDashboardRecoveryCandidate,
  candidate: Object.freeze({
    sha: 'e910e06374c4b40b2ed3b2202ad7791c0c4c9bf5',
    sourceDigest: 'c833560355a49271dfc24ad87c8f6e13797574d1e68d63130d84f56f0c2e992c',
    lockDigest: '8d212b18bd5f5016717c8cc844a7bed0665b43e41690e7bfc9710c8d54560ea5',
  }),
});
