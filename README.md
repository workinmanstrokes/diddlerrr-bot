# Diddlerrr Bot

Diddlerrr is a personal AI assistant that runs on your PC and talks to [Ollama](https://ollama.com) on that same machine. The phone is just a window. Chats, memory, routines, and the optional PIN stay in a local SQLite file. There is no account, no telemetry, and no paid API.

![Diddlerrr on a desktop](docs/screenshots/desktop.png)

![Diddlerrr on a phone-width screen](docs/screenshots/phone.png)

## What you need

- Windows 10 or 11, or Termux on Android
- [Node.js 22.5 or newer](https://nodejs.org) (the current 22 LTS installer is the one to use)
- [Ollama for Windows](https://ollama.com/download)

Node 22.5 is the minimum because the database is Node's built-in SQLite (`node:sqlite`). Nothing in this project is compiled. You do not need Visual Studio, Python, or `node-gyp`.

The assistant binds to every network interface on port **8787**, so a phone on the same Wi-Fi can open it. Ollama itself can stay on `localhost`.

## Windows setup

1. Install Ollama and pull a tool-calling model. These three are the ones to start with:

   ```bat
   ollama pull qwen2.5:14b
   ollama pull llama3.1:8b
   ollama pull qwen2.5-coder:7b
   ```

   `qwen2.5:14b` is the best everyday pick if the PC has the memory for it. `llama3.1:8b` is the lighter fallback. `qwen2.5-coder` is the one to select when you want it to work on code. Any smaller tag such as `qwen2.5-coder:7b` is fine.

2. Leave Ollama on its default address, `http://localhost:11434`. Diddlerrr runs on the same PC and calls that address for you. Set `OLLAMA_HOST=0.0.0.0` only if some *other* program on the network must call Ollama directly. The phone does not need that. It only needs port 8787.

3. Install Node.js 22.5 or newer from https://nodejs.org if `node -v` is older than that. Node 22.23 and Node 26 both work. Close and reopen the terminal after installing so `node` is on the PATH.

4. In this folder:

   ```bat
   npm install
   npm start
   ```

   Or double-click `start.bat`. That checks the Node version, installs dependencies when `node_modules\vite` is missing, builds the app, and starts it. The window stays open if install or startup fails, so you can read the message.

   If an older attempt died while compiling `better-sqlite3`, delete the `node_modules` folder and run `npm install` again. That package is gone. The new install does not compile anything.

5. The terminal prints a local URL, the Wi-Fi URL, and a QR code. On this PC open `http://127.0.0.1:8787`. In Settings, confirm the model you pulled.

Node prints an experimental warning for its built-in SQLite. Diddlerrr hides that warning. The calls it uses (`DatabaseSync`) have been in Node since 22.5.

The first `npm start` compiles the interface, so give it a minute. Later starts compile it again so the page matches the code.

### Windows firewall

The first time it starts, Windows Defender Firewall may ask whether Node.js can accept connections. Allow it on **private** networks.

If the phone cannot connect, add an inbound rule for TCP **8787** on the private profile, or allow `node.exe`. The PC and the phone have to be on the same Wi-Fi. Guest networks that isolate clients will not work.

## Phone (Samsung S25 Ultra and other Android phones)

1. Start Diddlerrr on the PC and leave that terminal open.
2. Join the phone to the same Wi-Fi.
3. Open the camera and scan the QR code in the terminal, or type the `On Wi-Fi` URL into Chrome.
4. To install it: Chrome menu → **Install app** or **Add to Home screen**. It is a PWA, so it opens full screen and works like a home-screen app. It still needs the PC to be awake and the bot to be running.

A PIN is optional. Turn it on in Settings if other people share the Wi-Fi. The hash is stored only in the local database.

## Termux

The same install works in Termux on Android, because there is no native addon to compile.

1. `pkg update && pkg install nodejs`
2. `node -v` must print 22.5 or newer. If Termux's Node is older, install a current build from https://nodejs.org (the ARM64 Linux tarball works in Termux) and put it on your PATH.
3. `cd` into this project, then `npm install` and `npm start`.
4. Open `http://127.0.0.1:8787` in the phone browser.

Ollama still has to be running somewhere the phone can reach. On the PC that is `http://localhost:11434`. From Termux, set `OLLAMA_URL` to the PC's Wi-Fi address, and on the PC set `OLLAMA_HOST=0.0.0.0` so Ollama accepts that connection. The usual setup is still the PC running both Ollama and Diddlerrr, with the phone only opening the page.

## What it can do

The model calls tools, sees the result, and keeps going until it has an answer or it hits the step limit (default 8, changeable in Settings).

| Tool | Notes |
| --- | --- |
| List / read / search files | Any folder you allow in Settings. Reads do not ask. PDFs return extracted text. Images return type and dimensions. |
| Write / move / delete | Same folders. Each one shows one approval card: a short summary, the diff or preview, and Deny / Approve. Raw arguments stay under Details. The allowed folder itself cannot be deleted. |
| Shell | PowerShell on Windows, bash elsewhere. `pwd`, `ls`, `dir`, `Get-ChildItem`, `Get-Content`, `git status`, `git diff`, `git log`, and version checks run immediately. Anything else waits for approval. Force-push and a push to `main` or `master` are refused. |
| GitHub | Fine-grained personal access token saved in Settings. List repos, read files and trees, search code, read issues and pull requests, create a branch, commit, open a pull request, and comment. Commits never land on the default branch. Merging asks in the chat. Clone and pull land in an allowed folder and ask first. |
| Web search and fetch | DuckDuckGo's HTML results and a plain-text read of a public page. No API key. |
| Remember / recall | Short facts saved in SQLite. Relevant ones are added to the system prompt. |
| Routines | A 5-field cron schedule runs a saved prompt and posts the reply into that routine's chat. Scheduled runs cannot approve shell commands or file writes; do those from the chat. |
| Calculate / time | Arithmetic, and the clock in the PC timezone or an IANA timezone you name. |

A write or a shell command shows one card while it waits: a readable summary, the diff or the command, and Deny / Approve. The raw tool arguments are not in that card's main view. They sit under Details, collapsed. Closing the page or pressing Stop denies anything still waiting.

## Where things live

| Item | Default |
| --- | --- |
| App | `http://0.0.0.0:8787` |
| Ollama | `http://localhost:11434` |
| Database | `data/diddlerrr.db` in this folder |
| Folders | The list in Settings. Starts as `C:\Users\<you>\Diddlerrr` until you add Documents, Desktop, Downloads, or a custom path. |

Environment variables, all optional:

| Variable | Effect |
| --- | --- |
| `PORT` | Port to bind. Default `8787`. |
| `HOST` | Interface. Default `0.0.0.0`. |
| `OLLAMA_URL` | Ollama base URL used until you save a different one in Settings. |
| `DIDDLERRR_MODEL` | Model name used until you pick one in Settings. |
| `DIDDLERRR_WORKSPACE` | Workspace folder used until you change it in Settings. |
| `DIDDLERRR_DATA` | Folder for the SQLite file. |

Saved settings win over the environment the next time that value is read.

## Files and GitHub

In Settings, **Files** is the list of folders Diddlerrr may touch. Presets are Documents, Desktop, and Downloads. On Termux, after `termux-setup-storage`, those presets point at `~/storage/documents`, `~/storage/shared` (`/storage/emulated/0`), and `~/storage/downloads`. A custom path works too. System folders such as `C:\Windows` or `/etc` are rejected. Reads are immediate. A write shows a diff, and a move or delete shows a preview, before anything changes.

**GitHub** takes a fine-grained personal access token from GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens. Give it access to the repositories you want, with:

- Contents: Read and write
- Issues: Read and write
- Pull requests: Read and write
- Administration: Read and write (required to create a new repository)
- Metadata: Read (GitHub adds this automatically)

Creating a repository under an organization also needs that organization selected as the token's resource owner. Creating one on your user account needs the resource owner set to your user. The default organization is `workinmanstrokes`. Say "user" when the new repo should belong to the signed-in account. Creation always asks in the chat first, and the card does not show the token.

The token is stored in Windows Credential Manager when that is available. Otherwise it is encrypted in `data/github.token`, with the key in `data/secret.key`. It is not written into the chat database, logs, or the prompt sent to the model. Use **Test connection** to confirm the account. Clone and pull still ask for approval, and the card does not show the token. Diddlerrr will not commit to the default branch, force-push, or merge a pull request unless you approve that merge in the chat.

## Develop

```bat
npm install
npm test
npm run lint
npm run typecheck
npm run dev
```

`npm run dev` restarts the server when server code changes. Rebuild the page with `npm run build:client` (or `npm start`) after UI changes. GitHub Actions runs lint, typecheck, unit tests, and the production build.

Tests cover the agent loop with a fake Ollama: streaming, tool calls, the step limit, unknown tools, cancellation, and a denied approval. They also cover the shell allowlist, the workspace path jail, the calculator, cron checks, search-result parsing, memory ranking, the PIN lock, and the approval card. A scripted session is covered against a mocked Ollama. That does not replace the run on your PC, below.

## Real session on this PC

This runs four steps through the bot that is already open: ask the time, read a file, write a file, and create a routine. The write waits for Approve in the browser. `--auto-approve` sends that approval from the script instead. Each step is appended to `logs/` as JSON lines, plus a short markdown summary (time, latency, tokens when Ollama reports them, the answer, tool calls, and errors). `logs/` is not committed.

The defaults are model `qwen2.5:14b` and Ollama at `http://localhost:11434`. Flags and the environment override them. The script puts those values in Settings for the run, then restores what you had.

Use Node 22 from fnm. Start the bot in one PowerShell window and leave it open:

```powershell
fnm use 22
node -v
npm start
```

If `node` is not 22 yet, load fnm and switch:

```powershell
fnm env --use-on-cd | Out-String | Invoke-Expression
fnm use 22
node -v
```

Open `http://127.0.0.1:8787`. In a second window, from this folder:

```powershell
fnm use 22
npm run session
```

That is the command to run. To name the model and Ollama URL yourself:

```powershell
npm run session -- --model qwen2.5:14b --ollama http://localhost:11434
```

To approve the write without clicking:

```powershell
npm run session -- --auto-approve
```

The card expires after 3 minutes. A yearly routine named `session-check-…` (cron `0 0 1 1 *`) is left in Routines; delete it there if you do not want it. The read and write files are `diddlerrr-session-read.txt` and `diddlerrr-session-write.txt` in the workspace folder.

If a PIN is on:

```powershell
$env:DIDDLERRR_PIN = "1234"
npm run session
Remove-Item Env:DIDDLERRR_PIN
```

`npm run session -- --help` prints the same flags.
