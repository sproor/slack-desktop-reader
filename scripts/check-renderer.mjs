import assert from 'node:assert/strict';
import { app, BrowserWindow } from 'electron';
import * as messagePage from '../message.mjs';

// Structure and class names follow public captures of Slack's markup. All content is made up.
const avatar = '<div class="c-message_kit__gutter__left"><span class="c-avatar"><img src="data:," alt=""></span></div>';
const sender = '<span class="c-message__sender" data-qa="message_sender">'
  + '<button data-qa="message_sender_name">Example author</button></span><a class="c-timestamp">10:30 AM</a>';
const files = '<div class="c-files_container" data-qa="message_kit_files"><div class="c-message_kit__file__meta">report.pdf</div>'
  + '<a href="https://files.example/report.pdf"><span data-qa="file_name">report.pdf</span></a></div>';
const quote = '<div class="c-message_kit__attachments"><div class="c-message_attachment"><div class="c-message_attachment__body">'
  + '<button data-qa="message_sender_name">Quoted author</button><div data-qa="message-text">Quoted message</div></div></div></div>';
const reactions = '<div class="c-reaction_bar" data-qa="reaction_bar"><button class="c-reaction"><img src="data:," alt="thumbs up">2</button></div>'
  + '<div class="c-message__reply_bar"><span class="c-avatar"><img src="data:," alt="Replier"></span><button>3 replies</button></div>'
  + '<div class="c-message_actions__container"><button aria-label="More actions"><svg></svg></button></div>';
const formatted = (emoji) => '<div>First line<br>second ' + emoji + ' line</div><p>Paragraph for <a href="https://example.com">a link</a></p>'
  + '<ul><li>one</li><li>two ' + emoji + '</li></ul><pre>if (ok) {\n  deploy();\n}</pre><div>Last <span>@someone</span></div>';

function messageRow(ts, channel = 'C123') {
  return 'data-qa="message_container" data-msg-ts="' + ts + '" data-msg-channel-id="' + channel + '"';
}

function emoji(shortcode) {
  return '<span class="c-emoji" data-qa="emoji"><img src="data:," alt="' + shortcode
    + '" data-stringify-type="emoji" data-stringify-emoji="' + shortcode + '"></span>';
}

function row(content, attributes = '') {
  return '<div data-item-key="1760000000.000001"><div ' + messageRow('1760000000.000001') + attributes + '>' + avatar
    + '<div class="c-message_kit__gutter__right" data-qa="message_content">' + content + '</div></div></div>';
}

function body(content) {
  return '<div class="c-message_kit__blocks"><div class="c-message__message_blocks" data-qa="message-text">' + content + '</div></div>';
}

const author = 'Example author';
const messages = [
  ['plain text with avatar, reactions, replies and hover actions', sender + body('Plain text') + reactions,
    { text: 'Plain text', author, files: [], hasOtherContent: false }],
  ['emoji inside text', sender + body('Deploy ' + emoji(':x:') + ' prod'),
    { text: 'Deploy :x: prod', author, files: [], hasOtherContent: false }],
  ['emoji without the data attribute', sender + body('Deploy <img src="data:," alt=":x:"> prod'),
    { text: 'Deploy :x: prod', author, files: [], hasOtherContent: false }],
  ['emoji only', sender + body(emoji(':tada:') + emoji(':wave::skin-tone-4:')),
    { text: ':tada::wave::skin-tone-4:', author, files: [], hasOtherContent: false }],
  ['text and a file', sender + body('See the report') + files + reactions,
    { text: 'See the report', author, files: ['report.pdf'], hasOtherContent: true }],
  ['file only', sender + files, { text: '', author, files: ['report.pdf'], hasOtherContent: true }],
  ['file only with an empty text element', sender + body('') + files, { text: '', author, files: ['report.pdf'], hasOtherContent: true }],
  ['files container with nothing in it',
    sender + body('Plain text') + '<div class="c-files_container"><div class="c-message_kit__file__meta"></div></div>',
    { text: 'Plain text', author, files: [], hasOtherContent: false }],
  ['image block inside the text', sender + body('Chart <img src="data:," alt="chart.png">'),
    { text: 'Chart', author, files: [], hasOtherContent: true }],
  ['media in an unknown container', sender + body('Watch this') + '<div class="unknown"><video></video></div>',
    { text: 'Watch this', author, files: [], hasOtherContent: true }],
  ['second text element', sender + body('Plain text') + body('More text'),
    { text: 'Plain text', author, files: [], hasOtherContent: true }],
  ['second text element with nothing in it', sender + body('Plain text') + body(''),
    { text: 'Plain text', author, files: [], hasOtherContent: false }],
  ['comment on a quoted message', sender + body('My comment') + quote, { text: 'My comment', author, files: [], hasOtherContent: true }],
  ['quoted message before the comment', quote + sender + body('My comment'), { text: 'My comment', author, files: [], hasOtherContent: true }],
  ['quoted message without a comment', sender + quote, { text: '', author, files: [], hasOtherContent: true }],
  ['quoted message in a row that hides its sender', quote, { text: '', author: null, files: [], hasOtherContent: true }],
  ['row without its text yet', sender + body('') + reactions, null],
  ['row without its content yet', '', null],
];

void app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  try {
    const html = '<article ' + messageRow('1760000000.000001') + '>'
      + '<button data-qa="message_sender_name">Example author</button>'
      + '<div data-qa="message-text">Parent message</div></article>'
      + '<article ' + messageRow('1760000000.000004', 'C999') + '><div data-qa="message-text">Other channel</div></article>'
      + '<article ' + messageRow('1760000000.000002') + '>'
      + '<div data-qa="message-text">Example reply</div></article>';
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));

    const pageHtml = () => window.webContents.executeJavaScript('document.documentElement.outerHTML');
    const run = (pageFunction, options) => window.webContents.executeJavaScriptInIsolatedWorld(1001, [
      { code: messagePage.pageScript(pageFunction, { channel: 'C123', ...options }) },
    ]);
    const read = async (ts) => {
      const before = await pageHtml();
      const message = await run(messagePage.readMessagePage, { ts });
      assert.equal(await pageHtml(), before, 'reading must leave the page unchanged');
      return message;
    };
    const show = (content, attributes) => window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(row(content, attributes)));
    assert.deepEqual(await read('1760000000.000001'), { text: 'Parent message', author: 'Example author', files: [], hasOtherContent: false });
    assert.deepEqual(await read('1760000000.000002'), { text: 'Example reply', author: null, files: [], hasOtherContent: false });
    assert.equal(await read('1760000000.000003'), null);
    assert.equal(await read('1760000000.000004'), null, 'a message in another channel does not match');

    for (const [name, content, expected] of messages) {
      await show(content);
      assert.deepEqual(await read('1760000000.000001'), expected, name);
    }
    await show(sender + files, ' data-qa-placeholder="true"');
    assert.equal(await read('1760000000.000001'), null, 'a placeholder row is not an empty message');

    const innerText = () => window.webContents.executeJavaScript('document.querySelector(\'[data-qa="message-text"]\').innerText.trim()');
    for (const symbol of ['', emoji(':x:')]) {
      await show(sender + body(formatted(symbol)));
      const { text } = await read('1760000000.000001');
      await show(sender + body(formatted(symbol && ':x:')));
      assert.equal(text, await innerText(), 'formatted text must match innerText');
      assert.match(text, /First line\nsecond .*\n[^]*\n {2}deploy\(\);\n/);
    }

    const stamp = (ts, query = '') => '<a class="c-timestamp" href="https://example.slack.com/archives/C123/p' + ts.replace('.', '') + query + '">10:30</a>';
    const reply = (ts, content, threadTs = '1760000000.000001') => '<div ' + messageRow(ts) + '>' + content
      + stamp(ts, '?thread_ts=' + threadTs + '&cid=C123') + '</div>';
    const compact = '<div data-qa="thread_compact_gutter"></div>';
    const threadPane = (content) => '<div data-qa="threads_flexpane"><div data-qa="slack_kit_scrollbar" style="height:200px;overflow:auto">'
      + '<div data-qa="slack_kit_list">' + content + '</div></div></div>';
    const showPage = (content) => window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(content));
    const thread = { ts: '1760000000.000001' };
    await showPage(threadPane('<div ' + messageRow(thread.ts) + '>' + sender + body('Question') + stamp(thread.ts) + '</div>'
      + '<div id="C123-1760000000.000001-thread-list-Thread_separator">4 replies</div>'
      + reply('1760000000.000002', sender.replace('Example author', 'Second author') + body('First'))
      + reply('1760000000.000003', compact + body('Same author') + files)
      + reply('1760000000.000004', body('No name and not compact'))
      + reply('1760000000.000005', compact)
      + reply('1760000000.000009', sender + body('From another thread'), '1750000000.000001')));
    const page = await run(messagePage.readThreadPage, thread);
    assert.deepEqual(page.messages.map(({ ts, text, author: name, files: names }) => [ts.slice(-1), text, name, names]), [
      ['1', 'Question', author, []],
      ['2', 'First', 'Second author', []],
      ['3', 'Same author', 'Second author', ['report.pdf']],
      ['4', 'No name and not compact', null, []],
    ]);
    assert.deepEqual([page.replyCount, page.unread, page.hasReplies], [4, 1, null]);
    const scrollTop = () => window.webContents.executeJavaScript('document.querySelector(\'[data-qa="slack_kit_scrollbar"]\').scrollTop');
    await run(messagePage.readThreadPage, { ...thread, scroll: 'down' });
    assert.ok(await scrollTop() > 0, 'the pane scrolls down to its last reply');
    await run(messagePage.readThreadPage, { ...thread, scroll: 'up' });
    assert.equal(await scrollTop(), 0, 'and back up to the first message');

    const question = (extra = '') => '<div ' + messageRow(thread.ts) + '>' + sender + body('Question') + stamp(thread.ts) + extra + '</div>';
    for (const [inChannel, hasReplies] of [['', null], [question(), false], [question(reactions), true]]) {
      await showPage(inChannel + threadPane(question()));
      assert.equal((await run(messagePage.readThreadPage, thread)).hasReplies, hasReplies, 'the channel tells whether there are replies');
    }

    const unknown = '<section>' + stamp(thread.ts) + '<p>Text in unknown markup</p></section>';
    await showPage(unknown);
    assert.equal(await read(thread.ts), null);
    assert.equal(await run(messagePage.readThreadPage, thread), null);
    assert.equal(await run(messagePage.showsMessage, thread), true, 'the message is shown although its row is unknown');
    assert.equal(await run(messagePage.showsMessage, { ts: '1760000000.000002' }), false);
    await showPage('<div ' + messageRow('1760000000.000002') + '>' + body('See ' + stamp(thread.ts)) + '</div>');
    assert.equal(await run(messagePage.showsMessage, thread), false, 'a link in the text of another message is not the message');

    assert.equal(typeof messagePage.findBrowserLink, 'function');
    const launcher = '<title>Redirecting... | Slack</title><a href="slack://open">Open Slack</a>'
      + '<a href="https://unrelated.example/">use Slack in your browser</a>'
      + '<a href="https://app.slack.com/client/T123">use Slack in your browser</a>';
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(launcher));
    const findBrowserLink = '(' + messagePage.findBrowserLink.toString() + ')()';
    assert.equal(
      await window.webContents.executeJavaScriptInIsolatedWorld(1001, [{ code: findBrowserLink }]),
      'https://app.slack.com/client/T123',
    );
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<title>General | Slack</title><a href="https://app.slack.com/client/T123">use Slack in your browser</a>'));
    assert.equal(await window.webContents.executeJavaScriptInIsolatedWorld(1001, [{ code: findBrowserLink }]), null);
    const messageLauncher = '<div data-qa="ssb_redirect_loading_page"><p data-qa="loading_messages">'
      + '<a href="https://example.slack.com/messages/C123/p1760000000000001">open this link in your browser</a></p></div>';
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(messageLauncher));
    assert.equal(
      await window.webContents.executeJavaScriptInIsolatedWorld(1001, [{ code: findBrowserLink }]),
      'https://example.slack.com/messages/C123/p1760000000000001',
    );
    console.log('Sandboxed Electron renderer: exact message, thread, their content and web launch fallback verified.');
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
