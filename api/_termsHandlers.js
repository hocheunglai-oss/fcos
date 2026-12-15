// Reads are separate so preview and smoke callers cannot pass through a mutation.
export function termsHandlers({ requireCronAuthorization, supabaseAdminClient, userHasAnyModuleAccess }) {
  async function request(body, context) {
    const { termsRequest } = await import('./_termsManagement.js');
    return termsRequest(body, context, userHasAnyModuleAccess);
  }
  return {
    termsReviewList: (_body, _req, context) => request({ action: 'list' }, context),
    termsManagement: (body, _req, context) => request(body, context),
    async termsReviewCron(_body, req) {
      requireCronAuthorization(req);
      if (req.method !== 'GET') throw Object.assign(new Error('GET required'), { status: 405 });
      if (!process.env.FCOS_TERMS_MODE) return { disabled: true };
      const { termsWorker } = await import('./_termsManagement.js');
      const client = supabaseAdminClient();
      const results = [];
      const stop = Date.now() + 35000;
      while (results.length < 12 && Date.now() < stop) {
        const result = await termsWorker(client, userHasAnyModuleAccess);
        if (result.disabled || result.idle) break;
        results.push(result.status);
      }
      return { results };
    },
  };
}
