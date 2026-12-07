/*! @netlify/identity and gotrue-js are MIT licensed. See identity-client.LICENSE.txt. */
import {
  AuthError,
  getSettings,
  getUser,
  handleAuthCallback,
  logout,
  oauthLogin,
  onAuthChange,
  refreshSession,
} from '@netlify/identity';

function profile(user) {
  if (!user) return null;
  const {id, email, name, provider} = user;
  return {id, email, name, provider};
}

function restoreSessionCookies() {
  // Identity 2.0.1 remembers the GoTrue session but uses browser-session cookies.
  // Its getUser() discards the remembered session if the access cookie is missing.
  const cookies = document.cookie;
  const access = cookies.match(/(?:^|;\s*)nf_jwt=([^;]+)/)?.[1];
  const refresh = cookies.match(/(?:^|;\s*)nf_refresh=([^;]+)/)?.[1];
  if (access && refresh) return;

  let saved;
  try { saved = JSON.parse(localStorage.getItem('gotrue.user')); }
  catch { return; }
  if (saved?.url !== location.origin + '/.netlify/identity' || !saved.id) return;
  const token = saved.token;
  if (typeof token?.access_token !== 'string' || !token.access_token) return;
  const savedAccess = encodeURIComponent(token.access_token);
  const savedRefresh = typeof token.refresh_token === 'string' ? encodeURIComponent(token.refresh_token) : '';
  // Never mix a remembered session with a different session already in the cookies.
  if ((access && access !== savedAccess) || (refresh && refresh !== savedRefresh)) return;
  const attributes = '; Path=/; Secure; SameSite=Lax';
  if (!access) document.cookie = 'nf_jwt=' + savedAccess + attributes;
  if (!refresh && savedRefresh) document.cookie = 'nf_refresh=' + savedRefresh + attributes;
}

async function finishCallback() {
  const fragment = new URLSearchParams(location.hash.slice(1));
  try {
    if (fragment.has('error') || fragment.has('error_description')) {
      throw new Error('로그인을 완료하지 못했어요.');
    }
    const result = await handleAuthCallback();
    return result ? {type: result.type, user: profile(result.user)} : null;
  } catch {
    // The SDK clears successful callbacks. Discard a failed callback too.
    if (['access_token', 'refresh_token', 'invite_token', 'recovery_token', 'confirmation_token',
      'email_change_token', 'error', 'error_description'].some(key => fragment.has(key))) {
      history.replaceState(history.state, '', location.pathname + location.search);
    }
    throw new Error('로그인을 완료하지 못했어요.');
  }
}

function loginGoogle() {
  try {
    oauthLogin('google');
  } catch (error) {
    // The SDK signals successful initiation by throwing after assigning location.href.
    if (error instanceof AuthError && error.message === 'Redirecting to OAuth provider') return;
    throw new Error('Google 로그인을 시작하지 못했어요.');
  }
}

if (location.protocol === 'https:') {
  window.HaruIdentity = Object.freeze({
    settings: getSettings,
    async getUser() {
      restoreSessionCookies();
      return profile(await getUser());
    },
    handleAuthCallback: finishCallback,
    loginGoogle,
    logout,
    onAuthChange: listener => onAuthChange((event, user) => listener(event, profile(user))),
    async refresh() { await refreshSession(); },
  });
}
