import { getUser } from '@netlify/identity';
import { handleAccountRequest } from '../lib/account.mjs';

export const config = {path: '/api/account-photo'};
export default request => handleAccountRequest(request, 'photo', getUser);
