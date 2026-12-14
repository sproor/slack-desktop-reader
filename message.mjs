export function isSlackHost(hostname) {
  return hostname === 'slack.com' || hostname.endsWith('.slack.com');
}

export function workspaceWebUrl(input) {
  const url = new URL(input);
  const isWorkspace = /^[a-z0-9-]+\.slack\.com$/.test(url.hostname);
  const hasLaunchParameters = [...url.searchParams.keys()].some((key) => key !== '_gl');
  if (!isWorkspace || url.protocol !== 'https:' || url.username || url.password || url.port
      || hasLaunchParameters || url.hash || url.pathname !== '/ssb/redirect') {
    return null;
  }

  return url.origin + '/';
}

export function parsePermalink(input) {
  let link;
  try {
    link = new URL(input);
  } catch {
    throw new Error('Provide an HTTPS Slack message link from Copy link.');
  }

  const match = /^\/archives\/([CGD][A-Z0-9]+)\/p(\d{10})(\d{5,6})\/?$/.exec(link.pathname);
  if (!match || link.protocol !== 'https:' || !isSlackHost(link.hostname)
      || link.username || link.password || link.port) {
    throw new Error('Provide an HTTPS Slack message link from Copy link.');
  }

  const [, channel, seconds, fraction] = match;
  const micros = fraction.padStart(6, '0');
  const ts = seconds + '.' + micros;
  return {
    url: link.href,
    channel,
    ts,
    timestamp: new Date(Number(seconds) * 1000 + Number(micros.slice(0, 3))).toISOString(),
  };
}

// Slack opens the thread pane only for a link that names the thread, even for the thread's first message.
function threadMessageUrl(origin, channel, ts, threadTs) {
  return `${origin}/archives/${channel}/p${ts.replace('.', '')}?` + new URLSearchParams({ thread_ts: threadTs, cid: channel });
}

export function parseThreadLink(input) {
  const { url, channel, ts } = parsePermalink(input);
  const { origin, searchParams } = new URL(url);
  const threadTs = searchParams.get('thread_ts') ?? ts;
  if (!/^\d{10}\.\d{6}$/.test(threadTs)) {
    throw new Error('Provide an HTTPS Slack message link from Copy link.');
  }

  return { url: threadMessageUrl(origin, channel, threadTs, threadTs), channel, ts: threadTs };
}

export function threadMessage({ url, channel, ts: threadTs }, { ts, ...content }) {
  const link = parsePermalink(threadMessageUrl(new URL(url).origin, channel, ts, threadTs));
  return { timestamp: link.timestamp, url: link.url, ...content };
}

// Builds the code that runs one of the page functions below in Slack's isolated world.
export function pageScript(read, options) {
  return `(() => { ${readRow}\nreturn (${read})(${JSON.stringify(options)}); })()`;
}

// The page functions are serialized, so they can use only readRow and what the page itself provides.
function readRow(row) {
  const emoji = 'img:is([data-stringify-emoji], [alt^=":"][alt$=":"])';
  const media = `:is(img, video, audio, iframe):not(${emoji})`;
  const attachments = '.c-message_kit__attachments, [class*="c-message_attachment"]';
  // An empty container, or one with only an empty caption line, holds no content.
  const card = `:is(.c-files_container, [data-qa="message_kit_files"], ${attachments}) > :not(.c-message_kit__file__meta:empty)`;
  const decoration = '.c-message_kit__gutter__left, .c-avatar, .c-message__sender, .c-reaction_bar, .c-message__reply_bar';

  // A quoted message has its own text, sender and files, which must not be taken for this one's.
  const findOwn = (node, selector) => [...node.querySelectorAll(selector)].filter((found) => !found.closest(attachments));

  function findAuthor() {
    const box = (node) => (node.closest('[data-qa="virtual-list-item"]') ?? node).getBoundingClientRect();
    const list = row.closest('[data-qa="slack_kit_list"]');
    const rows = list ? [...list.querySelectorAll('[data-msg-ts]')] : [row];
    for (let index = rows.indexOf(row); index >= 0; index--) {
      const [sender] = findOwn(rows[index], '[data-qa="message_sender_name"]');
      if (sender) {
        return sender.innerText.trim() || null;
      }
      // Slack shows a compact row without a name when the message right above it has the same author.
      const isCompact = rows[index].querySelector('[data-qa$="compact_gutter"]');
      const gap = index > 0 && box(rows[index]).top - box(rows[index - 1]).bottom;
      if (!isCompact || Math.abs(gap) > 8) {
        return null;
      }
    }
    return null;
  }

  const [body, ...otherBodies] = findOwn(row, '[data-qa="message-text"]');
  let text = '';
  if (body) {
    // innerText skips images and needs the live layout, so shortcodes stay in the page only while it is read.
    const shortcodes = [...body.querySelectorAll(emoji)].map((image) => {
      const shortcode = document.createTextNode(image.dataset.stringifyEmoji || image.alt);
      image.before(shortcode);
      return shortcode;
    });
    text = body.innerText.trim();
    shortcodes.forEach((shortcode) => shortcode.remove());
  }

  const hasCard = Boolean(row.querySelector(card) || body?.querySelector(media));
  // Without text, only a card shows that the row has rendered. Other images may just be an avatar.
  if (!text && (!hasCard || row.matches('[data-qa-placeholder="true"]'))) {
    return null;
  }

  return {
    text,
    author: findAuthor(),
    files: findOwn(row, '[data-qa="message_kit_files"] [data-qa="file_name"]').map((name) => name.textContent.trim()).filter(Boolean),
    hasOtherContent: hasCard || otherBodies.some((other) => !body.contains(other) && other.innerText.trim())
      || Boolean(row.querySelector(`${media}:not(:is(${decoration}) *)`)),
  };
}

export function readMessagePage({ ts, channel }) {
  for (const row of document.querySelectorAll(`[data-msg-ts="${ts}"][data-msg-channel-id="${channel}"]`)) {
    const message = readRow(row);
    if (message) {
      return message;
    }
  }

  return null;
}

// Reads the replies Slack has rendered, then optionally scrolls the thread pane up or down.
export function readThreadPage({ ts: threadTs, channel, scroll }) {
  const pane = document.querySelector('[data-qa="threads_flexpane"]');
  const scroller = pane?.querySelector('[data-qa="slack_kit_scrollbar"]');
  if (!scroller) {
    return null;
  }

  // The pane can still show the thread that was open before, so each reply must link to this one.
  const rows = [...pane.querySelectorAll(`[data-msg-ts][data-msg-channel-id="${channel}"]`)]
    .filter((row) => row.dataset.msgTs === threadTs || row.querySelector(`a[href*="thread_ts=${threadTs}"]`));
  const messages = rows.map((row) => ({ ts: row.dataset.msgTs, message: readRow(row) }))
    .filter(({ message }) => message)
    .map(({ ts, message }) => ({ ts, ...message }));
  if (!messages.length) {
    return null;
  }

  // The line under the first message reads "5 replies". It is missing when there are none.
  const count = pane.querySelector('[id$="Thread_separator"]')?.innerText.replace(/\D/g, '');
  // The channel next to the pane shows a reply bar under a message that has replies. It is null without that row.
  const inChannel = [...document.querySelectorAll(`[data-msg-ts="${threadTs}"][data-msg-channel-id="${channel}"]`)]
    .find((row) => !pane.contains(row) && readRow(row));
  const hasReplies = inChannel ? Boolean(inChannel.querySelector('.c-message__reply_bar')) : null;
  const position = scroller.scrollTop + '/' + scroller.scrollHeight;
  if (scroll) {
    // Moving from the outermost rendered reply cannot skip any. It stays in view for the author of a compact row next to it.
    const view = scroller.getBoundingClientRect();
    const distance = scroll === 'up'
      ? Math.min(0, rows[0].getBoundingClientRect().top - (view.top + view.height * 0.7))
      : Math.max(0, rows.at(-1).getBoundingClientRect().bottom - (view.top + view.height * 0.3));
    scroller.scrollTop += distance;
  }
  return { messages, unread: rows.length - messages.length, replyCount: count ? Number(count) : null, hasReplies, position };
}

// Every message Slack shows has a timestamp that links to it, whatever the markup around it.
// A page at the address of the message is not the client but an error page, which can link to itself.
export function showsMessage({ ts, channel }) {
  const path = `/archives/${channel}/p${ts.replace('.', '')}`;
  return location.pathname !== path && [...document.querySelectorAll('a[href]')].some((link) => link.pathname === path
    && !link.closest('[data-qa="message-text"], .c-message_kit__attachments, [class*="c-message_attachment"]'));
}

// Serialized into the isolated world on Slack's desktop-launch interstitial.
export function findBrowserLink() {
  if (location.pathname.startsWith('/client/')) {
    return null;
  }

  const messageLauncher = document.querySelector('[data-qa="ssb_redirect_loading_page"] [data-qa="loading_messages"]');
  const workspaceLauncher = /^(?:Redirecting|Launching)\b/i.test(document.title);
  if (!messageLauncher && !workspaceLauncher) {
    return null;
  }

  const label = messageLauncher ? 'open this link in your browser' : 'use slack in your browser';
  const scope = messageLauncher || document;
  for (const link of scope.querySelectorAll('a[href]')) {
    if (link.textContent.trim().replace(/\s+/g, ' ').toLowerCase() !== label) {
      continue;
    }

    const target = new URL(link.href, location.href);
    if (target.protocol === 'https:'
        && (target.hostname === 'slack.com' || target.hostname.endsWith('.slack.com'))
        && !target.username && !target.password && !target.port && target.href !== location.href) {
      return target.href;
    }
  }

  return null;
}
