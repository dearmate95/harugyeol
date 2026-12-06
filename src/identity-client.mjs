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
    getUser: async () => profile(await getUser()),
    handleAuthCallback: finishCallback,
    loginGoogle,
    logout,
    onAuthChange: listener => onAuthChange((event, user) => listener(event, profile(user))),
    async refresh() { await refreshSession(); },
  });
}
