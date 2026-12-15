import { app, BrowserWindow, Menu, session, shell } from 'electron';
import { lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  findBrowserLink, isSlackHost, pageScript, parsePermalink, parseThreadLink, readMessagePage, readThreadPage, showsMessage,
  threadMessage, workspaceWebUrl,
} from './message.mjs';
import { socketPath } from './local.mjs';
import { clientWorkspaceUrl, isAllowedRequest, isSignInPage, savedWorkspaceUrl } from './navigation.mjs';

const signInUrl = 'https://slack.com/signin';
const slackHome = 'https://app.slack.com/';
const loadingTimeout = 'Slack did not finish loading this message in time. Try the same link again.';
const preferences = {
  partition: 'persist:slack-reader',
  nodeIntegration: false,
  contextIsolation: true,
  sandbox: true,
};

// The text of these errors is written for the agent. Any other error is only logged.
class ReadError extends Error {}

class SignInError extends ReadError {
  constructor() {
    super('Sign in to Slack in the app window, then try the same link again.');
  }
}

function openPage(url, contents) {
  return contents.loadURL(url).catch((error) => {
    if (error.code !== 'ERR_ABORTED') {
      throw new ReadError(`Slack could not be opened (${error.code}). Check the network connection, then try the same link again.`);
    }
  });
}

async function browserFallback(contents) {
  const source = contents.getURL();
  const url = new URL(source || 'about:blank');
  if (url.protocol !== 'https:' || !isSlackHost(url.hostname) || url.pathname.startsWith('/client/')) {
    return null;
  }

  const href = await contents.executeJavaScriptInIsolatedWorld(1001, [{ code: '(' + findBrowserLink.toString() + ')()' }]);
  if (typeof href !== 'string' || contents.getURL() !== source) {
    return null;
  }

  const target = new URL(href);
  return target.protocol === 'https:' && isSlackHost(target.hostname) && !target.username
    && !target.password && !target.port && target.href !== source ? target.href : null;
}

function wireSlackWindow(contents, rememberWorkspace) {
  function openWorkspace(url) {
    const target = workspaceWebUrl(url);
    if (!target) {
      return false;
    }

    setImmediate(() => {
      if (!contents.isDestroyed()) {
        rememberWorkspace(target);
        void openPage(target, contents).catch(() => {});
      }
    });
    return true;
  }

  // A link in a message can lead anywhere, so it opens in the system browser, which shows its address.
  // This applies only to links in the client, because single sign-on has to stay in the app.
  function openExternally(url) {
    const { protocol, hostname } = new URL(url);
    if (!clientWorkspaceUrl(contents.getURL()) || !/^https?:$/.test(protocol) || (protocol === 'https:' && isSlackHost(hostname))) {
      return false;
    }

    void shell.openExternal(url).catch(() => console.warn('Could not open a link in the system browser.'));
    return true;
  }

  contents.on('will-navigate', (event) => {
    if (openExternally(event.url) || new URL(event.url).protocol !== 'https:' || openWorkspace(event.url)) {
      event.preventDefault();
    }
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (openExternally(url) || new URL(url).protocol !== 'https:' || openWorkspace(url)) {
      return { action: 'deny' };
    }
    return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: preferences } };
  });
  contents.on('did-create-window', (child) => wireSlackWindow(child.webContents, rememberWorkspace));

  const followed = new Set();
  function followBrowserLink() {
    void browserFallback(contents).then((target) => {
      if (target && !followed.has(target) && !contents.isDestroyed()) {
        followed.add(target);
        console.info('Continuing into Slack Web in the app.');
        return openPage(target, contents);
      }
    }).catch(() => {
      // If the page was closed or changed during inspection the manual link is still available.
    });
  }
  contents.on('dom-ready', followBrowserLink);
  contents.on('did-finish-load', followBrowserLink);
}

function runInPage(contents, read, options) {
  return contents.executeJavaScriptInIsolatedWorld(1001, [{ code: pageScript(read, options) }]);
}

// Waits until the page function finds what the link points to.
async function extract(link, contents, read) {
  const allowedHosts = new Set([new URL(link.url).hostname, 'app.slack.com']);
  const deadline = Date.now() + 16_000;
  const followed = new Set();
  let signInSince = null;
  let formSince = null;

  function showsSignInForm() {
    const code = '!!document.querySelector(\'input[type="email"], input[type="password"]\')';
    return contents.executeJavaScriptInIsolatedWorld(1001, [{ code }]);
  }

  function readPage(url, pageFunction = read) {
    return url?.protocol === 'https:' && allowedHosts.has(url.hostname) ? runInPage(contents, pageFunction, link) : null;
  }

  while (Date.now() < deadline) {
    const url = URL.parse(contents.getURL());
    // Electron holds isolated-world calls until loading stops, which one stalled resource can prevent forever.
    if (!url || contents.isLoadingMainFrame()) {
      signInSince = null;
      formSince = null;
      await delay(250);
      continue;
    }

    const fallback = await browserFallback(contents);
    if (fallback && !followed.has(fallback)) {
      followed.add(fallback);
      await Promise.race([openPage(fallback, contents), delay(5500)]);
      continue;
    }

    if (isSignInPage(url)) {
      // A signed-in session can pass through these addresses, so only a page that stays is final.
      // A form settles it sooner, but a single sign-on page can have just a button.
      signInSince ??= Date.now();
      formSince = await showsSignInForm() ? formSince ?? Date.now() : null;
      if (Date.now() - signInSince >= 6000 || (formSince && Date.now() - formSince >= 3000)) {
        break;
      }
    } else {
      signInSince = null;
      formSince = null;
      const found = await readPage(url);
      if (found) {
        return found;
      }
    }

    await delay(250);
  }

  const stalled = contents.isLoadingMainFrame();
  if (stalled) {
    // The time is up anyway, and ending the load lets Electron read a row that is already visible.
    contents.stop();
  }

  const finalUrl = URL.parse(contents.getURL());
  if (finalUrl && isSignInPage(finalUrl) && (!stalled || await showsSignInForm())) {
    throw new SignInError();
  }

  if (stalled) {
    const found = finalUrl && !isSignInPage(finalUrl) && await readPage(finalUrl);
    if (found) {
      return found;
    }
    throw new ReadError(loadingTimeout);
  }

  if (await readPage(finalUrl, showsMessage)) {
    throw new ReadError('Slack shows this message, but the reader did not recognise the page around it. Slack may have changed its page, so do not retry: tell the user that Slack Desktop Reader needs an update.');
  }

  throw new ReadError('Slack did not show an identifiable message for this link. Check that you can open it in your workspace.');
}

async function readMessage(link, contents) {
  const message = await extract(link, contents, readMessagePage);
  return { url: link.url, channel: link.channel, timestamp: link.timestamp, ...message };
}

async function readThread(link, contents) {
  const found = new Map();
  let page = await extract(link, contents, readThreadPage);
  let replyCount = null;
  let hasReplies = null;
  let complete = false;
  let scroll = 'up';
  let progress = '';
  let progressAt = Date.now();
  // Together with the time extract() may take, this stays below the limit for the whole read.
  const deadline = Date.now() + 14_000;

  while (Date.now() < deadline) {
    for (const message of page?.messages ?? []) {
      // The author of a compact row is known only while the row that names them is rendered too.
      found.set(message.ts, { ...message, author: message.author ?? found.get(message.ts)?.author ?? null });
    }
    replyCount = page?.replyCount ?? replyCount;
    hasReplies = page?.hasReplies ?? hasReplies;

    if (found.has(link.ts) && replyCount !== null && found.size > replyCount) {
      complete = true;
      break;
    }

    const current = [found.size, page?.position, page?.unread].join(' ');
    if (current !== progress) {
      progress = current;
      progressAt = Date.now();
    }
    // Slack renders only the part of a long thread around the visible rows and can load the rest while it scrolls.
    const idle = Date.now() - progressAt;
    if (idle > 1500) {
      // Slack can show the first message well before the replies it announces.
      const isAwaitingReplies = found.size === 1 && (hasReplies || replyCount > 0);
      if (scroll === 'down' && !isAwaitingReplies) {
        // The first message alone in the pane is a whole thread only if the channel shows no replies under it either.
        complete = replyCount === null && hasReplies === false && found.size === 1 && found.has(link.ts);
        break;
      }
      scroll = 'down';
      progressAt = Date.now();
    }

    const isFilling = page?.unread && idle < 1000;
    await delay(100);
    page = await runInPage(contents, readThreadPage, { ...link, scroll: isFilling ? null : scroll });
  }

  const messages = [...found.values()].sort((a, b) => (a.ts < b.ts ? -1 : 1));
  return {
    url: link.url,
    channel: link.channel,
    complete,
    replyCount: complete ? messages.length - 1 : replyCount,
    messages: messages.map((message) => threadMessage(link, message)),
  };
}

const readers = new Map([
  ['/message', { parse: parsePermalink, read: readMessage }],
  // A hidden window draws almost no frames on Wayland, and without them Slack does not render a scrolled thread.
  // In a window narrower than about 1000 pixels Slack hides the channel, which shows whether the thread has replies.
  ['/thread', { parse: parseThreadLink, read: readThread, offscreen: true, width: 1200 }],
]);

if (app.requestSingleInstanceLock()) {
  void start().catch((error) => {
    console.error('Slack Desktop Reader failed to start:', error.message);
    app.exit(1);
  });
} else {
  app.quit();
}

async function start() {
  await app.whenReady();
  // Without this listener Electron quits when the last window closes, but the MCP tool needs the app in the background.
  app.on('window-all-closed', () => {});

  const slackSession = session.fromPartition(preferences.partition);
  slackSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  slackSession.setPermissionCheckHandler(() => false);
  // The app only reads. Whatever is typed or clicked in a Slack page, nothing that would send or change something leaves it.
  slackSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !isAllowedRequest(details.url) }));
  // Chromium downloads a spelling dictionary from Google for each language, even while the spell checker is off.
  slackSession.setSpellCheckerLanguages([]);
  const lastWorkspaceFile = join(app.getPath('userData'), 'last-workspace');
  let remembered = null;
  try {
    remembered = savedWorkspaceUrl(readFileSync(lastWorkspaceFile, 'utf8'));
  } catch {
    // The workspace chooser also works when there is no saved workspace.
  }

  function rememberWorkspace(url) {
    if (!url || url === remembered) {
      return;
    }
    try {
      writeFileSync(lastWorkspaceFile, url, { mode: 0o600 });
      remembered = url;
    } catch (error) {
      console.warn('Could not remember the Slack workspace:', error.code);
    }
  }

  let window = null;
  let closeAfterSignIn = false;

  function openWindow(url) {
    const opened = new BrowserWindow({ width: 1200, height: 820, title: 'Slack Desktop Reader', webPreferences: preferences });
    const contents = opened.webContents;
    window = opened;
    opened.on('closed', () => {
      window = null;
    });

    wireSlackWindow(contents, rememberWorkspace);
    // Slack switches workspaces with full navigations and with pushState.
    contents.on('did-navigate', (_event, address) => rememberWorkspace(clientWorkspaceUrl(address)));
    contents.on('did-navigate-in-page', (_event, address, isMainFrame) => {
      if (isMainFrame) {
        rememberWorkspace(clientWorkspaceUrl(address));
      }
    });
    contents.on('did-finish-load', () => {
      // A signed-out client page also finishes loading before it moves on to the sign-in form.
      setTimeout(() => {
        if (closeAfterSignIn && !opened.isDestroyed() && clientWorkspaceUrl(contents.getURL())) {
          console.info('Signed in. Continuing in the background.');
          opened.destroy();
        }
      }, 5000);
    });

    void openPage(url, contents)
      .catch(() => openPage(slackHome, contents))
      .catch(() => openPage(signInUrl, contents))
      .catch(() => {});
  }

  function requestSignIn(url) {
    if (!window) {
      closeAfterSignIn = true;
      openWindow(url);
      return;
    }

    // The user may be typing on a sign-in page already, and loading it again would clear the form.
    const address = window.webContents.getURL();
    const current = URL.parse(address);
    if (closeAfterSignIn || address === url || (current && isSignInPage(current))) {
      return;
    }
    void openPage(url, window.webContents).catch(() => {});
    window.restore();
    window.focus();
  }

  app.on('second-instance', () => {
    closeAfterSignIn = false;
    if (window) {
      window.restore();
      window.focus();
    } else {
      openWindow(remembered ?? slackHome);
    }
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Slack', submenu: [
      { label: 'Sign in', click: () => { if (window) { void openPage(signInUrl, window.webContents).catch(() => {}); } } },
      { role: 'reload' },
      { role: 'quit' },
    ] },
    { role: 'editMenu' },
  ]));

  // Slack sets this cookie at sign-in. An expired session is noticed by the next read instead.
  const [signedIn] = await slackSession.cookies.get({ url: slackHome, name: 'd' });
  if (signedIn) {
    console.info('Running in the background. Start the app again to open its window.');
  } else {
    requestSignIn(signInUrl);
  }

  // Reads run one at a time, each in its own background window. This settles when the last read in the queue is over.
  let queue = Promise.resolve();
  const server = createServer(async (request, response) => {
    function send(status, value) {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(value));
    }

    // A request path such as // is not a valid URL.
    const requestUrl = URL.parse(request.url, 'http://localhost');
    const readerFor = readers.get(requestUrl?.pathname);
    if (request.method !== 'GET' || !readerFor) {
      send(404, { error: 'Endpoint not found.' });
      return;
    }

    let link;
    try {
      link = readerFor.parse(requestUrl.searchParams.get('url'));
    } catch (error) {
      send(400, { error: error.message });
      return;
    }

    const previous = queue;
    const turn = Promise.withResolvers();
    queue = Promise.all([previous, turn.promise]);

    // Electron never settles a call into a page that hangs, crashes or closes, so these must end the read.
    const stopped = Promise.withResolvers();
    stopped.promise.catch(() => {});
    // A sent answer closes the response too, but then the read is over already.
    response.once('close', () => stopped.reject(new ReadError('The request was cancelled.')));

    let reader;
    let readTimeout;
    try {
      // Together with the limit for the read itself, this stays below the 60 seconds an agent waits for an answer.
      const isMyTurn = await Promise.race([stopped.promise, previous.then(() => true), delay(15_000, false)]);
      if (!isMyTurn) {
        send(409, { error: 'Slack Desktop Reader is busy with other messages. Try the same link again in a moment.' });
        return;
      }

      reader = new BrowserWindow({ show: false, width: readerFor.width, webPreferences: { ...preferences, backgroundThrottling: false, offscreen: Boolean(readerFor.offscreen) } });
      reader.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      reader.webContents.on('will-redirect', (event) => {
        const target = new URL(event.url);
        if (target.protocol === 'https:' && isSlackHost(target.hostname)) {
          return;
        }
        event.preventDefault();
        if (event.isMainFrame && !isSlackHost(target.hostname)) {
          // Slack sends a message link to another site only for single sign-on.
          stopped.reject(new SignInError());
        }
      });

      const gone = () => stopped.reject(new ReadError('Slack did not return this message because its page crashed or closed. Try the same link again.'));
      reader.once('closed', gone);
      reader.webContents.once('render-process-gone', gone);
      readTimeout = setTimeout(() => stopped.reject(new ReadError(loadingTimeout)), 40_000);
      // A failed navigation reports its own error here. extract() handles a page that is still loading.
      const navigation = Promise.race([openPage(link.url, reader.webContents), delay(5500)]);
      const result = await Promise.race([stopped.promise, navigation.then(() => readerFor.read(link, reader.webContents))]);
      send(200, result);
    } catch (error) {
      if (response.destroyed) {
        return;
      }
      console.error('Reading failed:', error instanceof ReadError ? error.message : error);
      if (error instanceof SignInError) {
        requestSignIn(new URL(link.url).origin + '/');
      }
      send(502, {
        error: error instanceof ReadError
          ? error.message
          : 'Could not read this message because of an unexpected error. The output of the app has the details.',
      });
    } finally {
      clearTimeout(readTimeout);
      if (reader && !reader.isDestroyed()) {
        reader.destroy();
      }
      turn.resolve();
    }
  });

  const socket = socketPath();
  try {
    if (!lstatSync(socket).isSocket()) {
      throw new Error('The Slack Desktop Reader socket path is occupied.');
    }
    unlinkSync(socket);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
  server.on('error', (error) => {
    console.error('Slack Desktop Reader listener failed:', error.message);
    app.quit();
  });
  server.listen(socket, () => console.info('Slack Desktop Reader is ready.'));
  app.on('before-quit', () => server.close());
}
