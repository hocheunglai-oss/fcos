import { authenticatedFunction } from './_authenticatedFunction.js';
import { loadEffectiveGroupAccess } from './_accessGroups.js';
import { createReleaseListHandlers, RELEASE_LIST_TESTER } from './_releaseList.js';
import { isReadOnlyCiProfile } from './_readOnlyCiAccess.js';
import { isAdministratorUserType } from '../src/lib/authModules.js';

const error = (message, status) => Object.assign(new Error(message), { status });
const handlers = createReleaseListHandlers({
  canManage: profile => !isReadOnlyCiProfile(profile) && isAdministratorUserType(profile.user_type),
  async canTest({ client, profile }) {
    if (isReadOnlyCiProfile(profile)) return false;
    const access = await loadEffectiveGroupAccess(client, profile);
    return access.capabilities?.[RELEASE_LIST_TESTER] === true;
  },
  error,
});

const operations = {
  releaseList: (body, context) => handlers.list(context),
  releaseListSave: handlers.save,
  releaseListAcceptance: handlers.accept,
};
const operationName = req => String(req?.headers?.['x-fcos-function-name'] || '');

export default authenticatedFunction({
  handlerName: req => Object.hasOwn(operations, operationName(req)) ? operationName(req) : 'releaseListUnknown',
  mutation: req => operationName(req) !== 'releaseList',
  execute(body, req, context) {
    const name = operationName(req);
    if (!Object.hasOwn(operations, name)) throw error('Unsupported Release List operation.', 404);
    return operations[name](body, context);
  },
});
