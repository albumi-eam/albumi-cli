#!/usr/bin/env tsx
/**
 * CLI login: get an API key for this machine from an Albumi server.
 *
 * Usage: albumi login [<server-url>] [--manual]
 * The server is the address you open Albumi at, e.g. https://albumi.example.com.
 * Without it: $ALBUMI_API_URL, then https://my.albumi.app.
 *
 * Flow:
 * 1. Starts a local HTTP server on a random port
 * 2. Opens the browser at <server>/auth/mcp-authorize
 * 3. User signs in and authorizes
 * 4. The server redirects to the local callback with an API key
 * 5. The server address and key are stored in ~/.albumi/credentials.json
 *
 * With --manual (and over SSH) no local server is started: the page shows the key and the user
 * pastes it into the terminal.
 */

import * as http from "http";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import * as readline from "readline";
import { execFile } from "child_process";

const DEFAULT_API_URL = "https://my.albumi.app";

interface CallbackParams {
  token?: string;
  email?: string;
  error?: string;
}

function getConfigDir(): string {
  return process.env.ALBUMI_CONFIG_DIR || path.join(os.homedir(), ".albumi");
}

/**
 * The server's origin, for "https://albumi.example.com/anything" too. The CLI calls
 * <origin>/api/... and <origin>/auth/..., so a path cannot be kept.
 */
export function serverOrigin(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error(`"${input}" is not a URL. Example: albumi login https://albumi.example.com`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`The server address must start with https:// or http://, got "${input}"`);
  }
  return url.origin;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function page(title: string, color: string, body: string): string {
  return `
    <html><body style="font-family: system-ui; padding: 40px; text-align: center;">
      <h2 style="color: ${color};">${title}</h2>
      ${body}
      <p style="color: #666;">You can close this window.</p>
    </body></html>
  `;
}

function openBrowser(url: string): void {
  // Arguments, not a shell command line: the URL holds the server address the user typed.
  // On failure the user opens the printed URL by hand.
  const ignore = () => {};
  if (process.platform === "darwin") {
    execFile("open", [url], ignore);
  } else if (process.platform === "win32") {
    execFile("rundll32", ["url.dll,FileProtocolHandler", url], ignore);
  } else {
    execFile("xdg-open", [url], ignore);
  }
}

/** Stores the server and key, readable by the current user only. */
function saveCredentials(apiUrl: string, token: string, email: string): string {
  const configDir = getConfigDir();
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const file = path.join(configDir, "credentials.json");
  const credentials = { apiUrl, token, email, createdAt: new Date().toISOString() };
  fs.writeFileSync(file, JSON.stringify(credentials, null, 2), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return file;
}

async function login(apiUrl: string): Promise<void> {
  console.log(`\nAuthenticating with ${apiUrl}...\n`);

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url || "/", `http://localhost`);

      if (url.pathname !== "/callback") {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const params: CallbackParams = {
        token: url.searchParams.get("token") || undefined,
        email: url.searchParams.get("email") || undefined,
        error: url.searchParams.get("error") || undefined,
      };
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      server.close();

      if (params.error) {
        res.end(page("Authentication Failed", "#dc2626", `<p>${escapeHtml(params.error)}</p>`));
        reject(new Error(params.error));
        return;
      }
      if (!params.token) {
        res.end(page("Invalid Response", "#dc2626", "<p>Missing token in callback.</p>"));
        reject(new Error("Missing token"));
        return;
      }

      const file = saveCredentials(apiUrl, params.token, params.email || "");
      const who = escapeHtml(params.email || "user");
      res.end(page("Authenticated!", "#16a34a", `<p>Logged in as <strong>${who}</strong></p>`));

      console.log(`  Authenticated as ${params.email || "user"}`);
      console.log(`  Credentials saved to ${file}`);
      console.log();
      resolve();
    });

    // Listen on random port
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed to start local server"));
        return;
      }

      const callbackUrl = `http://127.0.0.1:${addr.port}/callback`;
      const authorizeUrl = `${apiUrl}/auth/mcp-authorize?callback=${encodeURIComponent(callbackUrl)}`;

      console.log(`  Opening browser for authorization...`);
      console.log(`  If the browser doesn't open, visit:`);
      console.log(`  ${authorizeUrl}\n`);

      openBrowser(authorizeUrl);
    });

    // Timeout after 5 minutes
    setTimeout(
      () => {
        server.close();
        reject(new Error("Authorization timed out (5 minutes)"));
      },
      5 * 60 * 1000,
    );
  });
}

function isSSH(): boolean {
  return !!(process.env.SSH_CONNECTION || process.env.SSH_CLIENT || process.env.SSH_TTY);
}

function prompt(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); resolve(answer.trim()); }));
}

async function loginManual(apiUrl: string): Promise<void> {
  const authorizeUrl = `${apiUrl}/auth/mcp-authorize?callback=manual`;

  console.log(`\nAuthenticating with ${apiUrl}...\n`);
  console.log(`  Open this URL in your browser:\n`);
  console.log(`  ${authorizeUrl}\n`);
  console.log(`  After authorizing, copy the token from the page.\n`);

  const token = await prompt("Paste token: ");

  if (!token.startsWith("alb_")) {
    throw new Error("Invalid token — must start with alb_");
  }

  const file = saveCredentials(apiUrl, token, "");
  console.log(`\n  Credentials saved to ${file}\n`);
}

export function runLogin(apiUrlArg?: string, manual?: boolean): void {
  let apiUrl: string;
  try {
    apiUrl = serverOrigin(apiUrlArg || process.env.ALBUMI_API_URL || DEFAULT_API_URL);
  } catch (err) {
    console.error(`\nError: ${(err as Error).message}`);
    process.exit(1);
  }
  const useManual = manual || isSSH();

  const loginFn = useManual ? loginManual(apiUrl) : login(apiUrl);

  loginFn
    .then(() => process.exit(0))
    .catch((err: Error) => {
      console.error(`\nError: ${err.message}`);
      process.exit(1);
    });
}
