import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Activity, AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Box, Check, ChevronDown,
  CircleHelp, Clock3, Copy, Cpu, Database, ExternalLink, FileCode2, FolderOpen,
  HardDrive, LayoutDashboard, ListFilter, LoaderCircle, Menu, Moon, MoreHorizontal,
  Network, Pause, Pencil, Play, Plus, Radio, RefreshCw, Search, Server, Settings2,
  Sun, Terminal, Trash2, X
} from "lucide-react";
import { api, connectLive } from "./api";
import type { AppSettings, DeviceStats, LogEntry, ManagedServer, Page, ProjectFolderInspection, ServerInput, ServerKind } from "./types";
import packageInfo from "../../package.json";

const EMPTY_SETTINGS: AppSettings = {
  maxSavedServers: 50,
  maxRunningServers: 10,
  alerts: { cpuPercent: 85, memoryPercent: 85, diskPercent: 90 },
  theme: "system"
};
const pageTitles: Record<Page, string> = {
  dashboard: "Dashboard", servers: "Servers", logs: "Logs", settings: "Settings"
};

export default function App() {
  const [page, setPage] = useState<Page>("dashboard");
  const [servers, setServers] = useState<ManagedServer[]>([]);
  const [settings, setSettings] = useState<AppSettings>(EMPTY_SETTINGS);
  const [stats, setStats] = useState<DeviceStats | null>(null);
  const [history, setHistory] = useState<DeviceStats[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [addresses, setAddresses] = useState<string[]>(["127.0.0.1"]);
  const [loading, setLoading] = useState(true);
  const [liveConnected, setLiveConnected] = useState(false);
  const [livePaused, setLivePaused] = useState(document.visibilityState === "hidden");
  const [dialog, setDialog] = useState<ManagedServer | "new" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const [filter, setFilter] = useState("");
  const [logServer, setLogServer] = useState("all");
  const [logStream, setLogStream] = useState("all");
  const [logSearch, setLogSearch] = useState("");
  const [mobileNav, setMobileNav] = useState(false);

  const notify = useCallback((text: string, error = false) => {
    setToast({ text, error });
  }, []);
  const openServerInBrowser = useCallback((url: string) => {
    void openUrl(url).catch((error: unknown) => {
      notify(error instanceof Error ? `Could not open server in your browser: ${error.message}` : "Could not open server in your browser.", true);
    });
  }, [notify]);

  const refresh = useCallback(async () => {
    try {
      const [nextServers, nextSettings, nextStats, nextLogs, nextAddresses] = await Promise.all([
        api.servers(), api.settings(), api.stats(), api.logs(), api.network()
      ]);
      setServers(nextServers);
      setSettings(nextSettings);
      setStats(nextStats);
      setHistory((previous) => [...previous, nextStats].slice(-36));
      setLogs(nextLogs);
      setAddresses(nextAddresses);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not load dashboard. Check that the local API is running.", true);
    } finally { setLoading(false); }
  }, [notify]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    let socket: WebSocket | undefined;
    let retryTimer = 0;
    let retryDelay = 500;
    let stopped = false;
    function connect() {
      if (stopped || document.visibilityState !== "visible") return;
      if (socket && socket.readyState !== WebSocket.CLOSED) return;
      const currentSocket = connectLive((message) => {
        if (message.type === "servers") setServers(message.data as ManagedServer[]);
        if (message.type === "stats") {
          const nextStats = message.data as DeviceStats;
          setStats(nextStats);
          setHistory((previous) => [...previous, nextStats].slice(-36));
        }
        if (message.type === "log") {
          const entry = message.data as LogEntry;
          setLogs((previous) => [...previous, entry].slice(-2000));
        }
      });
      socket = currentSocket;
      currentSocket.addEventListener("open", () => { retryDelay = 500; setLiveConnected(true); });
      currentSocket.addEventListener("close", () => {
        const wasCurrentSocket = socket === currentSocket;
        if (wasCurrentSocket) socket = undefined;
        setLiveConnected(false);
        if (wasCurrentSocket && !stopped && document.visibilityState === "visible") {
          retryTimer = window.setTimeout(connect, retryDelay);
          retryDelay = Math.min(retryDelay * 2, 30000);
        }
      });
      currentSocket.addEventListener("error", () => currentSocket.close());
    }
    function onVisibilityChange() {
      if (document.visibilityState === "hidden") {
        window.clearTimeout(retryTimer);
        const activeSocket = socket;
        socket = undefined;
        setLiveConnected(false);
        setLivePaused(true);
        activeSocket?.close();
        return;
      }
      setLivePaused(false);
      connect();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    connect();
    return () => {
      stopped = true;
      window.clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      socket?.close();
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timeout);
  }, [toast]);
  useEffect(() => {
    const theme = settings.theme === "system"
      ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
      : settings.theme;
    document.documentElement.dataset.theme = theme;
    if (settings.theme !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      document.documentElement.dataset.theme = media.matches ? "dark" : "light";
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [settings.theme]);

  const runningCount = servers.filter((server) => server.status === "running").length;
  const resolvedTheme = settings.theme === "system"
    ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : settings.theme;
  const filteredServers = useMemo(() => servers.filter((server) =>
    `${server.name} ${server.folder} ${server.tags.join(" ")}`.toLowerCase().includes(filter.toLowerCase())
  ), [filter, servers]);
  const visibleLogs = useMemo(() => logs.filter((log) =>
    (logServer === "all" || log.serverId === logServer) &&
    (logStream === "all" || log.stream === logStream) &&
    log.message.toLowerCase().includes(logSearch.toLowerCase())
  ), [logSearch, logServer, logStream, logs]);

  async function performAction(server: ManagedServer, action: "start" | "stop" | "restart") {
    const custom = server.type === "custom" && action !== "stop";
    const exposure = action !== "stop" && !isLoopback(server.ip);
    if (custom && !window.confirm(`Run the custom command configured for "${server.name}"?\n\nOnly run commands you trust.`)) return;
    if (exposure && !window.confirm(`"${server.name}" will listen on ${server.ip}:${server.port}.\n\nOther devices that can reach this address may connect. Continue?`)) return;
    const key = `${server.id}:${action}`;
    setBusy(key);
    try {
      const next = await api.serverAction(server.id, action, {
        ...(custom ? { confirmedCustom: true } : {}),
        ...(exposure ? { confirmedExposure: true } : {})
      });
      setServers((current) => current.map((item) => item.id === next.id ? next : item));
      notify(`${server.name} ${action === "start" ? "started" : action === "stop" ? "stopped" : "restarted"}.`);
    } catch (error) { notify(error instanceof Error ? error.message : "Server action failed.", true); }
    finally { setBusy(null); }
  }
  async function runAll(action: "start" | "stop" | "restart") {
    setBusy(`all:${action}`);
    try {
      if (action === "start") {
        const results = await api.startAll();
        const errors = results.filter((result): result is { id: string; error: string } => "error" in result);
        await refresh();
        if (errors.length) notify(`${results.length - errors.length} server(s) started; ${errors.length} need attention: ${errors.map((item) => item.error).join(" ")}`, true);
        else notify(`${results.length} server(s) started.`);
      } else if (action === "restart") {
        const results = await api.restartAll();
        const errors = results.filter((result): result is { id: string; error: string } => "error" in result);
        await refresh();
        if (errors.length) notify(`${results.length - errors.length} server(s) restarted; ${errors.length} need attention: ${errors.map((item) => item.error).join(" ")}`, true);
        else notify(`${results.length} server(s) restarted.`);
      } else {
        await api.stopAll();
        await refresh();
        notify("All servers stopped.");
      }
    } catch (error) { notify(error instanceof Error ? error.message : "Could not complete the action.", true); }
    finally { setBusy(null); }
  }
  async function deleteServer(server: ManagedServer) {
    if (!window.confirm(`Delete "${server.name}"? This removes its saved configuration.`)) return;
    setBusy(server.id);
    try {
      await api.deleteServer(server.id);
      setServers((current) => current.filter((item) => item.id !== server.id));
      notify(`${server.name} deleted.`);
    } catch (error) { notify(error instanceof Error ? error.message : "Could not delete server.", true); }
    finally { setBusy(null); }
  }
  async function duplicateServer(server: ManagedServer) {
    setBusy(server.id);
    try {
      const duplicate = await api.duplicateServer(server.id);
      await refresh();
      notify(`Created ${duplicate.name} on port ${duplicate.port}.`);
    } catch (error) { notify(error instanceof Error ? error.message : "Could not duplicate server.", true); }
    finally { setBusy(null); }
  }
  async function saveServer(input: ServerInput, id?: string) {
    setBusy("save");
    try {
      const saved = await api.saveServer(input, id);
      await refresh();
      setDialog(null);
      notify(`${saved.name} ${id ? "updated" : "added"}.`);
    } catch (error) { notify(error instanceof Error ? error.message : "Could not save server.", true); }
    finally { setBusy(null); }
  }
  async function savePreferences(next: AppSettings) {
    setBusy("settings");
    try {
      const saved = await api.saveSettings(next);
      setSettings(saved);
      notify("Settings saved.");
    } catch (error) { notify(error instanceof Error ? error.message : "Could not save settings.", true); }
    finally { setBusy(null); }
  }
  function exportLogs() {
    const rows = [["timestamp", "server", "stream", "message"], ...visibleLogs.map((entry) => [
      new Date(entry.timestamp).toISOString(), entry.serverName, entry.stream, entry.message
    ])];
    const csv = rows.map((row) => row.map((field) => `"${field.replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    link.download = `easyhost-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const nav = (
    <>
      <div className="brand">
        <img className="brand-mark" src="/easyhost.svg" alt="" width="34" height="34" />
        <div className="brand-name">EasyHost<span>Local server manager</span></div>
      </div>
      <div className="nav-section">Workspace</div>
      <nav className="side-nav" aria-label="Main navigation">
        {([
          ["dashboard", LayoutDashboard], ["servers", Server], ["logs", Terminal], ["settings", Settings2]
        ] as const).map(([name, Icon]) => (
          <button className={`nav-item ${page === name ? "selected" : ""}`} key={name}
            aria-current={page === name ? "page" : undefined}
            onClick={() => { setPage(name); setMobileNav(false); }}>
            <Icon size={17} strokeWidth={1.8} /><span>{pageTitles[name]}</span>
            {name === "servers" && servers.length > 0 && <span className="nav-count">{servers.length}</span>}
          </button>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <div className="connection-state"><span className="live-dot" />Dashboard is local</div>
        <div className="sidebar-version">EasyHost <span>v{packageInfo.version}</span></div>
      </div>
    </>
  );

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">Skip to content</a>
      <aside className={`sidebar ${mobileNav ? "mobile-open" : ""}`}>{nav}</aside>
      {mobileNav && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
      <main id="main-content" className="main-area">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Menu size={19} /></button>
          <div className="breadcrumb"><span>EasyHost</span><span className="crumb-slash">/</span><strong>{pageTitles[page]}</strong></div>
          <div className="topbar-right">
            <span className="local-indicator"><span className="live-dot" />Local only</span>
            <button className="icon-button theme-toggle" aria-label={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} theme`}
              onClick={() => { const theme = resolvedTheme === "dark" ? "light" : "dark"; void savePreferences({ ...settings, theme }); }}>
              {resolvedTheme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>
        </header>

        <div className="content">
          {page === "dashboard" && <Dashboard
            servers={servers} stats={stats} history={history} settings={settings} loading={loading}
            liveConnected={liveConnected} livePaused={livePaused}
            onNavigate={setPage} onAdd={() => setDialog("new")} onAction={performAction}
            onOpenServer={openServerInBrowser} busy={busy}
          />}
          {page === "servers" && <ServersPage
            servers={filteredServers} allCount={servers.length} runningCount={runningCount}
            filter={filter} setFilter={setFilter} busy={busy} onAdd={() => setDialog("new")}
            onEdit={(server) => setDialog(server)} onAction={performAction} onDuplicate={duplicateServer}
            onDelete={deleteServer} onRunAll={runAll} onOpenServer={openServerInBrowser}
          />}
          {page === "logs" && <LogsPage
            logs={visibleLogs} servers={servers} logServer={logServer} setLogServer={setLogServer}
            stream={logStream} setStream={setLogStream} search={logSearch} setSearch={setLogSearch} onExport={exportLogs}
          />}
          {page === "settings" && <SettingsPage settings={settings} addresses={addresses}
            serverCount={servers.length} onSave={savePreferences} busy={busy} />}
        </div>
      </main>
      {dialog && <ServerDialog
        server={dialog === "new" ? undefined : dialog}
        addresses={addresses}
        onClose={() => setDialog(null)}
        onSave={(input) => saveServer(input, dialog === "new" ? undefined : dialog.id)}
        onSuggestPort={(port, ip) => api.suggestPort(port, ip)}
        busy={busy === "save"}
      />}
      {toast && <div className={`toast ${toast.error ? "toast-error" : ""}`} role={toast.error ? "alert" : "status"}>
        {toast.error ? <AlertTriangle size={17} /> : <Check size={17} />}<span>{toast.text}</span>
        <button aria-label="Dismiss message" onClick={() => setToast(null)}><X size={15} /></button>
      </div>}
    </div>
  );
}

function Dashboard({ servers, stats, history, settings, loading, liveConnected, livePaused, onNavigate, onAdd, onAction, onOpenServer, busy }:
  { servers: ManagedServer[]; stats: DeviceStats | null; history: DeviceStats[]; settings: AppSettings; loading: boolean; liveConnected: boolean; livePaused: boolean; onNavigate: (page: Page) => void; onAdd: () => void; onAction: (server: ManagedServer, action: "start" | "stop" | "restart") => void; onOpenServer: (url: string) => void; busy: string | null }) {
  const running = servers.filter((server) => server.status === "running");
  const recent = [...servers].filter((server) => server.status === "error").slice(0, 3);
  const hasAlert = !!stats && (stats.cpu.overall >= settings.alerts.cpuPercent ||
    stats.memory.percent >= settings.alerts.memoryPercent ||
    stats.disks.some((disk) => disk.percent >= settings.alerts.diskPercent));
  return <>
    <div className="page-heading">
      <div><h1>Dashboard</h1><p>Your local services and machine health, in one place.</p></div>
      <div className="heading-actions"><span className="updated-note">{stats ? `Updated ${relativeTime(stats.timestamp)}` : "Waiting for telemetry"}</span>
        <button className="button button-primary" onClick={onAdd}><Plus size={16} />Add server</button></div>
    </div>
    {hasAlert && <div className="alert-banner"><AlertTriangle size={18} /><div><strong>Resource threshold reached</strong><span>Review current device usage and your alert limits in Settings.</span></div>
      <button onClick={() => onNavigate("settings")}>Review settings</button></div>}
    <section className="summary-grid" aria-label="Server summary">
      <SummaryCard label="Running" value={String(running.length).padStart(2, "0")} caption={`of ${servers.length} configured`} accent="teal" icon={<Radio size={17} />} />
      <SummaryCard label="Stopped" value={String(servers.filter((server) => server.status === "stopped").length).padStart(2, "0")} caption="ready when you are" icon={<Pause size={17} />} />
      <SummaryCard label="Needs attention" value={String(servers.filter((server) => server.status === "error").length).padStart(2, "0")} caption="server errors" accent="amber" icon={<AlertTriangle size={17} />} />
      <SummaryCard label="Saved servers" value={String(servers.length).padStart(2, "0")} caption={`${settings.maxSavedServers - servers.length} slots available`} icon={<Database size={17} />} />
    </section>
    <section className="dashboard-main-grid">
      <div className="panel server-overview">
        <div className="panel-heading"><div><h2>Server activity</h2><p>Services currently on this machine</p></div>
          <button className="text-button" onClick={() => onNavigate("servers")}>All servers <ExternalLink size={14} /></button></div>
        {servers.length === 0 ? <EmptyState
          icon={<Server size={21} />} title="No servers configured yet"
          description="Add a folder and server type to start running your local projects."
          action={<button className="button button-primary" onClick={onAdd}><Plus size={16} />Add your first server</button>}
        /> : <div className="server-list">
          {servers.slice(0, 6).map((server) => <ServerRow key={server.id} server={server}
            busy={busy === `${server.id}:start` || busy === `${server.id}:stop` || busy === `${server.id}:restart`}
            onAction={onAction} onOpenServer={onOpenServer} />)}
        </div>}
      </div>
      <div className="panel machine-panel">
        <div className="panel-heading"><div><h2>Machine health</h2><p>Live device telemetry</p></div><span className={`live-chip ${liveConnected ? "" : livePaused ? "paused" : "offline"}`}><span className="live-dot" />{liveConnected ? "Live" : livePaused ? "Paused" : "Reconnecting"}</span></div>
        {stats ? <div className="resource-list">
          <ResourceMeter title="Processor" value={stats.cpu.overall} suffix="%" data={history.map((item) => item.cpu.overall)} icon={<Cpu size={15} />} />
          <ResourceMeter title="Memory" value={stats.memory.percent} suffix="%" data={history.map((item) => item.memory.percent)} detail={`${formatBytes(stats.memory.usedBytes)} of ${formatBytes(stats.memory.totalBytes)}`} icon={<Database size={15} />} />
          {stats.disks.slice(0, 1).map((disk) => <ResourceMeter key={disk.mount} title={`Storage · ${disk.mount}`} value={disk.percent} suffix="%" data={[]} detail={`${formatBytes(disk.usedBytes)} of ${formatBytes(disk.totalBytes)}`} icon={<HardDrive size={15} />} />)}
          {stats.gpu.length ? stats.gpu.map((gpu, index) => {
            const details = [
              gpu.vendor,
              gpu.memoryTotalBytes === null ? null : gpu.memoryUsedBytes === null
                ? `${formatBytes(gpu.memoryTotalBytes)} VRAM`
                : `${formatBytes(gpu.memoryUsedBytes)} of ${formatBytes(gpu.memoryTotalBytes)} VRAM`,
              gpu.temperatureCelsius === null ? null : `${gpu.temperatureCelsius} °C`
            ].filter((detail): detail is string => detail !== null).join(" · ");
            const gpuHistory = history.flatMap((item) => {
              const utilization = item.gpu[index]?.utilizationPercent;
              return utilization === null || utilization === undefined ? [] : [utilization];
            });
            return <ResourceMeter key={`${gpu.vendor}:${gpu.name}:${index}`} title={`GPU · ${gpu.name}`}
              value={gpu.utilizationPercent} suffix="%" data={gpuHistory}
              detail={details || undefined} unavailableText="GPU utilization isn’t reported by this driver"
              icon={<Cpu size={15} />} />;
          }) : <div className="gpu-unavailable"><Cpu size={15} /><span>GPU telemetry isn’t exposed by this device or driver.</span></div>}
          <div className="core-section"><div className="core-label"><span>CPU cores</span><span>{stats.cpu.cores.length} threads</span></div>
            <div className="core-bars">{stats.cpu.cores.slice(0, 32).map((value, index) => <div key={index} className="core-bar-wrap" title={`Core ${index + 1}: ${value}%`}>
              <span className="core-value" style={{ height: `${Math.max(3, value)}%` }} /></div>)}</div></div>
        </div> : <div className="loading-state"><LoaderCircle size={19} className="spin" />{loading ? "Reading device stats…" : "Device stats are unavailable."}</div>}
        {stats && <div className="device-footer"><span><Activity size={14} />{stats.os.distro}</span><span><Clock3 size={14} />Up {formatDuration(stats.os.uptimeSeconds)}</span></div>}
      </div>
    </section>
    <section className="lower-grid">
      <div className="panel activity-panel">
        <div className="panel-heading"><div><h2>Recent activity</h2><p>Server process status</p></div><button className="text-button" onClick={() => onNavigate("logs")}>Open logs <ExternalLink size={14} /></button></div>
        {recent.length > 0 ? recent.map((server) => <div className="activity-row" key={server.id}><span className="status-indicator status-error"><AlertTriangle size={13} /></span><span className="activity-content"><strong>{server.name}</strong><span>{server.error ?? "Process needs attention."}</span></span><span className="activity-time">{server.port}</span></div>) :
          <div className="quiet-state"><Check size={16} /><span>{servers.length ? "No server errors to review." : "Activity will appear when you add a server."}</span></div>}
      </div>
      <div className="panel network-panel">
        <div className="panel-heading"><div><h2>Network</h2><p>Interface throughput</p></div><Network size={16} className="subtle-icon" /></div>
        {stats?.network.length ? stats.network.filter((item) => item.name).slice(0, 3).map((item) =>
          <div className="network-row" key={item.name}><span className="network-name">{item.name}</span><span><ArrowDownToLine size={13} />{formatRate(item.rxBytesPerSecond)}</span><span><ArrowUpFromLine size={13} />{formatRate(item.txBytesPerSecond)}</span></div>
        ) : <div className="quiet-state"><Network size={15} /><span>Network interface data is not available yet.</span></div>}
      </div>
    </section>
  </>;
}

function SummaryCard({ label, value, caption, icon, accent = "" }:
  { label: string; value: string; caption: string; icon: ReactNode; accent?: string }) {
  return <article className={`summary-card ${accent ? `summary-${accent}` : ""}`}>
    <div className="summary-card-top"><span>{label}</span><span className="summary-icon">{icon}</span></div>
    <div className="summary-value">{value}</div><div className="summary-caption">{caption}</div>
  </article>;
}

function ResourceMeter({ title, value, suffix, data, detail, icon, unavailableText }:
  { title: string; value: number | null; suffix: string; data: number[]; detail?: string; icon: React.ReactNode; unavailableText?: string }) {
  const points = data.length > 1 ? data : value === null ? [] : [value, value];
  const path = points.length ? sparkline(points) : "";
  return <div className="resource-item"><div className="resource-heading"><span className="resource-icon">{icon}</span><span className="resource-title">{title}</span>
    <span className={`resource-value ${value === null ? "resource-value-unavailable" : ""}`}>{value === null ? "Unavailable" : `${Math.round(value)}${suffix}`}</span></div>
    {value === null ? <div className="resource-unavailable">{unavailableText ?? "This reading isn’t available."}</div> :
      <div className="resource-visual"><div className="meter-track"><span className={`meter-fill ${value >= 85 ? "meter-warning" : ""}`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></div>
        <svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-label={`${title} history chart`} role="img"><path d={path} /></svg>
      </div>}
    {detail && <div className="resource-detail">{detail}</div>}</div>;
}

function ServerRow({ server, busy, onAction, onOpenServer }: { server: ManagedServer; busy: boolean; onAction: (server: ManagedServer, action: "start" | "stop" | "restart") => void; onOpenServer: (url: string) => void }) {
  const running = server.status === "running";
  return <div className="server-row">
    <div className="server-row-main"><div className="server-name-line"><strong>{server.name}</strong><StatusBadge status={server.status} />
      {server.tags.slice(0, 2).map((tag) => <span className="tag" key={tag}>{tag}</span>)}</div>
      <div className="server-meta"><span><FolderOpen size={13} />{server.folder}</span><span><Network size={13} />{formatAddress(server.ip, server.port)}</span>
        {running && <span><Clock3 size={13} />{formatDuration(server.uptimeSeconds)}</span>}
        {running && server.pid !== null && <span>PID {server.pid}</span>}
        {running && server.cpuPercent !== null && <span><Cpu size={13} />{server.cpuPercent}% CPU</span>}
        {running && server.memoryBytes !== null && <span><Database size={13} />{formatBytes(server.memoryBytes)}</span>}
        {server.type === "static" && <span><Activity size={13} />{server.requestCount} requests</span>}</div>
      {server.error && <div className="server-error-text">{server.error}</div>}
    </div>
    <div className="server-row-actions">
      {running && <a className="icon-button link-icon" href={serverUrl(server.ip, server.port)} target="_blank" rel="noreferrer" aria-label={`Open ${server.name}`}
        onClick={(event) => {
          if (isTauri()) {
            event.preventDefault();
            onOpenServer(serverUrl(server.ip, server.port));
          }
        }}><ExternalLink size={15} /></a>}
      <button className={`icon-button run-button ${running ? "running" : ""}`} disabled={busy}
        aria-label={running ? `Stop ${server.name}` : `Start ${server.name}`}
        onClick={() => onAction(server, running ? "stop" : "start")}>
        {busy ? <LoaderCircle size={16} className="spin" /> : running ? <Pause size={16} /> : <Play size={16} />}
      </button>
    </div>
  </div>;
}

function StatusBadge({ status }: { status: ManagedServer["status"] }) {
  const label = status === "running" ? "Running" : status === "error" ? "Error" : "Stopped";
  return <span className={`status-badge ${status}`}><span />{label}</span>;
}

function ServersPage({ servers, allCount, runningCount, filter, setFilter, busy, onAdd, onEdit, onAction, onDuplicate, onDelete, onRunAll, onOpenServer }:
  { servers: ManagedServer[]; allCount: number; runningCount: number; filter: string; setFilter: (value: string) => void; busy: string | null; onAdd: () => void; onEdit: (server: ManagedServer) => void; onAction: (server: ManagedServer, action: "start" | "stop" | "restart") => void; onDuplicate: (server: ManagedServer) => void; onDelete: (server: ManagedServer) => void; onRunAll: (action: "start" | "stop" | "restart") => void; onOpenServer: (url: string) => void }) {
  const [menuFor, setMenuFor] = useState<string | null>(null);
  return <>
    <div className="page-heading"><div><h1>Servers</h1><p>Configure and run local development environments.</p></div>
      <button className="button button-primary" onClick={onAdd}><Plus size={16} />Add server</button></div>
    <div className="server-toolbar"><label className="search-field"><Search size={16} /><input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Search name, folder, or tag" /></label>
      <div className="toolbar-right"><span className="toolbar-count">{runningCount} running <span>/</span> {allCount}</span>
        <div className="bulk-actions">
          <button className="button button-secondary" disabled={!allCount || runningCount === allCount || !!busy} onClick={() => onRunAll("start")}>
            {busy === "all:start" ? <LoaderCircle size={15} className="spin" /> : <Play size={15} />}Start all
          </button>
          <button className="button button-secondary" disabled={!runningCount || !!busy} onClick={() => onRunAll("restart")}>
            {busy === "all:restart" ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}Restart all
          </button>
          <button className="button button-secondary" disabled={!runningCount || !!busy} onClick={() => onRunAll("stop")}>
            {busy === "all:stop" ? <LoaderCircle size={15} className="spin" /> : <Pause size={15} />}Stop all
          </button>
        </div>
      </div>
    </div>
    {servers.length ? <div className="servers-table">
      <div className="table-header"><span>Server</span><span>Address</span><span>Type</span><span>Runtime</span><span className="table-actions-label">Actions</span></div>
      {servers.map((server) => <div className="table-row" key={server.id}>
        <div className="table-server"><div><strong>{server.name}</strong><button className="table-folder" type="button" onClick={() => void api.openProjectFolder(server.folder)} title="Open folder in File Explorer">{server.folder}</button>
          <div className="tag-list">{server.tags.map((tag) => <span className="tag" key={tag}>{tag}</span>)}</div></div></div>
        <div className="table-address">{server.status === "running"
          ? <a href={serverUrl(server.ip, server.port)} target="_blank" rel="noreferrer" aria-label={`Open ${server.name}`}
            onClick={(event) => {
              if (isTauri()) {
                event.preventDefault();
                onOpenServer(serverUrl(server.ip, server.port));
              }
            }}>{formatAddress(server.ip, server.port)}<ExternalLink size={13} /></a>
          : <span>{formatAddress(server.ip, server.port)}</span>}</div>
        <div className="table-type"><ServerTypeIcon type={server.type} /><span>{server.type}</span></div>
        <div className="table-runtime">{server.status === "running" ? <><StatusBadge status={server.status} /><span>{formatDuration(server.uptimeSeconds)}{server.pid !== null ? ` · PID ${server.pid}` : ""}</span>
          {server.cpuPercent !== null && <span>{server.cpuPercent}% CPU · {server.memoryBytes !== null ? formatBytes(server.memoryBytes) : "—"} RAM</span>}</> : <StatusBadge status={server.status} />}{server.error && <small className="server-error-text">{server.error}</small>}</div>
        <div className="table-actions">
          <button className={`icon-button table-run ${server.status === "running" ? "running" : ""}`} disabled={!!busy}
            aria-label={server.status === "running" ? `Stop ${server.name}` : `Start ${server.name}`}
            onClick={() => onAction(server, server.status === "running" ? "stop" : "start")}>
            {busy === `${server.id}:start` || busy === `${server.id}:stop` ? <LoaderCircle size={15} className="spin" /> : server.status === "running" ? <Pause size={15} /> : <Play size={15} />}
          </button>
          {server.status === "running" && <button className="icon-button" disabled={!!busy} aria-label={`Restart ${server.name}`} onClick={() => onAction(server, "restart")}><RefreshCw size={15} /></button>}
          <button className="icon-button" aria-label={`Edit ${server.name}`} onClick={() => onEdit(server)}><Pencil size={15} /></button>
          <div className="row-menu-wrap"><button className="icon-button" aria-label={`More actions for ${server.name}`} aria-expanded={menuFor === server.id}
            onClick={() => setMenuFor(menuFor === server.id ? null : server.id)}><MoreHorizontal size={17} /></button>
            {menuFor === server.id && <><button className="menu-dismiss" aria-label="Close menu" onClick={() => setMenuFor(null)} />
              <div className="row-menu"><button onClick={() => { setMenuFor(null); onDuplicate(server); }}><Copy size={14} />Duplicate</button>
                <button className="danger-menu" onClick={() => { setMenuFor(null); onDelete(server); }}><Trash2 size={14} />Delete</button></div></>}
          </div>
        </div>
      </div>)}
    </div> : <EmptyState icon={filter ? <ListFilter size={21} /> : <Server size={21} />}
      title={filter ? "No matching servers" : "No servers saved"}
      description={filter ? "Try a different search term or clear your filter." : "Add a project folder to configure your first local server."}
      action={!filter ? <button className="button button-primary" onClick={onAdd}><Plus size={16} />Add server</button> : undefined} />}
  </>;
}

function ServerTypeIcon({ type }: { type: ServerKind }) {
  const icon = type === "static" ? <Box size={15} /> : type === "custom" ? <Terminal size={15} /> : <FileCode2 size={15} />;
  return <span className="type-icon">{icon}</span>;
}

function LogsPage({ logs, servers, logServer, setLogServer, stream, setStream, search, setSearch, onExport }:
  { logs: LogEntry[]; servers: ManagedServer[]; logServer: string; setLogServer: (value: string) => void; stream: string; setStream: (value: string) => void; search: string; setSearch: (value: string) => void; onExport: () => void }) {
  return <>
    <div className="page-heading"><div><h1>Logs</h1><p>Live output from your local servers.</p></div>
      <button className="button button-secondary" onClick={onExport} disabled={!logs.length}><ArrowDownToLine size={15} />Export CSV</button></div>
    <div className="log-toolbar"><label className="search-field"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find text in logs" /></label>
      <label className="select-field"><span>Server</span><select value={logServer} onChange={(event) => setLogServer(event.target.value)}><option value="all">All servers</option>{servers.map((server) => <option value={server.id} key={server.id}>{server.name}</option>)}</select><ChevronDown size={14} /></label>
      <label className="select-field"><span>Stream</span><select value={stream} onChange={(event) => setStream(event.target.value)}><option value="all">All output</option><option value="stdout">Standard output</option><option value="stderr">Errors</option><option value="system">System events</option></select><ChevronDown size={14} /></label>
      <span className="log-result-count">{logs.length} entries</span></div>
    <div className="log-console" role="log" aria-live="polite" aria-label="Server logs">
      {logs.length ? logs.map((entry, index) => <div className={`log-line log-${entry.stream}`} key={`${entry.timestamp}-${index}`}>
        <time>{new Date(entry.timestamp).toLocaleTimeString()}</time><span className="log-server">{entry.serverName}</span><span className="log-stream">{entry.stream}</span><span className="log-message">{entry.message}</span>
      </div>) : <div className="log-empty"><Terminal size={22} /><strong>No log entries yet</strong><span>Start a server to see its process output here.</span></div>}
    </div>
  </>;
}

function SettingsPage({ settings, addresses, serverCount, onSave, busy }:
  { settings: AppSettings; addresses: string[]; serverCount: number; onSave: (settings: AppSettings) => void; busy: string | null }) {
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);
  return <>
    <div className="page-heading"><div><h1>Settings</h1><p>Set resource limits, alerts, and how the dashboard looks.</p></div>
      <button className="button button-primary" disabled={busy === "settings" || JSON.stringify(draft) === JSON.stringify(settings)} onClick={() => onSave(draft)}>
        {busy === "settings" ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}Save changes</button></div>
    <div className="settings-layout">
      <section className="panel settings-panel"><div className="settings-title"><div className="settings-icon"><Server size={17} /></div><div><h2>Server limits</h2><p>Prevent too many local services from running at once.</p></div></div>
        <label className="setting-row"><span><strong>Maximum saved servers</strong><small>Current configuration uses {serverCount} of this limit.</small></span><input type="number" min="1" max="500" value={draft.maxSavedServers} onChange={(event) => setDraft({ ...draft, maxSavedServers: Number(event.target.value) })} /></label>
        <label className="setting-row"><span><strong>Maximum running servers</strong><small>Additional starts are blocked after this limit.</small></span><input type="number" min="1" max="100" value={draft.maxRunningServers} onChange={(event) => setDraft({ ...draft, maxRunningServers: Number(event.target.value) })} /></label>
      </section>
      <section className="panel settings-panel"><div className="settings-title"><div className="settings-icon"><AlertTriangle size={17} /></div><div><h2>Resource alerts</h2><p>Show a dashboard warning when usage reaches these levels.</p></div></div>
        {([["cpuPercent", "Processor", "CPU usage"], ["memoryPercent", "Memory", "RAM usage"], ["diskPercent", "Storage", "Disk usage"]] as const).map(([key, label, description]) =>
          <label className="setting-row" key={key}><span><strong>{label}</strong><small>{description} threshold</small></span><div className="percent-input"><input type="number" min="1" max="100" value={draft.alerts[key]} onChange={(event) => setDraft({ ...draft, alerts: { ...draft.alerts, [key]: Number(event.target.value) } })} /><span>%</span></div></label>)}
      </section>
      <section className="panel settings-panel"><div className="settings-title"><div className="settings-icon"><Sun size={17} /></div><div><h2>Appearance</h2><p>Choose a theme for the dashboard.</p></div></div>
        <div className="theme-choices">{(["light", "dark", "system"] as const).map((theme) =>
          <button key={theme} className={`theme-choice ${draft.theme === theme ? "active" : ""}`} aria-pressed={draft.theme === theme}
            onClick={() => setDraft({ ...draft, theme })}>{theme === "light" ? <Sun size={16} /> : theme === "dark" ? <Moon size={16} /> : <CircleHelp size={16} />}{theme[0].toUpperCase() + theme.slice(1)}</button>)}</div>
      </section>
      <section className="panel settings-panel"><div className="settings-title"><div className="settings-icon"><Network size={17} /></div><div><h2>Detected addresses</h2><p>Available local IPv4 addresses for a server binding.</p></div></div>
        <div className="address-list">{addresses.map((address) => <code key={address}>{address}</code>)}</div>
        <div className="settings-note"><AlertTriangle size={15} /><span>Binding to a network address makes a server reachable to other devices. The app always asks you to confirm before starting one.</span></div>
      </section>
      <section className="panel settings-panel storage-info"><div className="settings-title"><div className="settings-icon"><HardDrive size={17} /></div><div><h2>Saved configuration</h2><p>Server definitions and preferences are stored in a local JSON file.</p></div></div>
        <code>data/settings.json</code><p className="settings-footnote">The dashboard binds to 127.0.0.1. Host and Origin headers are checked for API and live connections.</p>
      </section>
    </div>
  </>;
}

function ServerDialog({ server, addresses, onClose, onSave, onSuggestPort, busy }:
  { server?: ManagedServer; addresses: string[]; onClose: () => void; onSave: (input: ServerInput) => void; onSuggestPort: (port: number, ip: string) => Promise<{ port: number }>; busy: boolean }) {
  const [name, setName] = useState(server?.name ?? "");
  const [folder, setFolder] = useState(server?.folder ?? "");
  const [type, setType] = useState<ServerKind>(server?.type ?? "static");
  const [ip, setIp] = useState(server?.ip ?? "127.0.0.1");
  const [port, setPort] = useState(server?.port ?? 3000);
  const [tags, setTags] = useState(server?.tags.join(", ") ?? "");
  const [autoStart, setAutoStart] = useState(server?.autoStart ?? false);
  const [envText, setEnvText] = useState(Object.entries(server?.env ?? {}).map(([key, value]) => `${key}=${value}`).join("\n"));
  const [command, setCommand] = useState(server?.command ?? "");
  const [argsText, setArgsText] = useState(server?.args?.join("\n") ?? "");
  const [formError, setFormError] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [folderInspection, setFolderInspection] = useState<
    | { state: "loading" }
    | { state: "ready"; folder: string; result: ProjectFolderInspection }
    | { state: "error"; message: string }
    | null
  >(null);
  const latestForm = useRef({ name, type, folder, port, ip });
  latestForm.current = { name, type, folder, port, ip };
  const applyOnInspection = useRef(false);
  const applyingRecommendation = useRef(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  useEffect(() => {
    let active = true;
    setFolderInspection(null);
    if (!folder.trim()) return;
    const timer = window.setTimeout(() => {
      setFolderInspection({ state: "loading" });
      void api.inspectProjectFolder(folder.trim())
        .then((result) => {
          if (!active) return;
          setFolderInspection({ state: "ready", folder: folder.trim(), result });
          if (!server && !latestForm.current.name.trim() && result.projectName) {
            setName(result.projectName);
          }
          if (applyOnInspection.current) {
            applyOnInspection.current = false;
            if (latestForm.current.type === "static" && result.recommendation) {
              void applyRecommendedSetup(result, folder.trim());
            }
          }
        })
        .catch((error: unknown) => {
          if (active) setFolderInspection({
            state: "error",
            message: error instanceof Error ? error.message : "Could not inspect this project folder."
          });
        });
    }, 500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [folder]);
  async function applyRecommendedSetup(result: ProjectFolderInspection, sourceFolder: string): Promise<void> {
    if (!result.recommendation || applyingRecommendation.current) return;
    applyingRecommendation.current = true;
    let suggestedPort = latestForm.current.port;
    let portError = "";
    if (!server) {
      try {
        suggestedPort = (await onSuggestPort(latestForm.current.port, latestForm.current.ip)).port;
      } catch (error) {
        portError = error instanceof Error ? `Folder selected, but no free port was suggested: ${error.message}` : "Folder selected, but no free port was suggested. Use Suggest to choose one.";
      }
    }
    if (latestForm.current.folder.trim() !== sourceFolder || latestForm.current.type !== "static") {
      applyingRecommendation.current = false;
      return;
    }
    setFolder(result.recommendation.folder);
    setType("static");
    setPort(suggestedPort);
    if (!latestForm.current.name.trim() && !server && result.projectName) setName(result.projectName);
    setFormError(portError);
    applyingRecommendation.current = false;
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    let finalName = name.trim();
    let finalFolder = folder.trim();
    let finalType = type;
    let finalPort = port;
    if (type === "static") {
      try {
        const inspection = folderInspection?.state === "ready" && folderInspection.folder === finalFolder
          ? folderInspection.result
          : await api.inspectProjectFolder(finalFolder);
        if (!server && !finalName && inspection.projectName) finalName = inspection.projectName;
        if (inspection.recommendation) {
          finalFolder = inspection.recommendation.folder;
          finalType = "static";
          if (!server) finalPort = (await onSuggestPort(port, ip)).port;
          setFolder(finalFolder);
          setType(finalType);
          setPort(finalPort);
        } else if (inspection.entrypoint !== "built") {
          setFormError(inspection.summary);
          return;
        }
      } catch (error) {
        setFormError(error instanceof Error ? error.message : "Could not configure this project folder.");
        return;
      }
    }
    if (!finalName) {
      setFormError("Enter a server name, or choose a project folder so EasyHost can suggest one.");
      return;
    }
    const env: Record<string, string> = {};
    for (const line of envText.split(/\r?\n/).filter(Boolean)) {
      const separator = line.indexOf("=");
      if (separator <= 0) { setFormError(`Use KEY=value for each environment variable. Invalid line: ${line}`); return; }
      env[line.slice(0, separator).trim()] = line.slice(separator + 1);
    }
    onSave({
      name: finalName, folder: finalFolder, type: finalType, ip, port: finalPort, env, autoStart,
      tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      ...(type === "custom" ? { command: command.trim(), args: argsText.split(/\r?\n/).filter(Boolean) } : {}),
      ...(["node", "python", "php"].includes(type) ? { args: argsText.split(/\r?\n/).filter(Boolean) } : {})
    });
  }
  async function suggestPort() {
    setSuggesting(true);
    try { setPort((await onSuggestPort(port, ip)).port); setFormError(""); }
    catch (error) { setFormError(error instanceof Error ? error.message : "Could not find a free port."); }
    finally { setSuggesting(false); }
  }
  const folderRecommendation = folderInspection?.state === "ready"
    ? folderInspection.result.recommendation
    : undefined;

  return <div className="dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="server-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <div className="dialog-heading"><div><span className="dialog-kicker">{server ? "SERVER CONFIGURATION" : "NEW LOCAL SERVICE"}</span><h2 id="dialog-title">{server ? "Edit server" : "Add a server"}</h2></div>
        <button className="icon-button" aria-label="Close dialog" disabled={busy} onClick={onClose}><X size={18} /></button></div>
      <form onSubmit={submit}>
        {formError && <div className="form-error" role="alert"><AlertTriangle size={16} />{formError}</div>}
        <div className="form-grid">
          <label className="form-field form-full"><span>Server name</span><input autoFocus maxLength={70} value={name} onChange={(event) => setName(event.target.value)} placeholder="Suggested from project name" /></label>
          <label className="form-field form-full"><span>Project folder</span><div className="folder-picker"><div className="input-with-icon"><FolderOpen size={15} /><input required value={folder} onChange={(event) => { applyOnInspection.current = false; setFormError(""); setFolder(event.target.value); }} onBlur={() => {
            if (type !== "static") return;
            if (folderInspection?.state === "ready" && folderInspection.folder === folder.trim() && folderInspection.result.recommendation) {
              void applyRecommendedSetup(folderInspection.result, folder.trim());
            } else {
              applyOnInspection.current = true;
            }
          }} placeholder={navigator.platform.startsWith("Win") ? "C:\\Projects\\my-site" : "/Users/me/projects/my-site"} /></div><button type="button" className="button button-secondary folder-browse" onClick={() => void api.selectProjectFolder().then((result) => {
            if (result.folder) { applyOnInspection.current = false; setFormError(""); setFolder(result.folder); }
          }).catch((error: unknown) => setFormError(error instanceof Error ? error.message : "Could not open the folder picker."))}><FolderOpen size={15} />Browse</button></div><small>Choose a folder, or enter an absolute path. EasyHost will suggest a setup automatically.</small></label>
          {folderInspection?.state === "loading" && <div className="folder-inspection is-pending" role="status"><LoaderCircle size={14} className="spin" /><span>Checking project files…</span></div>}
          {folderInspection?.state === "error" && <div className="folder-inspection is-error" role="alert"><AlertTriangle size={15} /><span>{folderInspection.message}</span></div>}
          {folderInspection?.state === "ready" && <div className={`folder-inspection ${folderInspection.result.recommendation ? "needs-action" : "is-ready"}`} role="status">
            {folderInspection.result.recommendation || folderInspection.result.entrypoint === "source" || folderInspection.result.entrypoint === "missing"
              ? <AlertTriangle size={15} /> : <Check size={15} />}
            <div className="folder-inspection-copy">
              <strong>{folderInspection.result.framework ? `${folderInspection.result.framework} project` : "Project check"}</strong>
              <span>{folderInspection.result.summary}</span>
              {folderRecommendation && <code>{folderRecommendation.folder}</code>}
            </div>
            {folderRecommendation && <button type="button" className="text-button" onClick={() => {
              if (folderInspection.state === "ready") void applyRecommendedSetup(folderInspection.result, folderInspection.folder);
            }}>Apply recommended setup</button>}
          </div>}
          <label className="form-field"><span>Server type</span><div className="select-wrap"><select value={type} onChange={(event) => setType(event.target.value as ServerKind)}>
            <option value="static">Static files</option><option value="node">Node.js</option><option value="php">PHP</option><option value="python">Python</option><option value="custom">Custom command</option>
          </select><ChevronDown size={14} /></div></label>
          <label className="form-field"><span>Listen address</span><input list="ip-addresses" required value={ip} onChange={(event) => setIp(event.target.value)} /><datalist id="ip-addresses">{addresses.map((address) => <option value={address} key={address} />)}</datalist><small>Network addresses require confirmation at start.</small></label>
          <label className="form-field"><span>Port</span><div className="port-input"><input required type="number" min="1" max="65535" value={port} onChange={(event) => setPort(Number(event.target.value))} /><button type="button" className="text-button" onClick={() => void suggestPort()} disabled={suggesting}>{suggesting ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />}Suggest</button></div></label>
          <label className="form-field"><span>Tags</span><input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="frontend, client work" /><small>Separate tags with commas.</small></label>
          {type === "custom" && <label className="form-field form-full"><span>Command</span><input required value={command} onChange={(event) => setCommand(event.target.value)} placeholder="e.g. npm" /><small>The executable name or absolute path. It runs without a shell.</small></label>}
          {["node", "python", "php", "custom"].includes(type) && <label className="form-field form-full"><span>{type === "custom" ? "Arguments" : type === "php" ? "Router/script (optional)" : "Script and arguments"}</span><textarea rows={3} value={argsText} onChange={(event) => setArgsText(event.target.value)} placeholder={type === "node" ? "server.js\n--port\n3000" : type === "python" ? "app.py" : type === "custom" ? "run\n--port\n3000" : "router.php"} /><small>Enter one argument per line. Each line is passed as a separate process argument.</small></label>}
          <label className="form-field form-full"><span>Environment variables</span><textarea rows={3} value={envText} onChange={(event) => setEnvText(event.target.value)} placeholder={"NODE_ENV=development\nAPI_KEY=local-value"} /><small>One KEY=value pair per line. Values are applied to this process only.</small></label>
          <label className="check-field form-full"><input type="checkbox" checked={autoStart} onChange={(event) => setAutoStart(event.target.checked)} /><span>Start this server when EasyHost launches</span></label>
        </div>
        <div className="dialog-footer"><button type="button" className="button button-secondary" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="button button-primary" disabled={busy}>{busy ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}{server ? "Save server" : "Add server"}</button></div>
      </form>
    </section>
  </div>;
}

function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon">{icon}</span><strong>{title}</strong><p>{description}</p>{action}</div>;
}

function isLoopback(address: string): boolean {
  return address === "127.0.0.1" || address === "::1" || address.toLowerCase() === "localhost";
}
function serverUrl(address: string, port: number): string {
  const host = address.includes(":") ? `[${address}]` : address;
  return `http://${host}:${port}`;
}
function formatAddress(address: string, port: number): string {
  return `${address.includes(":") ? `[${address}]` : address}:${port}`;
}
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const order = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** order)).toFixed(order ? 1 : 0)} ${units[order]}`;
}
function formatRate(bytes: number): string { return `${formatBytes(bytes)}/s`; }
function formatDuration(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remain = Math.floor(seconds % 60);
  return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${remain}s` : `${remain}s`;
}
function relativeTime(timestamp: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  return seconds < 4 ? "just now" : `${seconds}s ago`;
}
function sparkline(values: number[]): string {
  if (values.length < 2) return "M 0 20 L 100 20";
  const max = Math.max(100, ...values);
  return values.map((value, index) => {
    const x = (index / (values.length - 1)) * 100;
    const y = 22 - (Math.min(value, max) / max) * 19;
    return `${index === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(" ");
}
