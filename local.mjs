import { lstatSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { get } from 'node:http';

export function socketPath() {
  const dir = join(homedir(), '.slack-desktop-reader');
  mkdirSync(dir, { mode: 0o700, recursive: true });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
    throw new Error('The Slack Reader socket directory must be private and owned by this user.');
  }
  return join(dir, 'reader.sock');
}

function read(path, url, signal) {
  return new Promise((resolve, reject) => {
    const query = new URLSearchParams({ url });
    const request = get({ socketPath: socketPath(), path: path + '?' + query, signal }, async (response) => {
      try {
        const chunks = [];
        for await (const chunk of response) {
          chunks.push(chunk);
        }
        const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (response.statusCode !== 200) {
          throw new Error(result.error);
        }
        resolve(result);
      } catch (error) {
        reject(error);
      }
    });
    request.setTimeout(60_000, () => request.destroy(new Error('Slack Reader timed out.')));
    request.on('error', (error) => {
      if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') {
        reject(new Error('Start Slack Desktop Reader with npm start, then sign in to Slack in its window.'));
      } else {
        reject(error);
      }
    });
  });
}

export function readMessage(url, signal) {
  return read('/message', url, signal);
}

export function readThread(url, signal) {
  return read('/thread', url, signal);
}
