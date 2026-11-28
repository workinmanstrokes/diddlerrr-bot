# Diddlerrr Bot

Diddlerrr is a personal AI assistant that runs on your PC and talks to [Ollama](https://ollama.com) on that same machine. The phone is just a window. Chats, memory, routines, and the optional PIN stay in a local SQLite file. There is no account, no telemetry, and no paid API.

![Diddlerrr on a desktop](docs/screenshots/desktop.png)

![Diddlerrr on a phone-width screen](docs/screenshots/phone.png)

## What you need

- Windows 10 or 11
- [Node.js 20+](https://nodejs.org) (the LTS installer is fine)
- [Ollama for Windows](https://ollama.com/download)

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

3. In this folder:

   ```bat
   npm install
   npm start
   ```

   Or double-click `start.bat`. That installs dependencies the first time, builds the app, and starts it.

4. The terminal prints a local URL, the Wi-Fi URL, and a QR code. On this PC open `http://127.0.0.1:8787`. In Settings, confirm the model you pulled.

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

## What it can do

The model calls tools, sees the result, and keeps going until it has an answer or it hits the step limit (default 8, changeable in Settings).

| Tool | Notes |
| --- | --- |
| List / read / write files | Only inside the workspace folder. Writes wait for Approve or Deny. |
| Shell | PowerShell on Windows, bash elsewhere. `pwd`, `ls`, `dir`, `Get-ChildItem`, `Get-Content`, `git status`, `git diff`, `git log`, and version checks run immediately. Anything else, including command chaining, waits for approval. |
| Web search and fetch | DuckDuckGo's HTML results and a plain-text read of a public page. No API key. |
| Remember / recall | Short facts saved in SQLite. Relevant ones are added to the system prompt. |
| Routines | A 5-field cron schedule runs a saved prompt and posts the reply into that routine's chat. Scheduled runs cannot approve shell commands or file writes; do those from the chat. |
| Calculate / time | Arithmetic, and the clock in the PC timezone or an IANA timezone you name. |

Approve and Deny show up as a card in the chat. Closing the page or pressing Stop denies anything still waiting.

## Where things live

| Item | Default |
| --- | --- |
| App | `http://0.0.0.0:8787` |
| Ollama | `http://localhost:11434` |
| Database | `data/diddlerrr.db` in this folder |
| Workspace | `C:\Users\<you>\Diddlerrr` |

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

## Develop

```bat
npm install
npm test
npm run lint
npm run typecheck
npm run dev
```

`npm run dev` restarts the server when server code changes. Rebuild the page with `npm run build:client` (or `npm start`) after UI changes. GitHub Actions runs lint, typecheck, unit tests, and the production build.

Tests cover the agent loop with a fake Ollama: streaming, tool calls, the step limit, unknown tools, cancellation, and a denied approval. They also cover the shell allowlist, the workspace path jail, the calculator, cron checks, search-result parsing, memory ranking, and the PIN lock.
