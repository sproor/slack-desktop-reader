import { isSlackHost } from './message.mjs';

export function isSignInPage(url) {
  return !isSlackHost(url.hostname)
    || /\/(?:signin|sign-in|workspace-signin|ssb\/signin|sign_in_with_[a-z]+)(?:\/|$)/i.test(url.pathname)
    // A signed-out permalink is sent to the workspace root, which shows the sign-in form.
    || (url.pathname === '/' && url.searchParams.has('redir'));
}

// Keeps only the workspace or Enterprise Grid id, never the channel.
export function clientWorkspaceUrl(url) {
  return /^https:\/\/app\.slack\.com\/client\/[TE][A-Z0-9]+(?=[/?#]|$)/.exec(url)?.[0] ?? null;
}

// The saved value is passed to loadURL, so accept only the two forms this app writes.
export function savedWorkspaceUrl(value) {
  const url = value.trim();
  return /^https:\/\/[a-z0-9-]+\.slack\.com\/$/.test(url) || clientWorkspaceUrl(url) === url ? url : null;
}
