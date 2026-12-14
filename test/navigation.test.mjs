import assert from 'node:assert/strict';
import test from 'node:test';
import { clientWorkspaceUrl, isSignInPage, savedWorkspaceUrl } from '../navigation.mjs';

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
