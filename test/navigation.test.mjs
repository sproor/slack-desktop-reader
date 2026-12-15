import assert from 'node:assert/strict';
import test from 'node:test';
import { clientWorkspaceUrl, isAllowedRequest, isSignInPage, savedWorkspaceUrl } from '../navigation.mjs';

test('recognises the pages Slack shows when the session has expired', () => {
  for (const url of [
    'https://example.slack.com/?redir=%2Farchives%2FC123%2Fp1760000000000001',
    'https://example.slack.com/sign_in_with_password?redir=%2Farchives%2FC123',
    'https://slack.com/signin',
    'https://slack.com/workspace-signin?redir=%2Farchives',
    'https://example.slack.com/ssb/signin/',
    'https://login.example.org/saml',
  ]) {
    assert.equal(isSignInPage(new URL(url)), true, url);
  }
});

test('does not take message, client and workspace pages for a sign-in page', () => {
  for (const url of [
    'https://example.slack.com/',
    'https://example.slack.com/archives/C123/p1760000000000001?redir=%2F',
    'https://example.slack.com/messages/C123/p1760000000000001',
    'https://example.slack.com/ssb/redirect',
    'https://app.slack.com/client/T123/C123',
  ]) {
    assert.equal(isSignInPage(new URL(url)), false, url);
  }
});

test('derives the workspace from a client page without the channel', () => {
  assert.equal(clientWorkspaceUrl('https://app.slack.com/client/T123'), 'https://app.slack.com/client/T123');
  assert.equal(clientWorkspaceUrl('https://app.slack.com/client/T123/C123/thread/C123-1.2'), 'https://app.slack.com/client/T123');
  assert.equal(clientWorkspaceUrl('https://app.slack.com/client/E123?x=1#y'), 'https://app.slack.com/client/E123');
  for (const url of [
    'https://app.slack.com/',
    'https://app.slack.com/client/',
    'https://app.slack.com/client/C123',
    'https://app.slack.com/client/T123abc',
    'https://example.slack.com/client/T123',
    'https://app.slack.com.evil.example/client/T123',
    'https://app.slack.com@evil.example/client/T123',
    'http://app.slack.com/client/T123',
  ]) {
    assert.equal(clientWorkspaceUrl(url), null, url);
  }
});

test('restores only the workspace addresses the app writes', () => {
  for (const url of ['https://example.slack.com/', 'https://app.slack.com/client/T123', 'https://app.slack.com/client/E123']) {
    assert.equal(savedWorkspaceUrl(url), url);
    assert.equal(savedWorkspaceUrl(url + '\n'), url);
  }
  for (const value of [
    '',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'http://example.slack.com/',
    'https://evil.example/',
    'https://example.slack.com.evil.example/',
    'https://example.slack.com@evil.example/',
    'https://example.slack.com:8443/',
    'https://example.slack.com/archives/C123',
    'https://example.slack.com/?redir=%2F',
    'https://app.slack.com/client/T123/C123',
    'https://app.slack.com/client/T123/',
    'https://app.slack.com/client/T123?x=1',
    'https://app.slack.com/client/../T123',
    'https://example.slack.com/\nhttps://evil.example/',
  ]) {
    assert.equal(savedWorkspaceUrl(value), null, value);
  }
});

test('lets no Slack request through that would send or change something', () => {
  for (const method of [
    'chat.postMessage', 'chat.update', 'chat.delete', 'chat.command', 'reactions.add', 'reactions.remove', 'conversations.mark',
    'conversations.setTopic', 'conversations.join', 'files.completeUpload', 'files.markRead', 'files.collections.bulkUpdate',
    'drafts.create', 'users.prefs.set', 'blocks.actions', 'views.submit', 'subscriptions.thread.add',
  ]) {
    assert.equal(isAllowedRequest('https://example.slack.com/api/' + method), false, method);
  }
  assert.equal(isAllowedRequest('https://slack.com/api/chat.postMessage?_x_id=1'), false);
  assert.equal(isAllowedRequest('wss://wss-primary.slack.com/?token=1'), false);
});

test('lets reading, signing in and other sites through', () => {
  for (const method of [
    'client.init', 'client.counts', 'conversations.view', 'conversations.history', 'conversations.replies',
    'conversations.genericInfo', 'ublockworkaround.history', 'users.prefs.get', 'users.settings', 'drafts.list',
    'conversations.archive.recommendations', 'search.autocomplete', 'auth.signin', 'signup.confirmCode',
  ]) {
    assert.equal(isAllowedRequest('https://example.slack.com/api/' + method), true, method);
  }
  for (const url of ['https://app.slack.com/client/T123/C123', 'https://example.slack.com/archives/C123/p1760000000000001',
    'https://edgeapi.slack.com/cache/T123/users/info', 'https://example.com/api/chat.postMessage']) {
    assert.equal(isAllowedRequest(url), true, url);
  }
});
