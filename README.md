# EasyHost

EasyHost is a local server manager for testing websites and development projects on your own device. It provides a dashboard for configuring, running, and monitoring development servers. Its API binds to `127.0.0.1`; server definitions and preferences are saved in `data/settings.json`.

## Requirements

- Node.js 22 or newer (use an active LTS release)
- npm
- The runtime needed by each project you want to run (for example Node.js, PHP, or Python)

## Run locally

```powershell
npm install
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The API runs on `127.0.0.1:3210`. To change its port, set `DASHBOARD_PORT` before starting the API; update the Vite proxy in `vite.config.ts` to match.

To build and run the production app:

```powershell
npm run build
npm start
```

The production dashboard is available at [http://127.0.0.1:3210](http://127.0.0.1:3210).

## Editing the app

This project is maintained in VS Code, but you do not need to be an expert coder to make small text or style changes. Open the project folder, press **Ctrl+Shift+F** to search for the text you want to change, and edit the source file listed below. Most wording shown in the interface is in `src/client/App.tsx`; validation and error messages may instead be in the server file that performs that action.

| What you want to change | File to edit |
| --- | --- |
| Dashboard, Servers, Logs, and Settings text; buttons, forms, and dialogs | [`src/client/App.tsx`](./src/client/App.tsx) |
| Browser tab title and page metadata | [`index.html`](./index.html) |
| Colors, spacing, themes, and phone layouts | [`src/client/styles.css`](./src/client/styles.css) |
| EasyHost logo | [`public/easyhost.svg`](./public/easyhost.svg) |
| Frontend API requests and live connection | [`src/client/api.ts`](./src/client/api.ts) |
| API routes, request handling, and WebSocket updates | [`src/server/index.ts`](./src/server/index.ts) |
| Starting/stopping servers, commands, static files, and logs | [`src/server/manager.ts`](./src/server/manager.ts) |
| Project-folder detection and setup recommendations | [`src/server/project-inspection.ts`](./src/server/project-inspection.ts) |
| CPU, memory, disk, network, and GPU readings | [`src/server/stats.ts`](./src/server/stats.ts) |
| Saved settings, defaults, and validation | [`src/server/state.ts`](./src/server/state.ts) and [`src/server/types.ts`](./src/server/types.ts) |
| Desktop window and installer settings | [`src-tauri/tauri.conf.json`](./src-tauri/tauri.conf.json) |

### A simple editing workflow

1. Start the development app with `npm run dev` and open [http://127.0.0.1:5173](http://127.0.0.1:5173).
2. Search for the existing wording, edit it in the source file, and save. Vite refreshes frontend changes; the API watcher restarts when server code changes.
3. Before keeping a change, run `npm test` and `npm run check`. Run `npm run build` to confirm the production version builds.

Edit files under `src/`, `public/`, and the project configuration. Do not edit `dist/`, `dist-server/`, `src-tauri/runtime/`, or `src-tauri/target/`; those are generated build outputs and will be replaced.

## Configure a server

Choose a name, an existing absolute project-folder path, a server type, an IP address, and a port. Detected IPv4 addresses are offered alongside loopback; a valid IPv4 or IPv6 address can also be entered manually. Use **Suggest** to find an available port. Ports already assigned to another saved server are rejected.

- **Folder selection** use **Browse** to open a native Windows folder picker. A saved folder can also be opened directly in File Explorer by selecting the folder path.
- **Static files** serves `index.html` from the selected folder and counts requests. For static projects, leaving the folder field automatically applies a detected `dist`, `build`, or `out` folder and suggests a project name and free port. Built assets are validated before the server starts. Non-root Vite asset base paths are redirected and mapped for local use.
- **Node.js** starts the script and arguments with the current Node executable.
- **PHP** starts PHP's built-in server. Add an optional router or script as its first argument.
- **Python** starts `python` on Windows or `python3` on macOS and Linux, passing the listed script and arguments.
- **Custom command** runs the selected executable with each argument passed separately. EasyHost never uses a shell to assemble the command.

Enter command arguments one per line. Environment variables use one `KEY=value` pair per line. Auto-start applies to saved non-custom servers configured for loopback; network-bound and custom-command servers are skipped because they require confirmation.

## Safety and privacy

- The dashboard listens only on `127.0.0.1` and checks request `Host` and `Origin` headers, including WebSocket upgrades.
- Static file paths are resolved inside the selected project folder. Requests that resolve through a symlink outside that folder are denied.
- Starting custom commands, binding to a non-loopback address, and deleting a server require confirmation.
- Processes are started with executable and argument arrays, with shell execution disabled.
- API errors include corrective guidance where the issue is actionable. Settings remain on this machine. Logs are held in memory, capped at 2,000 entries total (with up to 1,000 returned per query), and cleared when EasyHost exits.

## Tests and checks

```powershell
npm test
npm run check
npm run build
```

The dashboard reports CPU, memory, disk, network, OS, and uptime metrics. GPU utilization, memory, and temperature are shown when the operating system and graphics driver expose them; unsupported readings are marked unavailable rather than shown as zero. GPU telemetry refreshes at most every 15 seconds. Live dashboard telemetry updates every 5 seconds while a dashboard is connected, and hidden browser tabs disconnect to reduce background work.

The interface supports narrow phone screens and larger touch targets. This release still runs the manager as a desktop Node.js process; a standalone Android package and Android-specific device statistics are not included yet. Per-process CPU and memory are shown for running child-process servers; static servers report request counts instead.

## Windows desktop app

The Tauri wrapper provides a lightweight desktop window and bundles its own Node.js runtime and production dependencies, so users do not need Node.js installed. Release builds run without a command-prompt window, and the NSIS installer and uninstaller use the EasyHost app icon. The installer uses the Windows WebView2 runtime, which is included with current Windows 10 and Windows 11 releases.

To build the Windows setup executable on a Windows machine, install Node.js 22.12 or newer, Rust, and the Visual Studio C++ build tools, then run:

```powershell
npm install
npm run desktop:build
```

The NSIS setup executable is written under `src-tauri/target/release/bundle/nsis/`. The build stages the app's production runtime locally; that generated runtime and the installer are excluded from Git. The packaged app stores its configuration in its per-user EasyHost app-data folder, separately from the development `data/settings.json`. Closing the desktop app stops its managed servers. The installer is unsigned, so Windows SmartScreen may show a warning until the app is code-signed.

Use `npm run desktop:dev` to run the desktop window against the Vite development server; its development command window remains visible for logs. In the desktop app, selecting the address of a running server opens it in your system's default browser.

## What's new in 1.0.3

- Redesigned the interface with a high-contrast monochrome look, restrained teal status accents, and consistent light and dark themes.
- Updated the EasyHost logo, favicon, and desktop app/installer icons, and synchronized browser theme colors with the active theme.
- Simplified the dashboard and sidebar by removing the telemetry update label and the redundant local-status footer.
- Made the top-bar "Local only" dot light up only while at least one server is running.
- Opened running server addresses in the system default browser from the Windows desktop app.
- Removed the release console window and applied the EasyHost icon to the Windows installer and uninstaller.
- Updated version metadata and download links to 1.0.3.

## Download

| Platform | Download | Notes |
| --- | --- | --- |
| Windows 10/11 (x64) | [EasyHost 1.0.3 installer](https://github.com/yenprof/EasyHost/releases/download/v1.0.3/EasyHost_1.0.3_x64-setup.exe) | Includes Node.js. WebView2 may be downloaded by the installer if it is missing. |


