import { getUser } from '@netlify/identity';
import { handleAccountRequest } from '../lib/account.mjs';

export const config = {path: '/api/account-data'};
export default request => handleAccountRequest(request, 'data', getUser);
