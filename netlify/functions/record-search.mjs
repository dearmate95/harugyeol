import { getUser } from '@netlify/identity';
import { handleRecordSearch } from '../lib/record-search.mjs';

export const config = {path: '/api/record-search'};
export default request => handleRecordSearch(request, {getUser});
