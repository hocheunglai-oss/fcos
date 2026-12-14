const repositoryRoutes = [
  [/^\/actions\/runs\/\d+\/approvals$/, 'workflow-approvals'],
  [/^\/actions\/runs\/\d+\/pending_deployments$/, 'pending-deployments'],
  [/^\/actions\/runs\/\d+\/(?:attempts\/\d+\/)?jobs$/, 'workflow-jobs'],
  [/^\/actions\/runs(?:\/\d+)?$/, 'workflow-run'],
  [/^\/actions\/variables(?:\/|$)/, 'workflow-variables'],
  [/^\/actions\/workflows(?:\/|$)/, 'workflow-definition'],
  [/^\/environments(?:\/|$)/, 'environment-protection'],
  [/^\/deployments(?:\/|$)/, 'deployment-journal'],
  [/^\/git\/refs(?:\/|$)/, 'git-refs'],
  [/^\/git\/(?:commits|trees|blobs)(?:\/|$)/, 'git-object'],
  [/^\/contents(?:\/|$)/, 'repository-content'],
  [/^\/pulls(?:\/|$)/, 'pull-request'],
  [/^\/branches(?:\/|$)/, 'repository-branch'],
];

function routeClass(path, repository) {
  const pathname = path.split('?', 1)[0];
  if (pathname === '/user' || pathname === '/users/github-actions%5Bbot%5D') return 'actor-identity';
  const prefix = '/repos/' + repository;
  if (pathname === prefix) return 'repository-identity';
  if (!pathname.startsWith(prefix + '/')) return 'other';
  const route = pathname.slice(prefix.length);
  return repositoryRoutes.find(([pattern]) => pattern.test(route))?.[1] ?? 'other';
}

export class GitHubRequestRefused extends Error {
  #diagnostic;

  constructor({ path, repository, method, response }) {
    super('GITHUB_REQUEST_REFUSED');
    this.code = 'GITHUB_REQUEST_REFUSED';
    const status = response.status;
    const requestId = response.headers?.get?.('x-github-request-id');
    const diagnostic = {
      route: routeClass(path, repository),
      method: ['GET', 'POST', 'PATCH'].includes(method) ? method : 'other',
      ...(Number.isInteger(status) && status >= 100 && status <= 599 ? { status } : {}),
      ...(typeof requestId === 'string' && /^[A-F0-9]{4}(?::[A-F0-9]{4,16}){4}$/u.test(requestId) ? { requestId } : {}),
    };
    this.#diagnostic = Object.freeze(diagnostic);
  }

  get diagnostic() { return this.#diagnostic; }
}

export function githubRequestDiagnostic(error) {
  return error instanceof GitHubRequestRefused ? error.diagnostic : undefined;
}
