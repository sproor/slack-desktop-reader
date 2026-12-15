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

// Slack's client calls its Web API at /api/<method>. The app only reads, so it lets through no method that sends or
// changes something: none for messages and reactions, and elsewhere none whose name starts with such a verb,
// as in conversations.setTopic or files.markRead.
const changingVerbs = [
  'accept', 'action', 'actions', 'add', 'apply', 'approve', 'archive', 'assign', 'attach', 'broadcast', 'bulk', 'claim',
  'clear', 'close', 'complete', 'convert', 'create', 'decline', 'delete', 'deny', 'disable', 'dismiss', 'edit', 'enable',
  'execute', 'follow', 'forward', 'generate', 'hide', 'ignore', 'import', 'invite', 'invoke', 'join', 'kick', 'leave',
  'lock', 'mark', 'move', 'mute', 'pin', 'post', 'publish', 'react', 'refresh', 'register', 'rejoin', 'remove', 'rename',
  'reply', 'report', 'request', 'reset', 'respond', 'restore', 'retranscribe', 'revoke', 'run', 'save', 'schedule',
  'send', 'set', 'share', 'snooze', 'star', 'submit', 'subscribe', 'toggle', 'transfer', 'trigger', 'trip', 'unarchive',
  'undelete', 'unfollow', 'unfurl', 'unhide', 'unlock', 'unmute', 'unpin', 'unsave', 'unset', 'unshare', 'unstar',
  'unsubscribe', 'update', 'upload',
];
const changingMethod = new RegExp(`^(?:chat|reactions)\\.|\\.(?:${changingVerbs.join('|')})(?![a-z])[^.]*$`);
// Signing in needs methods of its own, such as confirming a code sent by email.
const signInMethod = /^(?:auth|signin|signup|sso|oauth)\./;

export function isAllowedRequest(input) {
  const url = new URL(input);
  if (!isSlackHost(url.hostname)) {
    return true;
  }
  // Slack's live connection carries typing and presence, which reading does not need.
  if (url.protocol === 'wss:' || url.protocol === 'ws:') {
    return false;
  }
  const method = /^\/api\/([\w.]+)/.exec(url.pathname)?.[1];
  return !method || signInMethod.test(method) || !changingMethod.test(method);
}
