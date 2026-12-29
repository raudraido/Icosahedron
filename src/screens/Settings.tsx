import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { useStore, activeLastfmKey } from "../store";
import { listenBrainz } from "../lib/listenbrainz";
import { getRecentTracks } from "../lib/lastfm";
import { api, UpdateInfo, UpdateDownloadProgress, TraySettings } from "../lib/api";
import { useDownloads, formatBytes as formatSize } from "../lib/downloads";
import { applyTheme, loadSavedTheme, saveTheme, saveCustomTheme, deleteCustomTheme, isBuiltInThemeName, allThemes, CREAM, AppTheme } from "../lib/theme";
import { PromptDialog } from "../components/PromptDialog";
import { DEFAULT_HOTKEYS, loadHotkeyBindings, saveHotkeyBindings, bindingFromEvent } from "../lib/hotkeys";
import { ScrollThumb } from "../components/ScrollThumb";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { platform } from "../platform";
import { Section, Row, ToggleRow } from "./SettingsParts";
import { SyncServerTab, QuickConnectSection } from "./SyncSettings";
import { useSync } from "../lib/sync";
import { UsersTab } from "./UsersTab";
import { PluginsTab } from "./PluginsTab";
import { Avatar, changeMyPicture } from "../components/Avatar";
import { useAvatar, removeMyAvatar } from "../lib/avatar";

// New view (no old-app equivalent — Sonar's SettingsWindow is a single
// two-column dialog with no tabs) opened via the footer bar's gear icon
// rather than the sidebar's own tab list, hence "settings" isn't in
// App.tsx's NAV array. Sub-tabs run down the left (System, Downloads, Playback, …,
// Themes — which also holds the theme builder —, Servers, Users, Hotkeys).

type SettingsTab = "system" | "downloads" | "playback" | "integrations" | "sync" | "quickconnect" | "appearance" | "themes" | "servers" | "users" | "plugins" | "hotkeys";

const TABS: { id: SettingsTab; label: string }[] = [
  { id: "system",       label: "System" },
  ...(platform.kind === "electron" ? [{ id: "downloads" as SettingsTab, label: "Downloads" }] : []),
  { id: "playback",     label: "Playback" },
  { id: "integrations", label: "Integrations" },
  { id: "sync",         label: "Sync Server" },
  { id: "quickconnect", label: "Quick Connect" },
  { id: "appearance",   label: "Appearance" },
  { id: "themes",       label: "Themes" },
  { id: "servers",      label: "Servers" },
  { id: "users",        label: "Users" },
  { id: "plugins",      label: "Navidrome plugins" },
  { id: "hotkeys",      label: "Hotkeys" },
];

const NEEDS_SYNC = "Quick Connect works only when a sync server is connected.";

function SideTabButton({ label, active, onClick, disabledReason }: { label: string; active: boolean; onClick: () => void; disabledReason?: string }) {
  const [hov, setHov] = useState(false);
  return (
    <button
      // aria-disabled rather than disabled: the button still gets the mouse, so its tooltip shows
      onClick={disabledReason ? undefined : onClick}
      aria-disabled={disabledReason ? true : undefined}
      title={disabledReason}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      className="text-left"
      style={{
        padding: "10px 16px", borderRadius: 8, border: "none", cursor: disabledReason ? "default" : "pointer",
        opacity: disabledReason ? 0.4 : 1,
        background: active ? "var(--hover-bg)" : hov && !disabledReason ? "color-mix(in srgb, var(--hover-bg) 50%, transparent)" : "transparent",
        color: active ? "var(--accent)" : "var(--text-primary)",
        fontSize: "var(--fs-primary)", fontWeight: active ? "var(--fw-emphasis)" : "var(--fw-primary)",
      }}
    >
      {label}
    </button>
  );
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// Same check/download/install flow as UpdateBanner.tsx, surfaced here too so
// a user who dismissed (or never saw, e.g. it fired before this tab existed)
// the boot-time banner still has a way to check for and install an update.
function UpdateRow() {
  const [status, setStatus] = useState<
    "checking" | "upToDate" | "available" | "downloading" | "launching" | "error" | "installError"
  >("checking");
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  const unsubLaunchingRef = useRef<(() => void) | null>(null);

  function check() {
    setStatus("checking");
    api.checkForUpdate().then((result) => {
      if (result) { setInfo(result); setStatus("available"); }
      else setStatus("upToDate");
    }).catch(() => setStatus("error"));
  }

  useEffect(() => {
    check();
    return () => { unsubRef.current?.(); unsubLaunchingRef.current?.(); };
  }, []);

  async function installNow() {
    setStatus("downloading");
    setProgress(null);
    unsubRef.current = platform.onUpdateDownloadProgress((p) => setProgress(p as UpdateDownloadProgress));
    unsubLaunchingRef.current = platform.onUpdateInstallerLaunching(() => setStatus("launching"));
    try {
      await api.downloadAndInstallUpdate(info!.downloadUrl);
    } catch {
      // Distinct from "error" (a failed *check*) — this can fail after a
      // fully successful 100% download (e.g. the installer/AppImage failing
      // to launch), so reusing "Couldn't check for updates" here would be
      // actively misleading about what actually went wrong.
      setStatus("installError");
    } finally {
      unsubRef.current?.(); unsubRef.current = null;
      unsubLaunchingRef.current?.(); unsubLaunchingRef.current = null;
    }
  }

  const pct = progress && progress.totalBytes > 0
    ? Math.min(100, Math.round((progress.receivedBytes / progress.totalBytes) * 100))
    : null;

  return (
    <div className="flex flex-col" style={{ gap: 8, padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
      <div className="flex items-center" style={{ gap: 12 }}>
        <span style={{ width: 140, flexShrink: 0, color: "var(--text-secondary)", fontSize: "var(--fs-secondary)" }}>Updates</span>
        <span className="flex-1" style={{ color: "var(--text-primary)", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)" }}>
          {status === "checking" && "Checking for updates…"}
          {status === "upToDate" && "You're up to date."}
          {status === "available" && `Version ${info!.version} is available.`}
          {status === "downloading" && (
            progress
              ? pct !== null ? `Downloading… ${pct}%` : `Downloading… ${formatBytes(progress.receivedBytes)}`
              : "Downloading…"
          )}
          {status === "launching" && "Installer launching — this app will close now."}
          {status === "error" && "Couldn't check for updates."}
          {status === "installError" && "Download or install failed — try again."}
        </span>
        {(status === "available" || status === "installError") && (
          <button
            onClick={installNow}
            style={{
              padding: "5px 12px", borderRadius: 5, border: "none", cursor: "pointer",
              background: "var(--accent)", color: "#111", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)",
            }}
          >
            {status === "installError" ? "Try Again" : "Update"}
          </button>
        )}
        {(status === "upToDate" || status === "error") && (
          <button
            onClick={check}
            style={{
              padding: "5px 12px", borderRadius: 5, border: "1px solid var(--border)", cursor: "pointer",
              background: "transparent", color: "var(--text-secondary)", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)",
            }}
          >
            Check Again
          </button>
        )}
      </div>
      {status === "downloading" && (
        <div style={{ height: 4, borderRadius: 2, background: "var(--hover-bg)", overflow: "hidden" }}>
          <div
            style={{
              height: "100%", width: pct !== null ? `${pct}%` : "35%", background: "var(--accent)",
              borderRadius: 2, transition: "width 200ms",
              animation: pct === null ? "update-progress-sweep 1.2s ease-in-out infinite" : undefined,
            }}
          />
        </div>
      )}
      <style>{`
        @keyframes update-progress-sweep {
          0%   { margin-left: 0%; width: 25%; }
          50%  { margin-left: 75%; width: 25%; }
          100% { margin-left: 0%; width: 25%; }
        }
      `}</style>
    </div>
  );
}

function ApplicationSection() {
  const [settings, setSettings] = useState<TraySettings | null>(null);
  // A browser has no system tray: the two switches would do nothing there.
  const inBrowser = platform.kind !== "electron";

  useEffect(() => { api.getTraySettings().then(setSettings); }, []);

  function update(patch: Partial<TraySettings>) {
    setSettings((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      api.setTraySettings(patch);
      return next;
    });
  }

  if (inBrowser) {
    return (
      <Section title="Application">
        <Row label="Minimize to tray" value="Not available in the browser" />
        <Row label="Exit to tray" value="Not available in the browser" />
      </Section>
    );
  }
  if (!settings) return null;

  return (
    <Section title="Application">
      <ToggleRow
        label="Minimize to tray"
        description="Minimizing the window hides it to the system tray instead of the taskbar."
        checked={settings.minimizeToTray}
        onChange={(v) => update({ minimizeToTray: v })}
      />
      <ToggleRow
        label="Exit to tray"
        description="Closing the window keeps the app running in the system tray instead of quitting."
        checked={settings.exitToTray}
        onChange={(v) => update({ exitToTray: v })}
      />
    </Section>
  );
}

function PlaybackTab() {
  const bpmDetectionEnabled = useStore((s) => s.bpmDetectionEnabled);
  const setBpmDetectionEnabled = useStore((s) => s.setBpmDetectionEnabled);

  return (
    <div className="flex flex-col" style={{ gap: 24, maxWidth: 480 }}>
      <Section title="Analysis">
        <ToggleRow
          label="Detect BPM"
          description="Runs on-device tempo analysis for tracks with no BPM tag."
          checked={bpmDetectionEnabled}
          onChange={setBpmDetectionEnabled}
        />
      </Section>
    </div>
  );
}

// Groups every "connects to an external service" setting — Scrobbling
// (Navidrome + Last.fm relay) and the Last.fm read-API credentials behind
// the left panel's "Recently Played" list today, room for e.g. a future
// Discord Rich Presence connection alongside them later. Kept separate from
// Appearance (what's visible in the UI) and Playback (actual playback
// behavior, not yet used) — those are different questions from "what's
// connected and how."
// Connecting is a browser-approval handshake (auth.getToken -> last.fm/api/
// auth -> poll auth.getSession), not a password field: Icosahedron ships
// with its own Last.fm API application (one key, shared by every install,
// matching how most desktop scrobblers work), and each user separately
// authorizes their own Last.fm account against it here. Once connected, it
// reveals two independent toggles: "Recently Played" (a pure read against
// Last.fm's public API, powers the left panel's list) and "Scrobble to
// Last.fm" (writes track.scrobble/track.updateNowPlaying directly —
// independent of the "Scrobble" toggle above, which only ever talks to
// Navidrome, so this works even with no server-side Last.fm relay).
function LastFmSection() {
  const lastfmConnected = useStore((s) => s.lastfmConnected);
  const lastfmConnectedUsername = useStore((s) => s.lastfmConnectedUsername);
  const setLastfmConnection = useStore((s) => s.setLastfmConnection);
  const lastFmEnabled = useStore((s) => s.lastFmEnabled);
  const setLastFmEnabled = useStore((s) => s.setLastFmEnabled);
  const lastfmScrobbleEnabled = useStore((s) => s.lastfmScrobbleEnabled);
  const setLastfmScrobbleEnabled = useStore((s) => s.setLastfmScrobbleEnabled);
  const [status, setStatus] = useState<"idle" | "waiting" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  // Last.fm is ending free API keys (from 1 December an app's key needs its owner to have Last.fm Pro),
  // so a connection can stop working with nothing else changing. A one-row read tells the user, rather
  // than the list and scrobbling just going quiet. Its own message is shown as Last.fm worded it.
  const apiKey = useStore((s) => s.lastfmPublicApiKey);
  const health = useQuery({
    queryKey: ["lastfm-health", apiKey, lastfmConnectedUsername],
    queryFn: () => getRecentTracks(apiKey, lastfmConnectedUsername ?? "", 1, 1),
    enabled: lastfmConnected && Boolean(apiKey && lastfmConnectedUsername),
    retry: false,
    staleTime: 10 * 60_000,
  });

  async function connect() {
    setStatus("waiting");
    setError(null);
    let token: string;
    try {
      ({ token } = await api.lastfmConnectStart());
    } catch (e) {
      setStatus("error");
      setError(e instanceof Error ? e.message : "Could not start Last.fm connection.");
      return;
    }

    const serverId = activeLastfmKey();
    const deadline = Date.now() + 120_000;
    const poll = async () => {
      if (Date.now() > deadline) {
        setStatus("error");
        setError("Timed out waiting for authorization — please try again.");
        return;
      }
      try {
        const result = await api.lastfmConnectPoll(token, serverId);
        if (result.connected) {
          // A fresh connection always starts with both toggles off (see
          // lastfmSession.ts's saveSession) — re-fetch rather than assume,
          // so this stays correct if that default ever changes.
          const conn = await api.lastfmGetConnection(serverId);
          setLastfmConnection(conn);
          setStatus("idle");
        } else {
          setTimeout(poll, 2000);
        }
      } catch (e) {
        setStatus("error");
        setError(e instanceof Error ? e.message : "Could not verify Last.fm authorization.");
      }
    };
    setTimeout(poll, 2000);
  }

  async function disconnect() {
    await api.lastfmDisconnect(activeLastfmKey()).catch(() => {});
    setLastfmConnection(null);
  }

  return (
    <Section title="Last.fm">
      {lastfmConnected ? (
        <>
          <div className="flex items-center justify-between" style={{ gap: 12, padding: "8px 0" }}>
            <span style={{ color: "var(--text-primary)", fontSize: "var(--fs-secondary)" }}>
              Connected as <strong>@{lastfmConnectedUsername}</strong>
            </span>
            <button
              onClick={disconnect}
              style={{
                background: "transparent", border: "1px solid var(--border)", borderRadius: 4,
                padding: "6px 14px", cursor: "pointer", color: "var(--text-primary)",
                fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)",
              }}
            >
              Disconnect
            </button>
          </div>
          {health.isError && (
            <p style={{ color: "var(--error)", fontSize: "var(--fs-small)", padding: "4px 0 8px" }}>
              Last.fm is not answering this app ({health.error instanceof Error ? health.error.message : "unknown error"}).
              Last.fm is moving API keys to Last.fm Pro, so Recently Played and scrobbling here may have stopped.
              Your Last.fm account and history are not affected. ListenBrainz below works without any key.
            </p>
          )}
          <ToggleRow
            label="Recently Played"
            description="Reads your Last.fm play history for the left panel's list. Visibility can be toggled in Settings > Appearance."
            checked={lastFmEnabled}
            onChange={setLastFmEnabled}
            divider={false}
          />
          <ToggleRow
            label="Scrobble to Last.fm"
            description="Scrobbles at the halfway point (or 4 minutes), same as Last.fm itself."
            checked={lastfmScrobbleEnabled}
            onChange={setLastfmScrobbleEnabled}
            divider={false}
          />
          <p style={{ color: "var(--text-secondary)", fontSize: "var(--fs-small)" }}>
            Leave off if your Navidrome server already scrobbles to Last.fm server-side — with both on, every play scrobbles twice.
          </p>
          <div style={{ height: 1, background: "var(--border)", marginTop: 8 }} />
        </>
      ) : (
        <div className="flex flex-col" style={{ gap: 10 }}>
          <p style={{ color: "var(--text-secondary)", fontSize: "var(--fs-small)" }}>
            Connect your Last.fm account to show your recent play history in the left panel and/or scrobble directly to Last.fm from this app.
          </p>
          <button
            onClick={connect}
            disabled={status === "waiting"}
            style={{
              alignSelf: "flex-start", background: "transparent", border: "1px solid var(--border)", borderRadius: 4,
              padding: "6px 14px", color: "var(--text-primary)",
              fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)",
              cursor: status === "waiting" ? "default" : "pointer",
              opacity: status === "waiting" ? 0.5 : 1,
            }}
          >
            {status === "waiting" ? "Waiting for authorization…" : "Connect to Last.fm"}
          </button>
          {status === "waiting" && (
            <span style={{ color: "var(--text-secondary)", fontSize: "var(--fs-small)" }}>
              Approve access in the browser tab that just opened, then this updates automatically.
            </span>
          )}
          {status === "error" && (
            <span style={{ color: "var(--error)", fontSize: "var(--fs-small)" }}>{error}</span>
          )}
        </div>
      )}
    </Section>
  );
}

// ListenBrainz: the same two jobs as Last.fm (play history for the left panel, scrobbling) without a
// developer key — the user pastes their own token from listenbrainz.org/settings and the sync server
// keeps it (src/lib/listenbrainz.ts). Needs the sync server.
function ListenBrainzSection() {
  const connected = useStore((s) => s.lbConnected);
  const username = useStore((s) => s.lbUsername);
  const setConnection = useStore((s) => s.setListenBrainzConnection);
  const historyEnabled = useStore((s) => s.lbHistoryEnabled);
  const setHistoryEnabled = useStore((s) => s.setLbHistoryEnabled);
  const scrobbleEnabled = useStore((s) => s.lbScrobbleEnabled);
  const setScrobbleEnabled = useStore((s) => s.setLbScrobbleEnabled);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      await listenBrainz.connect(token);
      setConnection(await listenBrainz.getConnection());
      setToken("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect to ListenBrainz.");
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    await listenBrainz.disconnect().catch(() => {});
    setConnection(null);
  }

  const button = {
    background: "transparent", border: "1px solid var(--border)", borderRadius: 4,
    padding: "6px 14px", color: "var(--text-primary)",
    fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)",
  } as const;

  return (
    <Section title="ListenBrainz">
      {connected ? (
        <>
          <div className="flex items-center justify-between" style={{ gap: 12, padding: "8px 0" }}>
            <span style={{ color: "var(--text-primary)", fontSize: "var(--fs-secondary)" }}>
              Connected as <strong>@{username}</strong>
            </span>
            <button onClick={disconnect} style={{ ...button, cursor: "pointer" }}>Disconnect</button>
          </div>
          <ToggleRow
            label="Recently Played"
            description="Reads your ListenBrainz listens for the left panel's list. Used before Last.fm when both are on."
            checked={historyEnabled}
            onChange={setHistoryEnabled}
            divider={false}
          />
          <ToggleRow
            label="Scrobble to ListenBrainz"
            description="Submits each play at the halfway point (or 4 minutes), from every device signed in to your server."
            checked={scrobbleEnabled}
            onChange={setScrobbleEnabled}
            divider={false}
          />
          <div style={{ height: 1, background: "var(--border)", marginTop: 8 }} />
        </>
      ) : (
        <div className="flex flex-col" style={{ gap: 10 }}>
          <p style={{ color: "var(--text-secondary)", fontSize: "var(--fs-small)" }}>
            Free and open, and it needs no app key. Copy your user token from listenbrainz.org/settings and paste it here. It is kept on your sync server.
          </p>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="User token"
            autoComplete="off"
            spellCheck={false}
            style={{
              background: "transparent", border: "1px solid var(--border)", borderRadius: 4, padding: "6px 10px",
              color: "var(--text-primary)", fontSize: "var(--fs-secondary)",
            }}
          />
          <button
            onClick={connect}
            disabled={busy || token.trim().length < 8}
            style={{ ...button, alignSelf: "flex-start", cursor: busy ? "default" : "pointer", opacity: busy || token.trim().length < 8 ? 0.5 : 1 }}
          >
            {busy ? "Checking…" : "Connect to ListenBrainz"}
          </button>
          {error && <span style={{ color: "var(--error)", fontSize: "var(--fs-small)" }}>{error}</span>}
        </div>
      )}
    </Section>
  );
}

// LyricsPanel.tsx's auto-fetch falls through Local → Server (Navidrome/
// OpenSubsonic) → LRCLib → NetEase → SimpMusic. Only the three external
// lookups get a toggle here — Local is just disk, Server is the user's own
// already-trusted Navidrome connection, neither is a third-party service in
// the sense this tab is otherwise about. Disabling a source here only stops
// *automatic* use during that fallback chain; the manual "Search" dialog
// (LyricsSearchDialog.tsx) still shows all three regardless — an explicit,
// one-off user action isn't the "unwanted background network noise" this
// exists to let someone turn off.
function LyricsSection() {
  const lyricsLrclibEnabled = useStore((s) => s.lyricsLrclibEnabled);
  const setLyricsLrclibEnabled = useStore((s) => s.setLyricsLrclibEnabled);
  const lyricsNeteaseEnabled = useStore((s) => s.lyricsNeteaseEnabled);
  const setLyricsNeteaseEnabled = useStore((s) => s.setLyricsNeteaseEnabled);
  const lyricsSimpmusicEnabled = useStore((s) => s.lyricsSimpmusicEnabled);
  const setLyricsSimpmusicEnabled = useStore((s) => s.setLyricsSimpmusicEnabled);

  return (
    <Section title="Lyrics">
      <ToggleRow
        label="LRCLib"
        description="Auto-fetch fallback when your server has no lyrics for a track."
        checked={lyricsLrclibEnabled}
        onChange={setLyricsLrclibEnabled}
        divider={false}
      />
      <ToggleRow
        label="NetEase"
        description="Auto-fetch fallback when your server has no lyrics for a track."
        checked={lyricsNeteaseEnabled}
        onChange={setLyricsNeteaseEnabled}
        divider={false}
      />
      <ToggleRow
        label="SimpMusic"
        description="Auto-fetch fallback when your server has no lyrics for a track."
        checked={lyricsSimpmusicEnabled}
        onChange={setLyricsSimpmusicEnabled}
        divider={false}
      />
      <p style={{ color: "var(--text-secondary)", fontSize: "var(--fs-small)" }}>
        Manually searching lyrics (the Lyrics tab's "Search" button) always checks all three, regardless of these toggles — they only gate automatic background lookups.
      </p>
      <div style={{ height: 1, background: "var(--border)", marginTop: 8 }} />
    </Section>
  );
}

function IntegrationsTab() {
  const scrobbleEnabled = useStore((s) => s.scrobbleEnabled);
  const setScrobbleEnabled = useStore((s) => s.setScrobbleEnabled);

  return (
    <div className="flex flex-col" style={{ gap: 24, maxWidth: 480 }}>
      <Section title="Scrobbling">
        <ToggleRow
          label="Scrobble"
          description="Sends play counts to Navidrome, and to Last.fm if configured there."
          checked={scrobbleEnabled}
          onChange={setScrobbleEnabled}
        />
      </Section>
      <LastFmSection />
      <ListenBrainzSection />
      <LyricsSection />
    </div>
  );
}

function AppearanceTab() {
  const lastfmConnected = useStore((s) => s.lastfmConnected);
  const lastFmEnabled = useStore((s) => s.lastFmEnabled);
  const lastFmSidebarVisible = useStore((s) => s.lastFmSidebarVisible);
  const setLastFmSidebarVisible = useStore((s) => s.setLastFmSidebarVisible);
  // lastFmEnabled already resets to false on disconnect (see
  // setLastfmConnection in store/index.ts), but check lastfmConnected
  // directly too rather than relying solely on that invariant holding.
  const lbHistory = useStore((s) => s.lbConnected && s.lbHistoryEnabled);
  const lbConnected = useStore((s) => s.lbConnected);
  const historyAvailable = (lastfmConnected && lastFmEnabled) || lbHistory;
  const leftPanelPlaylistsVisible = useStore((s) => s.leftPanelPlaylistsVisible);
  const setLeftPanelPlaylistsVisible = useStore((s) => s.setLeftPanelPlaylistsVisible);
  const homeDailyMixVisible = useStore((s) => s.homeDailyMixVisible);
  const setHomeDailyMixVisible = useStore((s) => s.setHomeDailyMixVisible);

  return (
    <div className="flex flex-col" style={{ gap: 24, maxWidth: 480 }}>
      <Section title="Left Panel">
        <ToggleRow
          label="Show Recently Played"
          description="Hides the list without disconnecting Last.fm or ListenBrainz."
          checked={lastFmSidebarVisible}
          onChange={setLastFmSidebarVisible}
          disabled={!historyAvailable}
          divider={historyAvailable}
        />
        {!historyAvailable && (
          <p style={{ color: "var(--text-secondary)", fontSize: "var(--fs-small)", paddingBottom: 8, borderBottom: "1px solid var(--border)" }}>
            {lastfmConnected || lbConnected
              ? "Enable \"Recently Played\" in Settings > Integrations first."
              : "Connect to ListenBrainz or Last.fm and enable \"Recently Played\" in Settings > Integrations first."}
          </p>
        )}
        <ToggleRow
          label="Show Playlists"
          description="Adds a collapsible/resizable playlists list, same as Recently Played above."
          checked={leftPanelPlaylistsVisible}
          onChange={setLeftPanelPlaylistsVisible}
        />
      </Section>
      <Section title="Home Tab">
        <ToggleRow
          label="Show Daily Mix"
          description="Removes the Daily Mix row from Home entirely — it also stops building today's mixes in the background while off."
          checked={homeDailyMixVisible}
          onChange={setHomeDailyMixVisible}
        />
      </Section>
    </div>
  );
}

// The profile picture: kept by the sync server and shown on every device (queue panel button, phone).
function ProfilePictureRow() {
  const username = useStore((s) => s.username);
  const hasSync = useSync((s) => !!s.syncUrl);
  const mine = useAvatar(username);
  const btn = {
    background: "transparent", color: "var(--text-primary)", border: "1px solid var(--border)", borderRadius: 4,
    padding: "5px 12px", cursor: "pointer", fontSize: "var(--fs-secondary)",
  } as const;
  return (
    <div className="flex items-center" style={{ gap: 14, padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
      <Avatar user={username} size={56} />
      {hasSync ? (
        <div className="flex items-center" style={{ gap: 8 }}>
          <button style={btn} onClick={() => void changeMyPicture()}>{mine ? "Change photo" : "Add photo"}</button>
          {mine && <button style={btn} onClick={() => void removeMyAvatar()}>Remove</button>}
        </div>
      ) : (
        <span style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)" }}>A profile picture is kept by the sync server (Settings → Sync Server).</span>
      )}
    </div>
  );
}

// What is kept on this computer (the Downloads tab in the app list has the songs themselves)
function DownloadsTab() {
  const { ids, collections, bytes, pending, refresh, removeAll } = useDownloads();
  const [confirm, setConfirm] = useState(false);
  const [cache, setCache] = useState<{ bytes: number; songs: number; limitMb: number } | null>(null);
  const readCache = useCallback(async () => {
    try {
      const st = await api.downloadsState();
      setCache({ bytes: st.cacheBytes, songs: st.cacheSongs, limitMb: st.cacheLimitMb });
    } catch { /* no downloads module */ }
  }, []);
  useEffect(() => { void refresh(); void readCache(); }, [refresh, readCache]);
  return (
    <div className="flex flex-col" style={{ gap: 24, maxWidth: 480 }}>
      {cache && (
        <Section title="Cache">
          <Row label="Played songs kept" value={`${cache.songs} · ${formatSize(cache.bytes)}`} />
          <div className="flex items-center" style={{ gap: 12, padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
            <span style={{ width: 140, flexShrink: 0, color: "var(--text-secondary)", fontSize: "var(--fs-secondary)" }}>Limit</span>
            <select
              value={cache.limitMb}
              onChange={async (e) => { await api.downloadsCacheLimit(Number(e.target.value)); void readCache(); }}
              style={{ background: "var(--bg-elevated, transparent)", color: "var(--text-primary)", border: "1px solid var(--border, #444)", borderRadius: 4, padding: "4px 8px" }}
            >
              {[[0, "Off"], [512, "512 MB"], [1024, "1 GB"], [2048, "2 GB"], [5120, "5 GB"], [10240, "10 GB"]].map(([mb, label]) => (
                <option key={mb} value={mb}>{label}</option>
              ))}
              {![0, 512, 1024, 2048, 5120, 10240].includes(cache.limitMb) && <option value={cache.limitMb}>{cache.limitMb} MB</option>}
            </select>
          </div>
          <div style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)", lineHeight: 1.5 }}>
            Songs you play are kept for the next time (and for when the server is away). When the limit is passed, the song played longest ago goes first.
            Downloaded songs are never removed by the cache.
          </div>
          <button
            onClick={async () => { await api.downloadsClearCache(); void readCache(); }}
            disabled={cache.songs === 0}
            style={{ alignSelf: "flex-start", marginTop: 4, background: "transparent", color: "var(--text-primary)", border: "1px solid var(--border, #555)", borderRadius: 4, padding: "7px 16px", cursor: "pointer", opacity: cache.songs === 0 ? 0.4 : 1 }}
          >
            Clear cache
          </button>
        </Section>
      )}
      <Section title="Downloads">
        <Row label="Songs" value={String(ids.size)} />
        <Row label="Albums and playlists" value={String(collections.length)} />
        <Row label="Space used" value={formatSize(bytes)} />
        {pending > 0 && <Row label="Still downloading" value={String(pending)} />}
        <div style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)", lineHeight: 1.5 }}>
          Songs, albums and playlists you download are kept in this app's data folder and play without the server. Right-click a song,
          an album or a playlist and choose Download.
        </div>
        <button
          onClick={() => setConfirm(true)}
          disabled={ids.size === 0 && pending === 0}
          style={{
            alignSelf: "flex-start", marginTop: 4, background: "transparent", color: "var(--error)",
            border: "1px solid var(--error)", borderRadius: 4, padding: "7px 16px", cursor: "pointer", opacity: ids.size === 0 && pending === 0 ? 0.4 : 1,
          }}
        >
          Remove all downloads
        </button>
      </Section>
      {confirm && (
        <ConfirmDialog
          title="Remove all downloads"
          message="Every downloaded song, album and playlist is removed from this computer."
          confirmLabel="Remove"
          danger
          onConfirm={() => { setConfirm(false); void removeAll(); }}
          onCancel={() => setConfirm(false)}
        />
      )}
    </div>
  );
}

function SystemTab() {
  const serverUrl = useStore((s) => s.serverUrl);
  const username = useStore((s) => s.username);
  const logout = useStore((s) => s.logout);
  const [version, setVersion] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => { api.getAppVersion().then(setVersion); }, []);

  return (
    <div className="flex flex-col" style={{ gap: 24, maxWidth: 480 }}>
      <ApplicationSection />
      <Section title="About">
        <Row label="Version" value={version ? `v${version}` : ""} />
        {/* The desktop app checks GitHub for a new version; the web app is part of the server and changes with it. */}
        {platform.kind === "electron" ? <UpdateRow /> : <Row label="Updates" value="Not available in the browser (updates with the server)" />}
      </Section>
      <Section title="Active Connection">
        <ProfilePictureRow />
        <Row label="Server" value={serverUrl} />
        <Row label="Username" value={username} />
        <button
          onClick={() => setConfirmOpen(true)}
          style={{
            alignSelf: "flex-start", marginTop: 4, background: "transparent", color: "var(--error)",
            border: "1px solid var(--error)", borderRadius: 4, padding: "7px 16px", cursor: "pointer",
            fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)",
          }}
        >
          Log Out
        </button>
      </Section>

      {confirmOpen && (
        <ConfirmDialog
          title="Log Out"
          message={`Log out of "${username}" on ${serverUrl}? Any queued playback will be cleared.`}
          confirmLabel="Log Out"
          danger
          onConfirm={() => { setConfirmOpen(false); logout(); }}
          onCancel={() => setConfirmOpen(false)}
        />
      )}
    </div>
  );
}

function AddServerDialog({
  onCancel, onCreate,
}: {
  onCancel: () => void;
  onCreate: (name: string, url: string, username: string, password: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [secure, setSecure] = useState(true);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // Same "explicit protocol wins and syncs the toggle" rule as Login.tsx.
  function handleUrlChange(v: string) {
    setUrl(v);
    const m = v.match(/^(https?):\/\//i);
    if (m) setSecure(m[1].toLowerCase() === "https");
  }

  async function submit() {
    setError("");
    const trimmedUrl = url.trim();
    if (!trimmedUrl || !username.trim() || !password) return;
    setLoading(true);
    try {
      const fullUrl = /^https?:\/\//i.test(trimmedUrl) ? trimmedUrl : `${secure ? "https" : "http"}://${trimmedUrl}`;
      await onCreate(name.trim() || fullUrl, fullUrl, username.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  const inputStyle = {
    background: "var(--card-bg)", color: "var(--text-primary)", border: "1px solid var(--border)",
    borderRadius: 6, padding: "8px 10px", fontSize: "var(--fs-secondary)", width: "100%",
  };
  const disabled = loading || !url.trim() || !username.trim() || !password;

  // Portaled to <body> — this dialog is opened from inside the Servers
  // tab's own `.scroll-clean` pane (will-change: transform), which
  // establishes a containing block for `position: fixed` descendants; left
  // un-portaled, the dimmed backdrop would only cover that scroll pane
  // instead of the whole window (same fix as ConfirmDialog/PromptDialog).
  return createPortal(
    <div
      onClick={onCancel}
      style={{ position: "fixed", inset: 0, zIndex: 2000, background: "color-mix(in srgb, black 40%, transparent)", display: "flex", alignItems: "center", justifyContent: "center" }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex flex-col"
        style={{ background: "var(--main-bg)", border: "1px solid var(--border)", borderRadius: 10, padding: 20, width: 360, gap: 10, boxShadow: "0 12px 32px color-mix(in srgb, black 30%, transparent)" }}
      >
        <h3 style={{ color: "var(--text-primary)", fontSize: "var(--fs-heading)", fontWeight: "var(--fw-emphasis)" }}>Add Server</h3>
        <input autoFocus placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} style={inputStyle} />
        <input placeholder="Server URL (e.g. server.domain.com)" value={url} onChange={(e) => handleUrlChange(e.target.value)} style={inputStyle} />
        <div className="flex items-center justify-end" style={{ gap: 4 }}>
          {(["http", "https"] as const).map((proto) => {
            const active = secure === (proto === "https");
            return (
              <button
                key={proto}
                type="button"
                onClick={() => setSecure(proto === "https")}
                className="uppercase"
                style={{
                  borderRadius: 6, padding: "4px 8px", fontSize: "var(--fs-small)", fontWeight: "var(--fw-small)",
                  background: active ? "color-mix(in srgb, var(--accent) 20%, transparent)" : "transparent",
                  color: active ? "var(--accent)" : "var(--text-primary)",
                  opacity: active ? 1 : 0.5,
                  border: `1px solid ${active ? "color-mix(in srgb, var(--accent) 30%, transparent)" : "transparent"}`,
                  cursor: "pointer",
                }}
              >
                {proto}
              </button>
            );
          })}
        </div>
        <input placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} style={inputStyle} />
        <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} style={inputStyle} />
        {error && <p style={{ color: "var(--error)", fontSize: "var(--fs-small)" }}>{error}</p>}
        <div className="flex justify-end" style={{ gap: 8, marginTop: 8 }}>
          <button
            onClick={onCancel}
            style={{ padding: "6px 14px", borderRadius: 6, border: "none", cursor: "pointer", background: "var(--hover-bg)", color: "var(--text-primary)", fontSize: "var(--fs-secondary)" }}
          >
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={disabled}
            style={{
              padding: "6px 14px", borderRadius: 6, border: "none", cursor: disabled ? "default" : "pointer",
              background: "var(--accent)", color: "#111", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)",
              opacity: disabled ? 0.5 : 1,
            }}
          >
            {loading ? "Testing…" : "Add"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// Multi-select library dropdown for the active server row: each library is
// checked/unchecked individually (accent ✓ on selected), "All libraries"
// clears the selection. Stays open while toggling; closes on outside click.
function LibraryPicker({ folders, selectedIds, onChange }: {
  folders: { id: string; name: string }[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [open]);

  function toggle(id: string) {
    onChange(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
  }

  const label = selectedIds.length
    ? folders.filter((f) => selectedIds.includes(f.id)).map((f) => f.name).join(", ")
    : "All libraries";

  const rowStyle: React.CSSProperties = {
    display: "flex", alignItems: "center", gap: 8, width: "100%",
    padding: "6px 10px", background: "transparent", border: "none", cursor: "pointer",
    color: "var(--text-primary)", fontSize: "var(--fs-secondary)", textAlign: "left",
  };

  return (
    <div ref={rootRef} className="flex items-center" style={{ gap: 6, marginTop: 4, position: "relative" }}>
      <span style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)" }}>Library:</span>
      <button
        onClick={() => setOpen((o) => !o)}
        style={{
          background: "var(--card-bg)", color: "var(--text-primary)", fontSize: "var(--fs-secondary)",
          border: "1px solid var(--border)", borderRadius: 4, padding: "2px 8px", cursor: "pointer",
          maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
        }}
      >
        {label} ▾
      </button>
      {open && (
        <div
          style={{
            position: "absolute", top: "100%", left: 52, marginTop: 4, zIndex: 100, minWidth: 200,
            background: "var(--main-bg)", border: "1px solid var(--border)", borderRadius: 8,
            boxShadow: "0 8px 24px color-mix(in srgb, black 30%, transparent)", padding: "4px 0",
          }}
        >
          <button onClick={() => onChange([])} style={rowStyle}>
            <span style={{ width: 14, color: "var(--accent)", fontWeight: "var(--fw-emphasis)" }}>{selectedIds.length === 0 ? "✓" : ""}</span>
            All libraries
          </button>
          {folders.map((f) => (
            <button key={f.id} onClick={() => toggle(f.id)} style={rowStyle}>
              <span style={{ width: 14, color: "var(--accent)", fontWeight: "var(--fw-emphasis)" }}>{selectedIds.includes(f.id) ? "✓" : ""}</span>
              <span className="truncate">{f.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ServersTab() {
  const servers = useStore((s) => s.servers);
  const activeServerId = useStore((s) => s.activeServerId);
  const loadServers = useStore((s) => s.loadServers);
  const addServer = useStore((s) => s.addServer);
  const switchServer = useStore((s) => s.switchServer);
  const removeServer = useStore((s) => s.removeServer);
  const setServerLibrary = useStore((s) => s.setServerLibrary);

  // Library picker choices — only fetchable for the active server (the main
  // process holds one live connection); other servers just display their
  // saved selection as text.
  const { data: musicFolders = [] } = useQuery({
    queryKey: ["music-folders", activeServerId],
    queryFn: () => api.getMusicFolders(),
    enabled: !!activeServerId,
  });

  const [addOpen, setAddOpen] = useState(false);
  const [testStatus, setTestStatus] = useState<Record<string, "testing" | "ok" | "fail">>({});
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => { loadServers(); }, [loadServers]);

  async function handleTest(id: string) {
    setTestStatus((s) => ({ ...s, [id]: "testing" }));
    const ok = await api.testServer(id);
    setTestStatus((s) => ({ ...s, [id]: ok ? "ok" : "fail" }));
  }

  async function handleUse(id: string) {
    setError("");
    setSwitchingId(id);
    try {
      await switchServer(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSwitchingId(null);
    }
  }

  async function handleAdd(name: string, url: string, username: string, password: string) {
    await addServer(name, url, username, password);
    setAddOpen(false);
  }

  return (
    <div className="flex flex-col" style={{ gap: 16, maxWidth: 520 }}>
      <Section title="Servers">
        <div className="flex flex-col" style={{ gap: 10 }}>
          {servers.map((s) => {
            const active = s.id === activeServerId;
            const status = testStatus[s.id];
            return (
              <div
                key={s.id}
                className="flex items-center justify-between"
                style={{
                  padding: "10px 14px", borderRadius: 8, gap: 12,
                  border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
                  background: "var(--card-bg)",
                }}
              >
                <div className="flex flex-col min-w-0">
                  <span className="truncate" style={{ color: "var(--text-primary)", fontWeight: "var(--fw-emphasis)", fontSize: "var(--fs-primary)" }}>{s.name}</span>
                  <span className="truncate" style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)" }}>{s.username}@{s.url}</span>
                  {active && musicFolders.length > 1 ? (
                    <LibraryPicker
                      folders={musicFolders}
                      selectedIds={s.musicFolderIds}
                      onChange={(ids) => {
                        const names = ids.map((id) => musicFolders.find((f) => f.id === id)?.name ?? id);
                        setServerLibrary(s.id, ids, names);
                      }}
                    />
                  ) : (
                    <span className="truncate" style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)" }}>
                      Library: {s.musicFolderNames.length ? s.musicFolderNames.join(", ") : "All libraries"}
                    </span>
                  )}
                  {status && (
                    <span style={{ color: status === "ok" ? "var(--accent)" : status === "fail" ? "var(--error)" : "var(--text-secondary)", fontSize: "var(--fs-small)" }}>
                      {status === "testing" ? "Testing…" : status === "ok" ? "Connection OK" : "Connection failed"}
                    </span>
                  )}
                </div>
                <div className="flex items-center shrink-0" style={{ gap: 8 }}>
                  <button
                    onClick={() => handleTest(s.id)}
                    disabled={status === "testing"}
                    style={{ background: "transparent", border: "1px solid var(--border)", borderRadius: 4, padding: "6px 12px", cursor: "pointer", color: "var(--text-primary)", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)" }}
                  >
                    Test Connection
                  </button>
                  {active ? (
                    <span style={{ padding: "6px 12px", borderRadius: 4, background: "color-mix(in srgb, var(--accent) 20%, transparent)", color: "var(--accent)", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)" }}>
                      Active
                    </span>
                  ) : (
                    <button
                      onClick={() => handleUse(s.id)}
                      disabled={switchingId === s.id}
                      style={{ background: "var(--accent)", border: "none", borderRadius: 4, padding: "6px 12px", cursor: "pointer", color: "#111", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)" }}
                    >
                      {switchingId === s.id ? "Connecting…" : "Use"}
                    </button>
                  )}
                  <button
                    onClick={() => setDeleteTarget(s.id)}
                    disabled={active}
                    title={active ? "Switch to another server before deleting this one" : `Delete "${s.name}"`}
                    style={{ background: "transparent", border: "none", cursor: active ? "default" : "pointer", color: "var(--text-secondary)", opacity: active ? 0.3 : 1, fontSize: 16, lineHeight: 1, padding: "6px 4px" }}
                  >
                    ×
                  </button>
                </div>
              </div>
            );
          })}
          {!servers.length && (
            <p style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)", opacity: 0.7 }}>No saved servers yet.</p>
          )}
        </div>

        {error && <p style={{ color: "var(--error)", fontSize: "var(--fs-secondary)" }}>{error}</p>}

        <button
          onClick={() => setAddOpen(true)}
          style={{ alignSelf: "flex-start", marginTop: 4, background: "transparent", color: "var(--text-primary)", border: "1px solid var(--border)", borderRadius: 4, padding: "7px 16px", cursor: "pointer", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)" }}
        >
          + Add Server
        </button>
      </Section>

      {addOpen && <AddServerDialog onCancel={() => setAddOpen(false)} onCreate={handleAdd} />}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete Server"
          message={`Remove "${servers.find((s) => s.id === deleteTarget)?.name}" from your saved servers? Its stored credentials will be deleted.`}
          confirmLabel="Delete"
          danger
          onConfirm={() => { removeServer(deleteTarget); setDeleteTarget(null); }}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

function ThemesTab() {
  const [current, setCurrent] = useState<AppTheme>(loadSavedTheme);
  // The builder sits under the presets. It starts closed (it applies its draft live while open); choosing a
  // preset while it is open starts it again from that preset (the key).
  const [building, setBuilding] = useState(false);
  const [builderKey, setBuilderKey] = useState(0);
  // Settings.tsx only renders this component while its sub-tab is active, so
  // remounting (which re-runs this initializer) is what picks up any preset
  // just saved from the Theme Builder tab — deletions update this same state
  // directly instead (see handleDelete) so a card disappears immediately.
  const [themes, setThemes] = useState<AppTheme[]>(allThemes);

  function select(t: AppTheme) {
    setCurrent(t);
    saveTheme(t);
    applyTheme(t);
    setBuilderKey((k) => k + 1);
  }

  // A preset saved in the builder joins the cards at once
  function handleBuilderSaved(t: AppTheme) {
    setCurrent(t);
    setThemes(allThemes());
  }

  // Only ever offered for user-saved presets — isBuiltInThemeName gates the
  // delete button's very existence below, so CREAM/DARK can't reach this at
  // all (they also aren't in the localStorage array deleteCustomTheme edits,
  // so even a direct call here would just no-op against them).
  function handleDelete(t: AppTheme) {
    deleteCustomTheme(t.name);
    setThemes((prev) => prev.filter((x) => x.name !== t.name));
    if (current.name === t.name) select(CREAM);
  }

  return (
    <div className="flex flex-col" style={{ gap: 24, maxWidth: 520 }}>
      <Section title="Theme">
        <div className="flex flex-wrap" style={{ gap: 12 }}>
          {themes.map((t) => {
            const active = t.name === current.name;
            const deletable = !isBuiltInThemeName(t.name);
            return (
              <div key={t.name} style={{ position: "relative" }}>
                <button
                  onClick={() => select(t)}
                  className="flex flex-col items-center"
                  style={{
                    gap: 8, padding: 12, borderRadius: 10, cursor: "pointer",
                    border: `2px solid ${active ? "var(--accent)" : "var(--border)"}`,
                    background: "var(--card-bg)",
                  }}
                >
                  <div
                    aria-hidden
                    style={{
                      width: 96, height: 60, borderRadius: 6, overflow: "hidden",
                      border: `1px solid ${t.border}`, background: t.mainBg,
                      display: "flex", flexDirection: "column",
                    }}
                  >
                    <div style={{ height: "40%", background: t.leftPanelBg }} />
                    <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <div style={{ width: 20, height: 20, borderRadius: "50%", background: t.accent }} />
                    </div>
                  </div>
                  <span style={{ color: active ? "var(--accent)" : "var(--text-primary)", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)" }}>
                    {t.name}
                  </span>
                </button>
                {deletable && (
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDelete(t); }}
                    title={`Delete "${t.name}"`}
                    className="flex items-center justify-center"
                    style={{
                      position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: "50%",
                      background: "var(--main-bg)", border: "1px solid var(--border)", color: "var(--text-secondary)",
                      cursor: "pointer", fontSize: 12, lineHeight: 1, padding: 0,
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="Theme builder">
        <div style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)", lineHeight: 1.5 }}>
          Change the colors, fonts and sizes of the app and see the result at once. Save it over a theme of your own, or as a new one that joins the cards above.
        </div>
        <button
          onClick={() => setBuilding((b) => !b)}
          style={{ alignSelf: "flex-start", background: "transparent", color: "var(--text-primary)", border: "1px solid var(--border)", borderRadius: 4, padding: "7px 16px", cursor: "pointer", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)" }}
        >
          {building ? "Close the builder" : "Customize this theme…"}
        </button>
        {building && <ThemeBuilderTab key={builderKey} onSaved={handleBuilderSaved} />}
      </Section>
    </div>
  );
}

// ── Theme Builder — ports theme_builder.py's live dial editor. That dialog
// exposed the old app's much more granular per-panel Theme dataclass (five
// separate panel-background colors, dynamic-accent/auto-background/
// auto-border toggles, etc.); this app's AppTheme is a single flatter
// palette, so the dials below cover every field AppTheme actually has
// instead — same "color swatch buttons + live apply, Save as Preset /
// Reset" interaction, just against this app's own theme shape. ──

// <input type="color"> requires strict "#rrggbb" — AppTheme mixes hex
// ("#9b1720") and "rgb(r,g,b)" strings (leftPanelBg/mainBg), so round-trip
// through whichever format the field already used (matches theme_builder.py's
// own _rgb_str_to_hex/_hex_to_rgb_str pair for the same reason).
function toHex(color: string): string {
  if (color.startsWith("#")) return color.length === 7 ? color : "#000000";
  const m = color.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if (!m) return "#000000";
  return "#" + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("");
}
function fromHex(hex: string, originalFormat: string): string {
  if (!originalFormat.startsWith("rgb(")) return hex;
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  return `rgb(${r},${g},${b})`;
}

// Backs ColorPickerPopover's saturation/value square + hue strip — the only
// place this app needs HSV at all, since <input type="color"> normally
// handles color-space conversion natively.
function hexToHsv(hex: string): [h: number, s: number, v: number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const byte = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, "0");
  return `#${byte(r)}${byte(g)}${byte(b)}`;
}

function BuilderRow({ label, labelWidth = 180, children }: { label: string; labelWidth?: number; children: React.ReactNode }) {
  return (
    <div className="flex items-center" style={{ gap: 12, padding: "6px 0" }}>
      <span style={{ width: labelWidth, flexShrink: 0, color: "var(--text-primary)", fontSize: "var(--fs-secondary)" }}>{label}</span>
      {children}
    </div>
  );
}

// Electron bundles Chromium, which exposes the real EyeDropper API — unlike
// the plain <input type="color"> below (a palette popup confined to the
// window), this opens an OS-level magnifier that can sample any pixel on the
// screen, including other applications' windows. Feature-detected since it's
// still a fairly recent Chromium addition; the button just doesn't render
// on a build old enough not to have it.
// Also hidden on native Wayland (electron/main/index.ts forces this backend
// under XDG_SESSION_TYPE=wayland) — Chromium's EyeDropper crashes the whole
// renderer there, a known gap in Ozone/Wayland's implementation. XWayland
// (Electron's default everywhere else on Linux) isn't affected.
const isWaylandLinux = platform.isWaylandLinux;
const hasEyeDropper = typeof window !== "undefined" && "EyeDropper" in window && !isWaylandLinux;

// Matches toHex/fromHex's own strict "#rrggbb" shape.
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

// Custom saturation/value square + hue strip + hex entry, portaled/centered
// the same way AddServerDialog is — stands in for the native color-chooser
// dialog on Wayland, where that dialog crashes the renderer outright (see
// isWaylandLinux above). Not a native dialog at all, so there's nothing here
// for that Ozone/Wayland gap to hit.
function ColorPickerPopover({ hex, onChange, onClose }: { hex: string; onChange: (hex: string) => void; onClose: () => void }) {
  const [h, s, v] = hexToHsv(hex);
  const [hexDraft, setHexDraft] = useState(hex);
  useEffect(() => setHexDraft(hex), [hex]);
  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);

  function dragSv(e: React.MouseEvent) {
    const el = svRef.current;
    if (!el) return;
    function update(clientX: number, clientY: number) {
      const rect = el!.getBoundingClientRect();
      const s2 = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const v2 = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
      onChange(hsvToHex(h, s2, v2));
    }
    update(e.clientX, e.clientY);
    function onMove(ev: MouseEvent) { update(ev.clientX, ev.clientY); }
    function onUp() { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function dragHue(e: React.MouseEvent) {
    const el = hueRef.current;
    if (!el) return;
    function update(clientX: number) {
      const rect = el!.getBoundingClientRect();
      const h2 = Math.max(0, Math.min(359.999, ((clientX - rect.left) / rect.width) * 360));
      onChange(hsvToHex(h2, s, v));
    }
    update(e.clientX);
    function onMove(ev: MouseEvent) { update(ev.clientX); }
    function onUp() { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function commitHexDraft() {
    const v2 = hexDraft.startsWith("#") ? hexDraft : `#${hexDraft}`;
    if (HEX_RE.test(v2)) onChange(v2);
    else setHexDraft(hex); // invalid — snap back to the last valid color
  }

  return createPortal(
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 2000, background: "color-mix(in srgb, black 40%, transparent)", display: "flex", alignItems: "center", justifyContent: "center" }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex flex-col"
        style={{ background: "var(--main-bg)", border: "1px solid var(--border)", borderRadius: 10, padding: 16, width: 220, gap: 12, boxShadow: "0 12px 32px color-mix(in srgb, black 30%, transparent)" }}
      >
        <div
          ref={svRef}
          onMouseDown={dragSv}
          style={{
            position: "relative", width: "100%", height: 140, borderRadius: 6, cursor: "crosshair",
            background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent), hsl(${h}, 100%, 50%)`,
          }}
        >
          <div style={{
            position: "absolute", left: `${s * 100}%`, top: `${(1 - v) * 100}%`,
            width: 12, height: 12, marginLeft: -6, marginTop: -6, borderRadius: "50%",
            border: "2px solid white", boxShadow: "0 0 0 1px rgba(0,0,0,0.5)", pointerEvents: "none",
          }} />
        </div>
        <div
          ref={hueRef}
          onMouseDown={dragHue}
          style={{
            position: "relative", width: "100%", height: 14, borderRadius: 7, cursor: "pointer",
            background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)",
          }}
        >
          <div style={{
            position: "absolute", left: `${(h / 360) * 100}%`, top: "50%",
            width: 14, height: 14, marginLeft: -7, marginTop: -7, borderRadius: "50%",
            border: "2px solid white", boxShadow: "0 0 0 1px rgba(0,0,0,0.5)", pointerEvents: "none", background: `hsl(${h}, 100%, 50%)`,
          }} />
        </div>
        <div className="flex items-center" style={{ gap: 8 }}>
          <div style={{ width: 28, height: 28, borderRadius: 4, border: "1px solid var(--border)", background: hex, flexShrink: 0 }} />
          <input
            value={hexDraft}
            onChange={(e) => setHexDraft(e.target.value)}
            onBlur={commitHexDraft}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            className="tabular-nums"
            style={{ flex: 1, background: "transparent", color: "var(--text-primary)", border: "1px solid var(--border)", borderRadius: 4, padding: "4px 6px", fontSize: "var(--fs-secondary)" }}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}

// Fullscreen "click a pixel anywhere on screen" picker for Wayland, backing
// electron/main/screenCapture.ts's one-still-frame-per-screen capture —
// stands in for Chromium's EyeDropper (also broken under native Wayland,
// same as the color-chooser dialog ColorPickerPopover replaces above). Not a
// live floating magnifier like the real EyeDropper — captures a still frame
// via the OS's screen-share portal first, then samples pixels from that.
function ScreenColorPickerOverlay({ onPick, onClose }: { onPick: (hex: string) => void; onClose: () => void }) {
  const [sources, setSources] = useState<{ id: string; name: string; dataUrl: string }[] | null>(null);
  const [selected, setSelected] = useState<{ id: string; name: string; dataUrl: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; hex: string } | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  // Drawn once per selected source (see handleImgLoad) at the image's real
  // pixel dimensions, so getImageData samples the actual captured pixel
  // regardless of how large the on-screen <img> is stretched/letterboxed to.
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.captureScreens()
      .then((s) => {
        if (cancelled) return;
        if (!s.length) { setError("No screen sources available."); return; }
        setSources(s);
        if (s.length === 1) setSelected(s[0]);
      })
      .catch(() => { if (!cancelled) setError("Screen capture was denied or failed."); });
    return () => { cancelled = true; };
  }, []);

  function handleImgLoad() {
    const img = imgRef.current;
    if (!img) return;
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.drawImage(img, 0, 0);
    canvasRef.current = canvas;
  }

  // Maps a mouse event to the captured image's pixel space, undoing
  // object-fit: contain's letterboxing (the <img> rarely matches the
  // canvas's aspect ratio exactly against the viewport).
  function samplePixel(e: React.MouseEvent): { x: number; y: number; hex: string } | null {
    const img = imgRef.current;
    const canvas = canvasRef.current;
    if (!img || !canvas) return null;
    const rect = img.getBoundingClientRect();
    const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
    const dispW = canvas.width * scale, dispH = canvas.height * scale;
    const offX = (rect.width - dispW) / 2, offY = (rect.height - dispH) / 2;
    const px = Math.floor((e.clientX - rect.left - offX) / scale);
    const py = Math.floor((e.clientY - rect.top - offY) / scale);
    if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return null;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const [r, g, b] = ctx.getImageData(px, py, 1, 1).data;
    return { x: e.clientX, y: e.clientY, hex: `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}` };
  }

  return createPortal(
    <div
      className="flex"
      tabIndex={-1}
      ref={(el) => el?.focus()}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      style={{ position: "fixed", inset: 0, zIndex: 3000, background: "black" }}
    >
      {error && (
        <div className="flex flex-col items-center justify-center" style={{ position: "absolute", inset: 0, gap: 12 }}>
          <p style={{ color: "white" }}>{error}</p>
          <button
            onClick={onClose}
            style={{ padding: "6px 14px", borderRadius: 6, border: "1px solid white", background: "none", color: "white", cursor: "pointer" }}
          >
            Close
          </button>
        </div>
      )}
      {!error && !sources && (
        <div className="flex items-center justify-center" style={{ position: "absolute", inset: 0, color: "white" }}>Capturing screen…</div>
      )}
      {!error && sources && !selected && (
        <div className="flex flex-col items-center justify-center" style={{ position: "absolute", inset: 0, gap: 16 }}>
          <p style={{ color: "white" }}>Choose a screen</p>
          <div className="flex" style={{ gap: 16 }}>
            {sources.map((s) => (
              <button
                key={s.id}
                onClick={() => setSelected(s)}
                style={{ border: "2px solid white", borderRadius: 8, padding: 4, background: "none", cursor: "pointer" }}
              >
                <img src={s.dataUrl} alt={s.name} style={{ maxWidth: 240, maxHeight: 160, display: "block" }} />
                <p style={{ color: "white", fontSize: 12, marginTop: 4 }}>{s.name}</p>
              </button>
            ))}
          </div>
        </div>
      )}
      {!error && selected && (
        <img
          ref={imgRef}
          src={selected.dataUrl}
          alt=""
          onLoad={handleImgLoad}
          onMouseMove={(e) => { const p = samplePixel(e); if (p) setHover(p); }}
          onClick={(e) => { const p = samplePixel(e); if (p) onPick(p.hex); }}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", cursor: "crosshair" }}
        />
      )}
      {hover && selected && (
        <div style={{
          position: "fixed", left: hover.x + 16, top: hover.y + 16, zIndex: 3001,
          display: "flex", alignItems: "center", gap: 6, padding: "4px 8px", borderRadius: 6,
          background: "rgba(0,0,0,0.8)", border: "1px solid white", pointerEvents: "none",
        }}>
          <div style={{ width: 14, height: 14, borderRadius: 3, background: hover.hex, border: "1px solid white" }} />
          <span style={{ color: "white", fontSize: 12, fontFamily: "monospace" }}>{hover.hex.toUpperCase()}</span>
        </div>
      )}
      <button
        onClick={onClose}
        title="Cancel"
        className="flex items-center justify-center"
        style={{ position: "absolute", top: 16, right: 16, zIndex: 3001, width: 32, height: 32, borderRadius: "50%", border: "1px solid white", background: "rgba(0,0,0,0.5)", color: "white", cursor: "pointer", fontSize: 16 }}
      >
        ×
      </button>
    </div>,
    document.body,
  );
}

function ColorDial({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const hex = toHex(value);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [screenPickerOpen, setScreenPickerOpen] = useState(false);

  async function pickFromScreen() {
    try {
      // @ts-expect-error — EyeDropper isn't in lib.dom.d.ts yet.
      const result = await new window.EyeDropper().open();
      if (result?.sRGBHex) onChange(fromHex(result.sRGBHex, value));
    } catch {
      // User pressed Escape / cancelled the pick — nothing to do.
    }
  }

  return (
    <div className="flex items-center" style={{ gap: 8 }}>
      {/* Chromium's native color-chooser dialog (what <input type="color">
          opens) crashes the whole renderer under native Wayland — not just
          the EyeDropper button above, the base swatch itself. There's no
          working native picker to fall back to there, so Wayland opens
          ColorPickerPopover (a custom SV-square + hue-strip picker, no
          native dialog involved) instead of ever invoking the real one. */}
      {isWaylandLinux ? (
        <button
          onClick={() => setPickerOpen(true)}
          title="Change color"
          style={{ width: 36, height: 28, padding: 0, border: "1px solid var(--border)", borderRadius: 4, background: hex, cursor: "pointer" }}
        />
      ) : (
        <input
          type="color"
          value={hex}
          onChange={(e) => onChange(fromHex(e.target.value, value))}
          style={{ width: 36, height: 28, padding: 0, border: "1px solid var(--border)", borderRadius: 4, background: "none", cursor: "pointer" }}
        />
      )}
      {isWaylandLinux && pickerOpen && (
        <ColorPickerPopover
          hex={hex}
          onChange={(v) => onChange(fromHex(v, value))}
          onClose={() => setPickerOpen(false)}
        />
      )}
      {/* Wayland gets the same 💧 affordance as everywhere else, just wired
          to ScreenColorPickerOverlay (capture-then-click) instead of the
          native EyeDropper (which crashes there — see hasEyeDropper above). */}
      {(hasEyeDropper || isWaylandLinux) && (
        <button
          onClick={() => { if (isWaylandLinux) setScreenPickerOpen(true); else pickFromScreen(); }}
          title="Pick color from screen"
          className="flex items-center justify-center"
          style={{ width: 28, height: 28, border: "1px solid var(--border)", borderRadius: 4, background: "none", cursor: "pointer", fontSize: 14 }}
          onMouseEnter={(e) => { e.currentTarget.style.background = "var(--hover-bg)"; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = "none"; }}
        >
          💧
        </button>
      )}
      {isWaylandLinux && screenPickerOpen && (
        <ScreenColorPickerOverlay
          onPick={(v) => { onChange(fromHex(v, value)); setScreenPickerOpen(false); }}
          onClose={() => setScreenPickerOpen(false)}
        />
      )}
      <span className="tabular-nums" style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)", width: 76 }}>{hex.toUpperCase()}</span>
    </div>
  );
}

// Only fonts actually bundled with the app (@font-face in index.css) —
// anything else (Arial, Segoe UI, etc.) would depend on what's installed on
// the user's OS and might not render the same, or at all, elsewhere.
const FONT_CHOICES = ["Inter Variable", "Noto Sans"];

// The stored fontFamily is the full CSS stack, not just the picked name — the
// other bundled font is always chained as fallback so a glyph/weight the
// primary can't cover still resolves to a bundled font, never the OS default.
function fontStackFor(primary: string): string {
  const rest = FONT_CHOICES.filter((f) => f !== primary);
  return [primary, ...rest].map((f) => `'${f}'`).join(", ");
}

// A stored fontFamily may be a bare name (older saved themes) or a full
// stack — either way, the picker's selected/highlighted entry is the first
// font named in it.
function primaryFontOf(fontFamily: string): string {
  return fontFamily.split(",")[0].trim().replace(/^['"]|['"]$/g, "");
}

// Dropdown-only — deliberately not a text input. A native <select> renders
// its popup via the OS/Chromium (same restyling problem <datalist> had), so
// this is our own themed button + absolute panel instead, matching the
// pattern already used for ContextMenu/SearchBox's scope dropdown.
function FontFamilyPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const primary = primaryFontOf(value);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div ref={containerRef} style={{ position: "relative", flex: 1 }}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center justify-between w-full"
        style={{ background: "transparent", color: "var(--text-primary)", border: "1px solid var(--border)", borderRadius: 4, padding: "4px 8px", fontSize: "var(--fs-secondary)", cursor: "pointer" }}
      >
        <span className="truncate">{primary}</span>
        <span style={{ opacity: 0.5, marginLeft: 8 }}>▾</span>
      </button>
      {open && (
        <div
          className="flex flex-col scroll-clean"
          style={{
            position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, zIndex: 50,
            maxHeight: 220, overflowY: "auto",
            background: "var(--main-bg)", border: "1px solid var(--border)", borderRadius: 6, padding: 4, gap: 1,
            boxShadow: "0 4px 16px color-mix(in srgb, var(--text-primary) 15%, transparent)",
          }}
        >
          {FONT_CHOICES.map((f) => (
            <button
              key={f}
              onClick={() => { onChange(fontStackFor(f)); setOpen(false); }}
              className="w-full text-left truncate shrink-0"
              style={{
                padding: "6px 8px", borderRadius: 4, border: "none", cursor: "pointer",
                background: f === primary ? "var(--hover-bg)" : "transparent",
                color: f === primary ? "var(--accent)" : "var(--text-primary)",
                fontSize: "var(--fs-secondary)", fontWeight: f === primary ? "var(--fw-emphasis)" : "var(--fw-secondary)",
                lineHeight: 1.4, boxSizing: "border-box",
              }}
              onMouseEnter={(e) => { if (f !== primary) e.currentTarget.style.background = "var(--hover-bg)"; }}
              onMouseLeave={(e) => { if (f !== primary) e.currentTarget.style.background = "transparent"; }}
            >
              {f}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function NumberDial({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <input
      type="number"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Math.max(min, Math.min(max, Number(e.target.value) || min)))}
      style={{ width: 70, background: "transparent", color: "var(--text-primary)", border: "1px solid var(--border)", borderRadius: 4, padding: "4px 8px", fontSize: "var(--fs-secondary)" }}
    />
  );
}

// Font weight is a continuous 100–900 dial (matches Inter Variable's own
// weight axis, see index.css's @font-face `font-weight: 100 900`) rather
// than a fixed Regular/Bold/Italic choice — the variable font can render any
// value on that axis, not just the two endpoints.
function WeightDial({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <input
      type="number"
      min={100}
      max={900}
      step={100}
      value={value}
      onChange={(e) => onChange(Math.max(100, Math.min(900, Number(e.target.value) || 400)))}
      title="Font weight (100–900)"
      style={{ width: 60, background: "transparent", color: "var(--text-primary)", border: "1px solid var(--border)", borderRadius: 4, padding: "4px 8px", fontSize: "var(--fs-secondary)" }}
    />
  );
}

function ThemeBuilderTab({ onSaved }: { onSaved?: (t: AppTheme) => void }) {
  const [draft, setDraft] = useState<AppTheme>(loadSavedTheme);
  const [savePromptOpen, setSavePromptOpen] = useState(false);
  const baselineRef = useRef<AppTheme>(draft);

  // Live-apply on every dial change — same 80ms-debounced "apply as you
  // drag" feel as theme_builder.py's _apply_live/_live_timer, minus the
  // debounce itself since setting a handful of CSS custom properties is
  // cheap enough to just do synchronously on every change here.
  useEffect(() => { applyTheme(draft); }, [draft]);

  // Leaving this tab without saving reverts the live preview back to
  // whatever's actually persisted — otherwise idle dial-twiddling would
  // leak into the rest of the app until the next explicit theme change.
  useEffect(() => () => { applyTheme(loadSavedTheme()); }, []);

  function set<K extends keyof AppTheme>(key: K, value: AppTheme[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  function handleReset() {
    setDraft(baselineRef.current);
  }

  function handleSave(name: string) {
    const named: AppTheme = { ...draft, name };
    saveCustomTheme(named);
    saveTheme(named);
    setDraft(named);
    baselineRef.current = named;
    setSavePromptOpen(false);
    onSaved?.(named);
  }

  return (
    <div className="flex flex-col" style={{ gap: 24, maxWidth: 520, paddingTop: 8 }}>
      <Section title="Accent">
        <BuilderRow label="Accent Color">
          <ColorDial value={draft.accent} onChange={(v) => set("accent", v)} />
        </BuilderRow>
      </Section>

      <Section title="Backgrounds">
        <div className="flex" style={{ gap: 16 }}>
          <BuilderRow label="Left Panel" labelWidth={90}><ColorDial value={draft.leftPanelBg} onChange={(v) => set("leftPanelBg", v)} /></BuilderRow>
          <BuilderRow label="Right Panel" labelWidth={90}><ColorDial value={draft.rightPanelBg} onChange={(v) => set("rightPanelBg", v)} /></BuilderRow>
        </div>
        <div className="flex" style={{ gap: 16 }}>
          <BuilderRow label="Footer" labelWidth={90}><ColorDial value={draft.footerBg} onChange={(v) => set("footerBg", v)} /></BuilderRow>
          <BuilderRow label="Header" labelWidth={90}><ColorDial value={draft.headerBg} onChange={(v) => set("headerBg", v)} /></BuilderRow>
        </div>
        <BuilderRow label="Main Background"><ColorDial value={draft.mainBg} onChange={(v) => set("mainBg", v)} /></BuilderRow>
        <BuilderRow label="Card Background"><ColorDial value={draft.cardBg} onChange={(v) => set("cardBg", v)} /></BuilderRow>
        <BuilderRow label="Grid Card Text Background"><ColorDial value={draft.gridCardTextBg} onChange={(v) => set("gridCardTextBg", v)} /></BuilderRow>
        <BuilderRow label="Skeleton / Placeholders"><ColorDial value={draft.skeleton} onChange={(v) => set("skeleton", v)} /></BuilderRow>
      </Section>

      <Section title="Typography">
        <BuilderRow label="Font Family">
          <FontFamilyPicker value={draft.fontFamily} onChange={(v) => set("fontFamily", v)} />
        </BuilderRow>
        <BuilderRow label="Primary Text Color"><ColorDial value={draft.textPrimary} onChange={(v) => set("textPrimary", v)} /></BuilderRow>
        <BuilderRow label="Secondary Text Color"><ColorDial value={draft.textSecondary} onChange={(v) => set("textSecondary", v)} /></BuilderRow>
        <BuilderRow label="Small Font Size">
          <NumberDial value={draft.fontSizeSmall} min={8} max={24} onChange={(v) => set("fontSizeSmall", v)} />
          <WeightDial value={draft.fontWeightSmall} onChange={(v) => set("fontWeightSmall", v)} />
        </BuilderRow>
        <BuilderRow label="Secondary Font Size">
          <NumberDial value={draft.fontSizeSecondary} min={8} max={24} onChange={(v) => set("fontSizeSecondary", v)} />
          <WeightDial value={draft.fontWeightSecondary} onChange={(v) => set("fontWeightSecondary", v)} />
        </BuilderRow>
        <BuilderRow label="Primary Font Size">
          <NumberDial value={draft.fontSizePrimary} min={8} max={28} onChange={(v) => set("fontSizePrimary", v)} />
          <WeightDial value={draft.fontWeightPrimary} onChange={(v) => set("fontWeightPrimary", v)} />
        </BuilderRow>
        <BuilderRow label="Heading Font Size">
          <NumberDial value={draft.fontSizeHeading} min={10} max={32} onChange={(v) => set("fontSizeHeading", v)} />
          <WeightDial value={draft.fontWeightHeading} onChange={(v) => set("fontWeightHeading", v)} />
        </BuilderRow>
        <BuilderRow label="Title Font Size">
          <NumberDial value={draft.fontSizeTitle} min={12} max={40} onChange={(v) => set("fontSizeTitle", v)} />
          <WeightDial value={draft.fontWeightTitle} onChange={(v) => set("fontWeightTitle", v)} />
        </BuilderRow>
        <BuilderRow label="Hero Font Size">
          <NumberDial value={draft.fontSizeHero} min={14} max={48} onChange={(v) => set("fontSizeHero", v)} />
          <WeightDial value={draft.fontWeightHero} onChange={(v) => set("fontWeightHero", v)} />
        </BuilderRow>
        <BuilderRow label="Emphasis Weight">
          {/* Not tied to a size — used wherever text is meant to stand out
              regardless of its tier (track titles, active/current-track
              rows, button labels), so it needs its own control rather than
              living next to one particular size row. */}
          <WeightDial value={draft.fontWeightEmphasis} onChange={(v) => set("fontWeightEmphasis", v)} />
        </BuilderRow>
      </Section>

      <Section title="Border & Hover">
        <BuilderRow label="Border Color"><ColorDial value={draft.border} onChange={(v) => set("border", v)} /></BuilderRow>
        <BuilderRow label="Hover Color"><ColorDial value={draft.hoverBg} onChange={(v) => set("hoverBg", v)} /></BuilderRow>
        <BuilderRow label="Error Color"><ColorDial value={draft.error} onChange={(v) => set("error", v)} /></BuilderRow>
      </Section>

      <Section title="Window">
        <BuilderRow label="System Titlebar">
          <div className="flex" style={{ gap: 6 }}>
            {([["Light", false], ["Dark", true]] as const).map(([label, isDark]) => (
              <button
                key={label}
                onClick={() => set("titleBarDark", isDark)}
                style={{
                  padding: "6px 14px", borderRadius: 4, cursor: "pointer", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)",
                  border: `1px solid ${draft.titleBarDark === isDark ? "var(--accent)" : "var(--border)"}`,
                  color: draft.titleBarDark === isDark ? "var(--accent)" : "var(--text-secondary)",
                  background: "transparent",
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </BuilderRow>
      </Section>

      <div className="flex items-center" style={{ gap: 8, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
        <button
          onClick={() => handleSave(draft.name)}
          disabled={isBuiltInThemeName(draft.name)}
          title={isBuiltInThemeName(draft.name) ? `"${draft.name}" is a built-in theme and can't be overwritten — use Save as Preset` : `Overwrite "${draft.name}"`}
          style={{
            background: "transparent", border: "1px solid var(--border)", borderRadius: 4, padding: "7px 16px",
            fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)",
            color: isBuiltInThemeName(draft.name) ? "var(--text-secondary)" : "var(--text-primary)",
            opacity: isBuiltInThemeName(draft.name) ? 0.4 : 1,
            cursor: isBuiltInThemeName(draft.name) ? "default" : "pointer",
          }}
        >
          Save
        </button>
        <button
          onClick={() => setSavePromptOpen(true)}
          style={{ background: "transparent", color: "var(--text-primary)", border: "1px solid var(--border)", borderRadius: 4, padding: "7px 16px", cursor: "pointer", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)" }}
        >
          Save as Preset
        </button>
        <button
          onClick={handleReset}
          style={{ background: "transparent", color: "var(--text-secondary)", border: "1px solid var(--border)", borderRadius: 4, padding: "7px 16px", cursor: "pointer", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)" }}
        >
          Reset
        </button>
      </div>

      {savePromptOpen && (
        <PromptDialog
          title="Save as Preset"
          placeholder="Theme name"
          confirmLabel="Save"
          onSubmit={handleSave}
          onCancel={() => setSavePromptOpen(false)}
          validate={(name) => isBuiltInThemeName(name) ? "That name is reserved for a built-in theme." : null}
        />
      )}
    </div>
  );
}

// Rebindable global shortcuts — ports the old app's SettingsWindow hotkey
// list (backed by components/hotkeys.py's HotkeyManager) to this app's
// GlobalHotkeys.tsx listener. Click "Record", press the new key combo, and
// it's saved + live immediately (HOTKEYS_CHANGED_EVENT); "Reset" restores
// that one row's default, "Reset All" restores everything.
function HotkeyRow({
  label, binding, recording, onStartRecord, onReset, isDefault,
}: {
  label: string; binding: string; recording: boolean; onStartRecord: () => void; onReset: () => void; isDefault: boolean;
}) {
  return (
    <div className="flex items-center" style={{ gap: 12, padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
      <span style={{ flex: 1, color: "var(--text-primary)", fontSize: "var(--fs-secondary)" }}>{label}</span>
      <button
        onClick={onStartRecord}
        style={{
          minWidth: 140, textAlign: "center", padding: "5px 10px", borderRadius: 4, cursor: "pointer",
          background: recording ? "color-mix(in srgb, var(--accent) 20%, transparent)" : "var(--card-bg)",
          border: `1px solid ${recording ? "var(--accent)" : "var(--border)"}`,
          color: recording ? "var(--accent)" : "var(--text-primary)",
          fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)",
        }}
      >
        {recording ? "Press a key…" : binding}
      </button>
      <button
        onClick={onReset}
        disabled={isDefault}
        title="Reset to default"
        style={{
          background: "transparent", border: "none", cursor: isDefault ? "default" : "pointer",
          color: "var(--text-secondary)", opacity: isDefault ? 0.3 : 1, fontSize: "var(--fs-secondary)",
        }}
      >
        Reset
      </button>
    </div>
  );
}

function HotkeysTab() {
  const [bindings, setBindings] = useState<Record<string, string>>(loadHotkeyBindings);
  const [recordingId, setRecordingId] = useState<string | null>(null);

  useEffect(() => {
    if (!recordingId) return;
    function onKeyDown(e: KeyboardEvent) {
      e.preventDefault();
      if (e.key === "Escape") { setRecordingId(null); return; }
      const combo = bindingFromEvent(e);
      if (!combo) return; // still just a modifier held down — wait for the real key
      setBindings((prev) => {
        const next = { ...prev, [recordingId!]: combo };
        saveHotkeyBindings(next);
        return next;
      });
      setRecordingId(null);
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingId]);

  function resetOne(id: string) {
    const def = DEFAULT_HOTKEYS.find((h) => h.id === id)!.default;
    setBindings((prev) => {
      const next = { ...prev, [id]: def };
      saveHotkeyBindings(next);
      return next;
    });
  }

  function resetAll() {
    const next: Record<string, string> = {};
    for (const h of DEFAULT_HOTKEYS) next[h.id] = h.default;
    setBindings(next);
    saveHotkeyBindings(next);
  }

  return (
    <div className="flex flex-col" style={{ gap: 16, maxWidth: 520 }}>
      <Section title="Global Shortcuts">
        <div>
          {DEFAULT_HOTKEYS.map((h) => (
            <HotkeyRow
              key={h.id}
              label={h.label}
              binding={bindings[h.id] ?? h.default}
              recording={recordingId === h.id}
              onStartRecord={() => setRecordingId(h.id)}
              onReset={() => resetOne(h.id)}
              isDefault={(bindings[h.id] ?? h.default) === h.default}
            />
          ))}
        </div>
        <button
          onClick={resetAll}
          style={{
            alignSelf: "flex-start", marginTop: 8, background: "transparent", color: "var(--text-secondary)",
            border: "1px solid var(--border)", borderRadius: 4, padding: "7px 16px", cursor: "pointer",
            fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)",
          }}
        >
          Reset All
        </button>
      </Section>
    </div>
  );
}

export function Settings() {
  const [tab, setTab] = useState<SettingsTab>("system");
  const scrollRef = useRef<HTMLDivElement>(null);
  const syncOnline = useSync((s) => s.status === "online");

  // Cross-tab "jump straight to this sub-tab" intent — set by the left
  // panel logo menu's "Manage Servers" entry (LeftPanel.tsx). Keyed off the
  // whole nav entry, same one-shot-consumption pattern as Tracks.tsx's
  // trackQuery/Albums.tsx's albumQuery.
  const navEntry = useStore((s) => s.navHistory[s.navPos]);
  useEffect(() => {
    if (!navEntry?.settingsTab) return;
    if (TABS.some((t) => t.id === navEntry.settingsTab)) setTab(navEntry.settingsTab as SettingsTab);
  }, [navEntry]);

  return (
    <div className="h-full flex flex-col page-fade-in">
      <div className="flex items-center shrink-0 px-6" style={{ height: 58, borderBottom: "1px solid var(--border)" }}>
        <h2 style={{ color: "var(--text-primary)", fontSize: "var(--fs-heading)", fontWeight: "var(--fw-emphasis)" }}>Settings</h2>
      </div>
      <div className="flex flex-1" style={{ minHeight: 0 }}>
        <div className="flex flex-col shrink-0" style={{ width: 200, padding: 16, gap: 4, borderRight: "1px solid var(--border)" }}>
          {TABS.map((t) => (
            <SideTabButton
              key={t.id} label={t.label} active={tab === t.id} onClick={() => setTab(t.id)}
              disabledReason={t.id === "quickconnect" && !syncOnline ? NEEDS_SYNC : undefined}
            />
          ))}
        </div>
        <div className="flex-1" style={{ position: "relative", minHeight: 0 }}>
          <div ref={scrollRef} className="h-full overflow-y-auto scroll-clean" style={{ padding: 28 }}>
            {tab === "system" && <SystemTab />}
            {tab === "downloads" && <DownloadsTab />}
            {tab === "playback" && <PlaybackTab />}
            {tab === "integrations" && <IntegrationsTab />}
            {tab === "sync" && <SyncServerTab />}
            {tab === "quickconnect" && (
              <div style={{ maxWidth: 480 }}>
                {syncOnline ? <QuickConnectSection standalone /> : <div style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)" }}>{NEEDS_SYNC}</div>}
              </div>
            )}
            {tab === "appearance" && <AppearanceTab />}
            {tab === "themes" && <ThemesTab />}
            {tab === "servers" && <ServersTab />}
            {tab === "users" && <UsersTab />}
            {tab === "plugins" && <PluginsTab />}
            {tab === "hotkeys" && <HotkeysTab />}
          </div>
          <ScrollThumb scrollRef={scrollRef} />
        </div>
      </div>
    </div>
  );
}
