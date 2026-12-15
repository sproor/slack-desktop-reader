# Slack Desktop Reader

Lets an AI agent read a Slack message or a whole thread by its link, using your own signed-in Slack session.

It is a small Electron app that opens the real Slack web client, plus a local [MCP](https://modelcontextprotocol.io) server. You sign in once on Slack’s own page. There is no API key, no Slack app to register and no separate browser to keep open. It only reads: there is no tool for sending or changing anything, and the app blocks Slack’s own page from doing so too.

> This is an unofficial project. It is not affiliated with or endorsed by Slack. It reads the pages of the Slack web client, so a change in Slack can break it. Check that your workspace’s rules allow tools like this before you use it at work.

## Requirements

- Linux with a graphical session. It was tested on Ubuntu 24.04 with Wayland. macOS is untested. Windows is not supported, because the app relies on Unix file permissions.
- Node.js 22.12 or later.

## Install and start

```sh
git clone https://github.com/sproor/slack-desktop-reader.git
cd slack-desktop-reader
npm ci
npm start
```

In a Wayland session, use `npm start -- --ozone-platform=wayland` if Electron defaults to X11.

At the first start a window opens on Slack’s sign-in page. After the sign-in it closes by itself, and the app keeps running in the background. The window opens again only when a read finds that the session has expired. If it is open already, it moves to the sign-in page.

To keep the app running after the terminal is closed, start it detached:

```sh
setsid npm start -- --ozone-platform=wayland >/dev/null 2>&1 &
```

Start the app again to open its window on the workspace it last showed. Closing the window leaves the app in the background. Use **Slack → Quit** in the window menu to stop it, and **Slack → Sign in** to start at Slack’s sign-in page.

### If Electron reports a SUID sandbox error

Some distributions, Ubuntu 24.04 among them, restrict the user namespaces that Chromium’s sandbox needs. Give Electron’s sandbox helper the permissions it asks for, and repeat this after each `npm ci`. The first command downloads Electron if it is not there yet:

```sh
npx install-electron
sudo chown root:root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

Do not turn the sandbox off with `--no-sandbox`: the app shows content written by other people.

## Connect an agent

Run these in the project folder. They register the server for all your projects.

Claude Code:

```sh
claude mcp add --scope user slack-desktop-reader -- "$(command -v node)" "$PWD/mcp.mjs"
```

Codex:

```sh
codex mcp add slack-desktop-reader -- "$(command -v node)" "$PWD/mcp.mjs"
```

For other MCP hosts that accept JSON configuration, use absolute paths:

```json
{
  "mcpServers": {
    "slack-desktop-reader": {
      "command": "node",
      "args": ["/path/to/slack-desktop-reader/mcp.mjs"]
    }
  }
}
```

Start a new agent session afterwards. Then copy a link in Slack with **More actions → Copy link** and ask, for example:

> Read this whole thread and list the open tasks: https://example.slack.com/archives/C123/p1760000000000001

## Tools

Both tools take the HTTPS URL from Slack’s **Copy link** action. Opening a conversation may update its read status.

`slack_read_message` returns one message:

- `text`, with emoji as shortcodes such as `:x:`.
- `author`, or `null` when Slack does not show a name.
- `files`, the names of the attached files. Their content is not read.
- `hasOtherContent`, which is `true` when the message has, or may have, content that the text leaves out, such as files, images, link previews or a quoted message. The text can then be empty.
- `timestamp` (UTC), `channel` and `url`.

`slack_read_thread` takes a link to any message in the thread and returns `messages`, the first message and its replies in order, each with the fields above except `channel`. `complete` is `true` only when every reply that Slack counts was read, or when Slack shows that there are none. Otherwise compare the number of messages with `replyCount`, which is `null` when Slack did not show it. Reading stops after about 14 seconds of scrolling, so a very long thread can be incomplete.

The tools report an error when the message cannot be located, the page does not finish loading in time, the network fails, or Slack requires sign-in. A separate error says that Slack shows the message but the reader did not recognise the page. That means Slack may have changed its page and the reader needs an update.

One read takes about three seconds, because each one loads the Slack client in a new hidden window. Reads run one at a time. A read that comes during another one waits for its turn for up to 15 seconds, and then reports that the app is busy. Cancelling a tool call stops its read.

## Security and privacy

- The Slack session stays in the app’s own Chromium profile, in Electron’s user data folder (`~/.config/slack-desktop-reader` on Linux). The app does not read or export passwords, and it only checks that Slack’s session cookie exists.
- The MCP server talks to the app over a Unix socket in `~/.slack-desktop-reader`, a folder that only your user can open. No network port is opened.
- Slack pages run with the Chromium sandbox and context isolation on, and without Node.js.
- The app cancels every request of the Slack page that would send or change something in the workspace: messages, edits, reactions, files, drafts, read marks, settings and the like. It also keeps Slack’s live connection closed, so you do not appear online while it reads. This holds for whatever is typed or clicked in its window. The list of blocked requests is based on the names of Slack’s methods, so a new kind of request could need an update.
- Links from Slack to other sites open in your system browser. Only Slack itself and its sign-in pages, single sign-on included, open in the app.
- Whatever the tools return goes to the agent you connected, and so to its model provider.
- Messages are written by other people and can contain instructions aimed at an agent. The tool descriptions tell agents to treat them as untrusted, but that is not a guarantee.

To remove all stored data, quit the app and delete both folders.

## Development

```sh
npm test
npm run test:renderer
npm run test:app
```

The renderer check runs the page functions in a sandboxed Electron window on made-up HTML. Add `-- --ozone-platform=headless` to run it without a display.

The app check runs the whole app and the MCP server against a made-up Slack on your computer. It uses its own profile and socket, so the app you use can keep running. It takes about a minute and needs Linux and `openssl`.

None of these contact Slack, so they cannot show that Slack has changed its page.

| File | Purpose |
| --- | --- |
| `main.mjs` | Electron app: windows, sign-in, the local socket and reading |
| `message.mjs` | Link parsing and the functions that read Slack’s page |
| `navigation.mjs` | Recognising sign-in and workspace addresses, and the requests the app blocks |
| `local.mjs` | Private socket folder and the client for it |
| `mcp.mjs` | MCP server |

## License

[MIT](LICENSE)
