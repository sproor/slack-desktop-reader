// Runs the real app and MCP server against a made-up Slack on this computer. It does not contact Slack.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import electron from 'electron';

const project = join(import.meta.dirname, '..');
const root = '1760000000.000001';
const home = mkdtempSync(join(tmpdir(), 'slack-reader-check-'));
const openedLinks = join(home, 'opened-links');
// A separate home and profile keep the check away from an app that is already running and signed in.
const env = {
  ...process.env,
  HOME: home,
  XDG_CONFIG_HOME: join(home, 'config'),
  PATH: join(home, 'bin') + ':' + process.env.PATH,
  DBUS_SESSION_BUS_ADDRESS: 'disabled:',
};
const requests = [];
let appLog = '';
let slack;
let app;
let client;

function row(ts, text, { query = '', extra = '' } = {}) {
  return `<div data-qa="message_container" data-msg-ts="${ts}" data-msg-channel-id="C1">
    <button data-qa="message_sender_name">Example author</button>
    <a class="c-timestamp" href="https://example.slack.com/archives/C1/p${ts.replace('.', '')}${query}">10:30</a>
    <div data-qa="message-text">${text}</div>${extra}</div>`;
}

const reply = (number) => row('1760000000.00000' + number, 'Reply ' + number, { query: `?thread_ts=${root}&cid=C1` });
const replies = '<div id="C1-thread-list-Thread_separator">2 replies</div>' + reply(2) + reply(3);
const replyBar = '<div class="c-message__reply_bar"><button>2 replies</button></div>';
const threadPane = (content) => `<div data-qa="threads_flexpane"><div data-qa="slack_kit_scrollbar" style="height:200px;overflow:auto">
  <div data-qa="slack_kit_list" id="thread">${content}</div></div></div>`;
const addLater = (content, time) => `<script>setTimeout(() => thread.insertAdjacentHTML('beforeend', ${JSON.stringify(content)}), ${time})</script>`;

// Like Slack, hides the channel next to a thread in a narrow window.
const narrow = '<script>if (innerWidth < 1000) document.querySelector("[data-msg-ts]").remove()</script>';

// Like Slack's client, calls its Web API and opens its live connection before the message shows.
const callsSlack = `<script>Promise.allSettled([
  ...['conversations.history', 'chat.postMessage', 'reactions.add', 'conversations.mark'].map((method) => fetch('/api/' + method, { method: 'POST' })),
  new Promise((resolve) => Object.assign(new WebSocket('wss://wss-primary.slack.com/'), { onclose: resolve })),
]).then(() => document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(row(root, 'Hello'))}))</script>`;

// What the client shows for a link into each of these workspaces.
const clientPages = {
  message: row(root, 'Hello'),
  thread: row(root, 'Question', { extra: replyBar }) + threadPane(row(root, 'Question') + replies),
  late: row(root, 'Question', { extra: replyBar }) + threadPane(row(root, 'Question')) + addLater(replies, 5000),
  alone: row(root, 'Question') + narrow + threadPane(row(root, 'Question')),
  unconfirmed: threadPane(row(root, 'Question')) + addLater(replies, 5000),
  empty: '<p>Loading</p>',
  writes: callsSlack,
};
const links = '<script>setTimeout(() => { open("https://external.example/popup"); open("http://plain.example/"); open("file:///etc/passwd");'
  + ' open("https://files.slack.com/report"); location.href = "https://external.example/page"; }, 300)</script>';

function answer(request, response) {
  const { hostname, pathname, searchParams } = new URL(request.url, 'https://' + request.headers.host);
  requests.push(hostname + pathname);
  const workspace = hostname.replace('.slack.com', '');
  const redirect = (location) => response.writeHead(302, { Location: location }).end();
  const show = (content, headers) => response.writeHead(200, { 'Content-Type': 'text/html', ...headers }).end('<!doctype html><title>Slack</title>' + content);
  const signedIn = '<script>setTimeout(() => { location.href = "https://app.slack.com/client/T1"; }, 300)</script>';

  if (hostname === 'slack.com' && pathname === '/signin') {
    show('<input type="email">' + signedIn, { 'Set-Cookie': 'd=example; Domain=slack.com; Path=/; Secure; Max-Age=3600' });
  } else if (hostname === 'app.slack.com') {
    const page = clientPages[searchParams.get('show')];
    show(page ?? '<p>Client</p>' + (requests.includes('links.slack.com/') ? links : ''));
  } else if (hostname === 'idp.example') {
    show(signedIn);
  } else if (workspace === 'offline') {
    request.socket.destroy();
  } else if (clientPages[workspace]) {
    redirect('https://app.slack.com/client/T1/C1?show=' + workspace);
  } else if (workspace === 'glitch') {
    show(`<a href="${pathname}">Open in Slack</a><h1>There’s been a glitch…</h1>`);
  } else if (workspace === 'saml') {
    redirect('https://idp.example/login');
  } else if (pathname.startsWith('/archives/')) {
    redirect(`https://${hostname}/?redir=%2Farchives`);
  } else if (workspace === 'form') {
    show('<input type="email">');
  } else if (searchParams.has('redir')) {
    show('<a href="/sso/saml/start">Sign in with Example SSO</a>');
  } else {
    show(signedIn);
  }
}

async function until(condition, message, limit = 15_000) {
  const deadline = Date.now() + limit;
  while (!condition()) {
    assert.ok(Date.now() < deadline, message + '\n' + appLog);
    await delay(50);
  }
}

function startApp(...options) {
  // The headless screen is one pixel wide by default, which limits the windows too.
  return spawn(electron, [project, '--ozone-platform=headless', '--screen-info={1600x1200}', '--ignore-certificate-errors',
    '--host-resolver-rules=MAP * 127.0.0.1:' + slack.address().port, ...options], { env, stdio: ['ignore', 'pipe', 'pipe'] });
}

async function read(tool, workspace, options) {
  const started = Date.now();
  const url = `https://${workspace}.slack.com/archives/C1/p${root.replace('.', '')}`;
  const { isError, content, structuredContent } = await client.callTool({ name: 'slack_read_' + tool, arguments: { url } }, undefined, options);
  return { error: isError ? content[0].text : null, ...structuredContent, seconds: (Date.now() - started) / 1000 };
}

const count = (address) => requests.filter((request) => request === address).length;
const windowCloses = (times) => until(() => appLog.split('Signed in. Continuing').length > times, 'the window closes after the sign-in');

before(async () => {
  assert.equal(process.platform, 'linux', 'this check isolates the app with Linux paths');
  mkdirSync(join(home, 'bin'));
  // Electron opens links for the system browser with this command.
  writeFileSync(join(home, 'bin', 'xdg-open'), `#!/bin/sh\necho "$1" >> '${openedLinks}'\n`);
  chmodSync(join(home, 'bin', 'xdg-open'), 0o755);
  appendFileSync(openedLinks, '');
  const [key, cert] = [join(home, 'key.pem'), join(home, 'cert.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=slack.com', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  slack = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, answer);
  slack.on('upgrade', (request, socket) => {
    requests.push(request.headers.host + new URL(request.url, 'https://slack.com').pathname);
    socket.destroy();
  });
  await new Promise((resolve) => slack.listen(0, '127.0.0.1', resolve));

  app = startApp();
  for (const stream of [app.stdout, app.stderr]) {
    stream.on('data', (data) => { appLog += data; });
  }
  await until(() => appLog.includes('is ready'), 'the app starts');
  client = new Client({ name: 'check', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(project, 'mcp.mjs')], env }));
});

after(async () => {
  await client?.close();
  if (app && app.exitCode === null) {
    const closed = new Promise((resolve) => app.once('exit', resolve));
    app.kill();
    await closed;
  }
  slack?.closeAllConnections();
  slack?.close();
  rmSync(home, { recursive: true, force: true });
});

test('the first start opens the sign-in page, and the window closes after the sign-in', async () => {
  await until(() => count('slack.com/signin') === 1, 'the sign-in page opens');
  await windowCloses(1);
});

test('reads a message and a thread', async () => {
  const message = await read('message', 'message');
  assert.deepEqual([message.error, message.text, message.author], [null, 'Hello', 'Example author']);
  const thread = await read('thread', 'thread');
  assert.deepEqual([thread.error, thread.complete, thread.replyCount], [null, true, 2]);
  assert.deepEqual(thread.messages.map(({ text }) => text), ['Question', 'Reply 2', 'Reply 3']);
});

test('waits for replies that load late', async () => {
  const { complete, messages } = await read('thread', 'late');
  assert.deepEqual([complete, messages.length], [true, 3]);
});

test('a thread without replies is complete only when the channel confirms that there are none', async () => {
  const alone = await read('thread', 'alone');
  assert.deepEqual([alone.complete, alone.replyCount, alone.messages.length], [true, 0, 1]);
  const unconfirmed = await read('thread', 'unconfirmed');
  assert.deepEqual([unconfirmed.complete, unconfirmed.replyCount, unconfirmed.messages.length], [false, null, 1]);
});

test('reads requested together run one after another', async () => {
  const results = await Promise.all([read('message', 'message'), read('thread', 'thread'), read('message', 'message')]);
  assert.deepEqual(results.map(({ error }) => error), [null, null, null]);
});

test('a cancelled read stops at once, also while it waits for its turn', async () => {
  const running = read('message', 'empty', { signal: AbortSignal.timeout(1000) });
  const waiting = read('message', 'late', { signal: AbortSignal.timeout(500) });
  await Promise.all([assert.rejects(running), assert.rejects(waiting)]);
  const opened = count('late.slack.com/archives/C1/p1760000000000001');
  const { error, seconds } = await read('message', 'message');
  assert.equal(error, null);
  assert.ok(seconds < 5, `the next read took ${seconds} s`);
  assert.equal(count('late.slack.com/archives/C1/p1760000000000001'), opened, 'a cancelled read in the queue never opens its page');
});

test('nothing that would send or change something leaves the app', async () => {
  const { error } = await read('message', 'writes');
  assert.equal(error, null);
  assert.equal(count('app.slack.com/api/conversations.history'), 1, 'reading still reaches Slack');
  assert.deepEqual(requests.filter((request) => /\/api\/(chat|reactions|conversations\.mark)|^wss-/.test(request)), []);
});

test('a read that waited too long for its turn is told to try again', async () => {
  const running = read('message', 'empty');
  const { error, seconds } = await read('message', 'message');
  assert.match(error, /busy/);
  assert.ok(seconds < 16, `took ${seconds} s`);
  assert.match((await running).error, /did not show an identifiable message/);
  assert.equal((await read('message', 'message')).error, null);
});

test('an error page of Slack is not taken for a change in its markup', async () => {
  const { error } = await read('message', 'glitch');
  assert.match(error, /did not show an identifiable message/);
});

test('a network failure is named, and logged by the app', async () => {
  const { error } = await read('message', 'offline');
  assert.match(error, /ERR_EMPTY_RESPONSE/);
  assert.doesNotMatch(error, /signed in/i);
  assert.match(appLog, /Reading failed: .*ERR_EMPTY_RESPONSE/);
});

test('a redirect to single sign-on asks for a sign-in and opens the window', async () => {
  const { error, seconds } = await read('message', 'saml');
  assert.match(error, /^Sign in to Slack/);
  assert.ok(seconds < 5, `took ${seconds} s`);
  await until(() => count('saml.slack.com/') === 1, 'the window opens on the workspace');
  await windowCloses(2);
});

test('a sign-in page without a form is recognised before the read times out', async () => {
  const { error, seconds } = await read('message', 'button');
  assert.match(error, /^Sign in to Slack/);
  assert.ok(seconds < 10, `took ${seconds} s`);
  await windowCloses(3);
});

test('links to other sites open in the system browser, and Slack links stay in the app', async () => {
  requests.push('links.slack.com/');
  startApp();
  const opened = () => readFileSync(openedLinks, 'utf8').trim().split('\n').sort();
  await until(() => opened().length === 3, 'three links open in the system browser');
  assert.deepEqual(opened(), ['http://plain.example/', 'https://external.example/page', 'https://external.example/popup']);
  await until(() => count('files.slack.com/report') === 1, 'the Slack link opens in the app');
  assert.equal(requests.filter((request) => /^(external|plain)\.example/.test(request)).length, 0);
});

test('an open window moves to the sign-in page once, and a retry keeps what was typed there', async () => {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await read('message', 'form');
    assert.match(error, /^Sign in to Slack/);
    await delay(500);
  }
  // The read itself opens the same address, with a parameter, once per attempt.
  assert.equal(count('form.slack.com/'), 3);
});

test('the app does not contact other services', () => {
  const known = /(^|\.)slack\.com\/|^idp\.example\//;
  assert.deepEqual(requests.filter((request) => !known.test(request)), []);
});
