import assert from 'node:assert/strict';
import test from 'node:test';
import * as message from '../message.mjs';

test('a thread link identifies the reply and preserves the parent for navigation', () => {
  const url = 'https://example.slack.com/archives/C1H9RESGL/p135854651700023?thread_ts=1358546515.000008&cid=C1H9RESGL';
  assert.deepEqual(message.parsePermalink(url), {
    url,
    channel: 'C1H9RESGL',
    ts: '1358546517.000023',
    timestamp: '2013-01-18T22:01:57.000Z',
  });
});

test('rejects links outside Slack and links to a channel rather than a message', () => {
  for (const url of [
    'https://example.slack.com.evil.example/archives/C1H9RESGL/p135854651700023',
    'https://example.slack.com@evil.example/archives/C1H9RESGL/p135854651700023',
    'http://example.slack.com/archives/C1H9RESGL/p135854651700023',
    'https://example.slack.com/archives/C1H9RESGL',
  ]) {
    assert.throws(() => message.parsePermalink(url), /Slack message link/);
  }
});

test('opens the workspace web root for the Slack desktop launcher with or without tracking', () => {
  assert.equal(typeof message.workspaceWebUrl, 'function');
  assert.equal(message.workspaceWebUrl('https://example.slack.com/ssb/redirect'), 'https://example.slack.com/');
  assert.equal(message.workspaceWebUrl('https://example.slack.com/ssb/redirect?_gl=example'), 'https://example.slack.com/');
  assert.equal(message.workspaceWebUrl('https://example.slack.com/ssb/redirect?_gl=example&token=example'), null);
  assert.equal(message.workspaceWebUrl('https://example.org/ssb/redirect'), null);
  assert.equal(message.workspaceWebUrl('https://example.slack.com/archives/C123/p1760000000000001'), null);
});

test('a link to any message in a thread opens the whole thread', () => {
  const thread = {
    url: 'https://example.slack.com/archives/C123/p1760000000000001?thread_ts=1760000000.000001&cid=C123',
    channel: 'C123',
    ts: '1760000000.000001',
  };
  for (const url of [
    'https://example.slack.com/archives/C123/p1760000000000001',
    'https://example.slack.com/archives/C123/p1760000000000002?thread_ts=1760000000.000001&cid=C123',
  ]) {
    assert.deepEqual(message.parseThreadLink(url), thread);
  }
  for (const url of [
    'https://example.com/archives/C123/p1760000000000001',
    'https://example.slack.com/archives/C123/p1760000000000002?thread_ts=1',
    'https://example.slack.com/archives/C123/p1760000000000002?thread_ts=1760000000.000001"]',
  ]) {
    assert.throws(() => message.parseThreadLink(url), /Slack message link/);
  }

  assert.deepEqual(message.threadMessage(thread, { ts: '1760000000.500002', text: 'Reply' }), {
    timestamp: '2025-10-09T08:53:20.500Z',
    url: 'https://example.slack.com/archives/C123/p1760000000500002?thread_ts=1760000000.000001&cid=C123',
    text: 'Reply',
  });
});
