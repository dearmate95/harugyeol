import { getUser } from '@netlify/identity';
import { handleRecordSearch } from '../lib/record-search.mjs';

export const config = {path: '/api/record-search'};
export default (request, context) => handleRecordSearch(request, {getUser, clientIp: context?.ip});
