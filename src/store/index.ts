import { create } from "zustand";
import { api, AudioEventPayload, Track, Album, Playlist, ServerProfile, CastDevice, CastPush } from "../lib/api";
import { routePlay, routeNext, routeEnd } from "../lib/target";
import type { QueueTab } from "../components/QueueBottomTabs";
import { queryClient } from "../lib/queryClient";
import { listenBrainz } from "../lib/listenbrainz";
import { measureCastDelay } from "../lib/castCalibration";
import { platform } from "../platform";

export type Tab =
  | "home" | "nowPlaying" | "albums" | "artists" | "tracks" | "playlists" | "starred" | "downloads"
  | "mixBuilder" | "visualizer" | "settings";

export type NavEntry = {
  tab: Tab; album?: Album; artistId?: string; artistQuery?: string; playlist?: Playlist;
  /** With artistId: the artist's "All songs" list instead of the artist page. */
  allSongs?: boolean;
  /** Open Home showing this daily mix's tracklist (ForYou.tsx's MixDetail) —
   *  same pattern as `album`/`playlist` above, so the global back/forward
   *  buttons traverse in/out of a mix like any other detail view. */
  mix?: import("../screens/ForYou").Mix;
  /** Cross-tab "open Tracks pre-filtered to this value" intent — set by a
   *  genre/year cell click elsewhere (e.g. a playlist's tracklist) and
   *  consumed once by Tracks.tsx on mount, the same way artistQuery is
   *  consumed once by Artists.tsx. */
  trackFilter?: { col: string; value: string };
  /** Cross-tab "open Tracks/Albums pre-filled with this free-text search"
   *  intent — set by Spotlight's "Show all N results" links (SpotlightSearch.tsx).
   *  Unlike trackFilter/artistQuery, consumers key their effect off the whole
   *  nav entry object (not just this string), so re-searching the exact same
   *  text from Spotlight a second time still re-applies it. */
  trackQuery?: string;
  /** Narrows trackQuery to a single field, same as Tracks.tsx's own search-
   *  scope dropdown — set by Spotlight so its per-category "Show all" link
   *  doesn't widen back out to a loose all-field match. */
  trackQueryScope?: "title" | "artist" | "album";
  albumQuery?: string;
  /** Narrows albumQuery to album name only (not also artist) — same reason
   *  as trackQueryScope above. */
  albumQueryNameOnly?: boolean;
  /** Cross-tab "open Settings directly on this sub-tab" intent — set by the
   *  left panel logo menu's "Manage Servers" entry, consumed once by
   *  Settings.tsx on mount the same way trackQuery/albumQuery are. */
  settingsTab?: string;
};

interface AppStore {
  // connection
  connected: boolean;
  /** Opened without the server (it could not be reached) with downloads on this computer: only they play. */
  offline: boolean;
  offlineReason: "signin" | "backend" | "network";
  /** While offline: asks the server again, and goes back online without a reload (the music plays on). */
  retryOnline: () => Promise<boolean>;
  serverUrl: string;
  username: string;
  connect: (url: string, user: string, pass: string, remember: boolean) => Promise<void>;
  logout: () => Promise<void>;

  // Settings > Playback's "Scrobble" toggle — see the `scrobble()` module
  // function below for the actual gating; this is just the persisted flag.
  scrobbleEnabled: boolean;
  setScrobbleEnabled: (v: boolean) => void;

  // Settings > Playback's "Detect BPM" toggle — see loadBpmDetectionEnabled
  // below for exactly what this does and doesn't gate.
  bpmDetectionEnabled: boolean;
  setBpmDetectionEnabled: (v: boolean) => void;

  // Settings > Integrations' "Lyrics" section — one toggle per external
  // lookup LyricsPanel.tsx's autoFetch() falls back to (see
  // loadLyricsSourceEnabled below). The server (Navidrome/OpenSubsonic) and
  // local disk cache aren't gated here — those aren't third-party services,
  // same reasoning IntegrationsTab's own doc comment gives for what belongs
  // in this tab at all.
  lyricsLrclibEnabled: boolean;
  setLyricsLrclibEnabled: (v: boolean) => void;
  lyricsNeteaseEnabled: boolean;
  setLyricsNeteaseEnabled: (v: boolean) => void;
  lyricsSimpmusicEnabled: boolean;
  setLyricsSimpmusicEnabled: (v: boolean) => void;

  // Client-side Last.fm integration (Settings > Integrations) — connecting
  // is a one-time browser-approval handshake (see LastFmSection in
  // Settings.tsx). Scoped **per Navidrome server profile**, not global to
  // the app install — a household sharing one install across several
  // Navidrome logins gets one independent Last.fm account per profile.
  // `lastfmConnected`/`lastfmConnectedUsername`/`lastFmEnabled`/
  // `lastfmScrobbleEnabled` all mirror main-process state keyed by
  // `activeServerId` (the session key itself never reaches the renderer;
  // see electron/main/lastfmSession.ts) — (re)hydrated in tryAutoConnect,
  // connect, and switchServer below, whenever the active profile changes.
  lastfmConnected: boolean;
  lastfmConnectedUsername: string | null;
  /** Sets connection + both toggle fields at once, from whatever
   *  electron/main/lastfmSession.ts reports for the current profile —
   *  `null` (disconnected) clears the toggles too, since they're
   *  meaningless without an account behind them. */
  setLastfmConnection: (conn: { username: string; historyEnabled: boolean; scrobbleEnabled: boolean } | null) => void;
  // Last.fm's own API key isn't a secret (sent in the clear on every
  // request) — hydrated alongside the connection state above, used by
  // LeftPanel.tsx's "Recently Played" list, which only needs a public
  // key + a username, no session/signing.
  lastfmPublicApiKey: string;

  /** Left panel's "Recently Played" list (Settings > Integrations >
   *  Last.fm's "Recently Played" toggle) — only togglable once connected;
   *  reads `lastfmConnectedUsername`'s history via Last.fm's public API. */
  lastFmEnabled: boolean;
  setLastFmEnabled: (v: boolean) => void;
  /** Secondary, purely-visual switch (Settings > Appearance > Left Panel's
   *  "Show Recently Played") — hiding the list this way doesn't touch
   *  `lastFmEnabled`, but it has no effect (and the toggle renders disabled)
   *  while `lastFmEnabled` itself is off, since there's nothing to show
   *  either way in that case. Deliberately still a plain global localStorage
   *  flag, not per-server like the fields above — purely visual, no account
   *  behind it, no reason to reset when switching profiles. */
  lastFmSidebarVisible: boolean;
  setLastFmSidebarVisible: (v: boolean) => void;

  /** Settings > Appearance > Left Panel's "Show Playlists" toggle — same
   *  purely-visual, no-account, global (not per-server) flag as
   *  lastFmSidebarVisible above, just with no connection gate since
   *  playlists need nothing beyond the active server itself. */
  leftPanelPlaylistsVisible: boolean;
  setLeftPanelPlaylistsVisible: (v: boolean) => void;

  /** Settings > Appearance > Home Tab's "Show Daily Mix" toggle — same
   *  purely-visual, no-account, global (not per-server) flag as the two
   *  above. Home.tsx filters the "foryou" row out entirely (rather than
   *  rendering it hidden) when this is off, so ForYouRow never mounts and
   *  its mix-building fetches never fire. */
  homeDailyMixVisible: boolean;
  setHomeDailyMixVisible: (v: boolean) => void;

  // "Scrobble to Last.fm" (Settings > Integrations) — independent of both
  // the read-only fields above and the Navidrome-relayed `scrobble` module
  // function further down; also only togglable once connected.
  lastfmScrobbleEnabled: boolean;
  setLastfmScrobbleEnabled: (v: boolean) => void;

  // ListenBrainz (Settings > Integrations) — the key-less alternative to Last.fm, kept on the sync
  // server per user (src/lib/listenbrainz.ts). Works alongside Last.fm; "Recently Played" reads
  // ListenBrainz when its history is on, Last.fm otherwise.
  lbConnected: boolean;
  lbUsername: string | null;
  lbHistoryEnabled: boolean;
  lbScrobbleEnabled: boolean;
  setListenBrainzConnection: (conn: { username: string; historyEnabled: boolean; scrobbleEnabled: boolean } | null) => void;
  setLbHistoryEnabled: (v: boolean) => void;
  setLbScrobbleEnabled: (v: boolean) => void;

  // multi-server (Settings > Servers) — `servers` never carries passwords,
  // those stay main-process-side (electron/main/credentials.ts) and are only
  // ever referenced by profile id.
  servers: ServerProfile[];
  activeServerId: string | null;
  loadServers: () => Promise<void>;
  /** Tests + persists a new profile without touching the live connection —
   *  doesn't switch to it, just adds it to the list (mirrors "Add Server"
   *  saving without an implicit "Use"). Throws on a failed connection test. */
  addServer: (name: string, url: string, username: string, password: string) => Promise<void>;
  /** Switches the live connection to an already-saved profile: reconnects,
   *  clears the queue + every cached query (stale data from the old server
   *  shouldn't linger), and restores/seeds that server's own session. */
  switchServer: (id: string) => Promise<void>;
  removeServer: (id: string) => Promise<void>;
  /** Persist which libraries (music folders) a saved server browses —
   *  empty = all libraries. Changing it on the active server flushes every
   *  cached query so the whole app refetches within the new selection. */
  setServerLibrary: (id: string, folderIds: string[], folderNames: string[]) => Promise<void>;

  // cover URL — synchronous, no IPC, computed once at connect
  coverUrl: (coverId: string | null, size?: number) => string;

  // On-device BPM detection results (native/audio-engine's QM-DSP analyzer),
  // keyed by track id — shared across the whole app (footer, TrackTable,
  // TrackInfoDialog) so a track detected once from the footer immediately
  // shows its real BPM everywhere else too, instead of just the ID3 tag.
  // Preloaded in full from disk at connect time; detection itself only ever
  // runs for the currently-playing track (see PlayerBar.tsx) — browsing a
  // list never triggers new analysis.
  bpmCache: Record<string, number>;
  setBpm: (trackId: string, bpm: number) => void;
  loadBpmCache: () => Promise<void>;

  // navigation + back/forward history
  activeTab: Tab;
  navHistory: NavEntry[];
  navPos: number;
  setTab: (tab: Tab) => void;
  pushNav: (extra?: Omit<NavEntry, "tab">) => void;
  navigateTo: (entry: NavEntry) => void;
  navBack: () => void;
  navFwd: () => void;

  // queue panel's bottom tab (Queue/Lyrics/Info) — promoted from local
  // component state so the Now Playing tab's "Lyrics" button can switch to
  // it, matching the old app's lyricsRequested signal (now_playing_info.py)
  queuePanelTab: QueueTab;
  setQueuePanelTab: (tab: QueueTab) => void;

  // "Start a Mix from this" (track menu): the Mix Builder tab picks the request up once (by its `n`) and
  // starts from that artist or genre. A counter, not a flag, so asking for the same artist twice still counts.
  mixRequest: { n: number; kind: "artist" | "genre"; value: string; id?: string } | null;
  startMixFrom: (seed: { kind: "artist" | "genre"; value: string; id?: string }) => void;

  // Spotlight search overlay (components/SpotlightSearch.tsx) — ports the
  // old app's SpotlightSearch/show_search: summoned by Ctrl+F or by typing
  // any plain printable character while nothing else has focus (see
  // GlobalHotkeys.tsx), `spotlightInitial` is that first typed character so
  // it's seeded into the input instead of being lost.
  spotlightOpen: boolean;
  spotlightInitial: string;
  openSpotlight: (initialChar?: string) => void;
  closeSpotlight: () => void;

  // Share dialog (components/ShareDialog.tsx) — every "Share" context-menu
  // entry and the album header's share button open this instead of creating
  // the share directly, so expiry/download options can be picked first.
  shareTarget: { id: string; type: "song" | "album" | "playlist"; name: string } | null;
  openShareDialog: (target: { id: string; type: "song" | "album" | "playlist"; name: string }) => void;
  closeShareDialog: () => void;

  // left-panel art expand/collapse — mirrors the footer's small thumbnail
  // shrinking to 0 in lockstep (both driven by this one flag), matching the
  // old app's window._toggle_sidebar_art
  sidebarArtExpanded: boolean;
  toggleSidebarArt: () => void;

  // player — playback itself lives entirely in the native gapless audio
  // engine (electron/main/audioEngine.ts); this state mirrors what it
  // reports via the onAudioEvent push channel (see handleAudioEvent below).
  queue: Track[];
  currentIndex: number;
  playing: boolean;
  shuffle: boolean;
  repeat: boolean;
  volume: number;
  currentTime: number;
  /** Unfloored `currentTime`, plus the `performance.now()` it was received
   *  at — lets high-frequency consumers (lyric sync) interpolate a smooth
   *  position between the native engine's throttled (~1.5s) progress ticks,
   *  instead of visibly lagging behind the audio. Mirrors the old app's QML
   *  positionClock, which extrapolated between its own decoder polls. */
  currentTimeRaw: number;
  currentTimeAnchorMs: number;
  duration: number;
  /** Gapless bookkeeping — the track (and its queue index at commit time)
   *  chosen when chain-preload fired ~30s before the current track's end.
   *  `track_switched` applies this exact committed choice rather than
   *  re-picking (shuffle/repeat pick fresh each time computeNextTrack runs,
   *  so re-picking at switch time could land on a different track than the
   *  one the native engine actually chained). */
  _committedNext: Track | null;
  _committedNextIndex: number | null;
  /** Track id chain-preload has already fired for, so the progress handler
   *  only fires it once per track rather than on every tick inside the 30s
   *  window. */
  _chainedForTrackId: string | null;
  /** True once stop() has torn down the native sink entirely (as opposed to
   *  merely pausing it) — playPause() needs this to know a plain resume()
   *  call would be a no-op and it must restart playback via playTrack instead. */
  _stopped: boolean;

  /** With another device as the target a UI call is sent there; `local` is for the player's own steps. */
  playTrack: (track: Track, queue?: Track[], opts?: { local?: boolean }) => void;
  playPause: () => void;
  stop: () => void;
  next: () => void;
  prev: () => void;
  setCurrentTime: (secs: number) => void;
  setVolume: (v: number) => void;
  /** Playback speed on this device (1 = normal), 0.5 to 2. Kept across restarts. */
  playbackSpeed: number;
  setPlaybackSpeed: (v: number) => void;

  // 10-band EQ + preamp (native engine's EqSource, PlayerBar's EqualizerPopup)
  // — persisted in localStorage and pushed to the engine on every change and
  // once at boot.
  eqEnabled: boolean;
  eqPreampDb: number;
  eqBandsDb: number[];
  setEqEnabled: (on: boolean) => void;
  setEqPreamp: (db: number) => void;
  setEqBand: (index: number, db: number) => void;
  resetEq: () => void;
  toggleShuffle: () => void;
  toggleRepeat: () => void;
  clearQueue: () => void;

  // context-menu queue actions
  addTrackNext: (track: Track) => void;
  addTrackToQueue: (track: Track) => void;
  appendToQueue: (tracks: Track[]) => void;
  startRadio: (track: Track) => Promise<void>;
  /** Drag-reorder in the queue panel — moves the track with id `fromId` to
   *  land at `toIndex` (an insertion index into the *original*, pre-removal
   *  array — 0..queue.length, where queue.length means "at the very end").
   *  Re-syncs currentIndex by identity (finds the currently-playing track's
   *  new position) rather than index arithmetic, so it's correct regardless
   *  of drag direction. */
  reorderQueue: (fromId: string, toIndex: number) => void;
  /** True while startRadio's background similar/top-songs fetch is in flight — drives the
   *  queue panel's loading spinner (matches the old app's QueuePanel.set_radio_loading). */
  radioLoading: boolean;
  /** "Remove from Queue" — matches window.py's _queue_remove_at: re-syncs
   *  currentIndex by identity after the removal (correct even if tracks
   *  before the current one get removed), and if the removed track *was* the
   *  currently-playing one, stops playback entirely rather than picking
   *  a new current index. */
  removeFromQueue: (id: string) => void;

  // session persistence (queue/current track/position survive a restart) —
  // matches the old app's save_playlist/load_playlist (closeEvent-triggered)
  persistSession: () => void;
  restoreSession: () => Promise<void>;
  loadRandomTrack: () => Promise<void>;

  // server-side queue sync (QueuePanel's upload/download icons) — distinct
  // from the local-only persistSession/restoreSession above: this round-trips
  // through the Subsonic server (savePlayQueue/getPlayQueue) so the queue can
  // be picked up from a different device/session, not just this app restarting.
  /** True while either save or restore is in flight — disables both icons so
   *  a save and a restore can't race each other over `queue`/`currentIndex`. */
  queueSyncBusy: boolean;
  saveQueueToServer: () => Promise<void>;
  restoreQueueFromServer: () => Promise<void>;

  // Casting (Chromecast/DLNA, PlayerBar's cast button + CastPicker.tsx) —
  // "send a URL, the receiver plays it" model (electron/main/castManager.ts).
  // Local playback keeps running unchanged while connected — this is a
  // second, independent output alongside it, not a takeover (matches the old
  // app's own parallel-pipelines design). While castConnected, playTrack/
  // playPause/stop/setCurrentTime additionally relay to the receiver on top
  // of their normal local-engine call; volume stays fully independent per
  // output (see castVolume/setCastVolume below) since "This device" and each
  // cast device get their own slider in CastPicker, same as the old app.
  castDevices: CastDevice[];
  /** True while castManager.ts's background rescan is in flight — lets
   *  CastPicker.tsx show "Scanning…"/"Refreshing…" instead of leaving an
   *  empty or stale-looking list with no feedback. */
  castScanning: boolean;
  castConnecting: boolean;
  /** Set when connectCast's api.castConnect() rejects (e.g. the device is
   *  unreachable) — cleared at the start of the next attempt. Surfaced in
   *  CastPicker.tsx so a failure is visible instead of silently doing
   *  nothing, which otherwise reads as "the app didn't hear my click". */
  castConnectError: string | null;
  /** AirPlay device that is waiting for a PIN (shown on its screen) — set when
   *  connectCast fails with PIN_REQUIRED/PIN_WRONG so CastPicker.tsx shows an
   *  inline PIN field on that device's row instead of a generic error. */
  castPinDeviceId: string | null;
  cancelCastPin: () => void;
  castConnected: boolean;
  castDevice: CastDevice | null;
  /** The connected device's own volume (0-100) — independent of `volume`
   *  above, which stays local-only. */
  castVolume: number;
  setCastVolume: (v: number) => void;
  /** How long (ms) the player's own output waits for the cast device, so both
   *  are heard together: a cast device plays a stream some time after it is
   *  sent (render delay, its own output chain), local output does not. Per
   *  device, measured with the microphone (calibrateCastSync) or set by hand. */
  castSyncOffsetMs: number;
  setCastSyncOffset: (ms: number) => void;
  castCalibration: { running: boolean; message: string | null };
  calibrateCastSync: () => Promise<void>;
  discoverCastDevices: () => Promise<void>;
  /** Explicit, user-triggered rescan (CastPicker.tsx's refresh button) —
   *  the only thing that actually sends a network scan; discoverCastDevices
   *  above just reads the cache now (see castManager.ts's discover()). */
  rescanCastDevices: () => Promise<void>;
  connectCast: (deviceId: string, pin?: string) => Promise<void>;
  disconnectCast: () => Promise<void>;
}

// Namespaced per server — otherwise switching servers would restore (or
// clobber) another server's queue/position. `null` (no active server known
// yet, e.g. mid-migration) falls back to the original unnamespaced key so
// existing single-server installs don't lose their session on upgrade.
const LEGACY_SESSION_KEY = "icosahedron_session";
function sessionKey(serverId: string | null): string {
  return serverId ? `icosahedron_session_${serverId}` : LEGACY_SESSION_KEY;
}

// Default display name for a newly-saved server profile — matches the same
// derivation electron/main/credentials.ts uses for its legacy-format
// migration, just renderer-side for the normal Login/Add Server path.
function hostLabel(url: string): string {
  try { return new URL(url).hostname; } catch { return url; }
}

/** Picks the track (and its queue index) that should play after the current
 *  one: `repeat` replays the same track, `shuffle` picks a fresh random pick
 *  from the whole queue (matches the old app: not a pre-shuffled traversal,
 *  every advance re-rolls), otherwise the next sequential index (no
 *  wraparound at the end of a non-repeating, non-shuffling queue). Returns
 *  both the track and its index in one shot so callers never need a second,
 *  independent random roll just to recover the index. */
function computeNextTrack(
  queue: Track[], currentIndex: number, shuffle: boolean, repeat: boolean,
): { track: Track; index: number } | null {
  if (repeat) {
    const track = queue[currentIndex];
    return track ? { track, index: currentIndex } : null;
  }
  if (shuffle) {
    if (!queue.length) return null;
    const index = Math.floor(Math.random() * queue.length);
    return { track: queue[index], index };
  }
  const index = currentIndex + 1;
  const track = queue[index];
  return track ? { track, index } : null;
}

/** `currentTime` (+ its unfloored/anchored companions) patch for every place
 *  playback position is set, so lyric sync's interpolation always has a
 *  fresh, accurate anchor — see `currentTimeRaw` above. */
function positionPatch(secs: number) {
  return { currentTime: Math.floor(secs), currentTimeRaw: secs, currentTimeAnchorMs: performance.now() };
}

// Standard scrobble threshold (Last.fm's own rule — Navidrome's `scrobble`
// endpoint doesn't enforce this itself, callers are expected to). Only
// relevant to a manually-interrupted track (see playTrack below); a track
// that finishes naturally (track_switched/ended in handleAudioEvent) always
// counts regardless, since it played out in full.
function pastScrobbleThreshold(currentTime: number, duration: number): boolean {
  return duration > 0 && (currentTime >= duration * 0.5 || currentTime >= 240);
}

const LS_SCROBBLE_ENABLED_KEY = "icosahedron_scrobble_enabled";

// Defaults to on (matches the behavior every existing install already had
// before this toggle existed) — only ever off if the user explicitly
// disabled it once before.
function loadScrobbleEnabled(): boolean {
  try {
    return localStorage.getItem(LS_SCROBBLE_ENABLED_KEY) !== "false";
  } catch {
    return true;
  }
}

const LS_BPM_DETECTION_ENABLED_KEY = "icosahedron_bpm_detection_enabled";

// Defaults to on, same reasoning as loadScrobbleEnabled above. Only gates
// the *native on-device analysis* (PlayerBar.tsx's api.getBpm call on a
// cache miss) — a track's ID3 bpm tag or an already-cached/detected value
// still shows regardless, this just stops new analysis from running.
function loadBpmDetectionEnabled(): boolean {
  try {
    return localStorage.getItem(LS_BPM_DETECTION_ENABLED_KEY) !== "false";
  } catch {
    return true;
  }
}

const LS_LYRICS_LRCLIB_ENABLED_KEY = "icosahedron_lyrics_lrclib_enabled";
const LS_LYRICS_NETEASE_ENABLED_KEY = "icosahedron_lyrics_netease_enabled";
const LS_LYRICS_SIMPMUSIC_ENABLED_KEY = "icosahedron_lyrics_simpmusic_enabled";

// Defaults to on for all three, same reasoning as loadScrobbleEnabled above
// — matches the auto-fetch behavior every existing install already had
// before these toggles existed.
function loadLyricsSourceEnabled(key: string): boolean {
  try {
    return localStorage.getItem(key) !== "false";
  } catch {
    return true;
  }
}

// Last.fm connection/toggle state (electron/main/lastfmSession.ts) is keyed
// by Navidrome server profile id — this resolves which key applies right
// now, falling back to DEFAULT_KEY (must match lastfmSession.ts's own
// constant) when there's no saved profile at all, e.g. a "connect without
// remembering" session with no stable id to key persistent storage by.
export const LASTFM_DEFAULT_SERVER_KEY = "default";
export function activeLastfmKey(): string {
  return useStore.getState().activeServerId ?? LASTFM_DEFAULT_SERVER_KEY;
}

// ListenBrainz saves the listen as soon as the track passes the threshold (half, or 4 minutes), not
// only when it ends or is skipped, so the history updates while it is still playing.
let lbSubmittedId: string | null = null;
// When the current song started (Unix seconds): Last.fm and ListenBrainz file a listen under its start, not under
// the moment it counted. Set by the "now playing" call at the start of each song (0 until the first one).
let playStartedSec = 0;
const listenTime = () => playStartedSec || Math.floor(Date.now() / 1000);
/** When the playing song started, as reported with its scrobble; 0 before anything has played. */
export const currentPlayStartedSec = () => playStartedSec;
function submitListenBrainz(meta: { title: string; artist: string; album: string; duration: number }) {
  listenBrainz.scrobble(meta, listenTime())
    .then(() => queryClient.invalidateQueries({ queryKey: ["listenbrainz-history"] }))
    .catch((e) => console.error("ListenBrainz scrobble failed:", e));
}

// Every scrobble() call in this file goes through here instead of api.scrobble
// directly, so Settings' "Scrobble" toggle has exactly one place to gate —
// when off, nothing reaches Navidrome (which is what actually relays on to
// Last.fm server-side, if configured there; see the "no way to detect that
// server-side" discussion this toggle came out of). Independently, when
// "Scrobble to Last.fm" is connected+enabled, the same call also submits
// directly to Last.fm — the two destinations don't gate each other, so a
// user with no server-side Last.fm relay still gets scrobbles this way.
//
// Deferred a full tick via setTimeout(...,0) — scrobbling is fire-and-forget
// bookkeeping that must never be able to add latency to the actual
// playback-start path (api.audioPlay / playTrack's own `playing` flip),
// even in principle. Everything inside only ever reads state and fires
// off already-async IPC calls, so this was never truly blocking, but
// "click play -> audio starts" must not share so much as a synchronous
// call stack with it regardless.
function scrobble(track: Track, submission: boolean) {
  setTimeout(() => {
    if (!submission) playStartedSec = Math.floor(Date.now() / 1000);
    if (useStore.getState().scrobbleEnabled) {
      api.scrobble(track.id, submission).catch(() => {});
    }
    const { lbScrobbleEnabled, lbConnected } = useStore.getState();
    if (lbScrobbleEnabled && lbConnected) {
      const meta = { title: track.title, artist: track.artist, album: track.album ?? "", duration: track.duration_secs };
      if (submission) {
        // Already saved at the halfway point (see the "progress" case), don't save it twice.
        if (lbSubmittedId === track.id) lbSubmittedId = null;
        else submitListenBrainz(meta);
      } else {
        lbSubmittedId = null;
        listenBrainz.nowPlaying(meta).catch(() => {});
      }
    }
    const { lastfmScrobbleEnabled, lastfmConnected } = useStore.getState();
    if (lastfmScrobbleEnabled && lastfmConnected) {
      const meta = { title: track.title, artist: track.artist, album: track.album ?? "", duration: track.duration_secs };
      const serverId = activeLastfmKey();
      // The left panel's "Recently Played" list (LeftPanel.tsx) otherwise only
      // learns about this via its own 30s poll — we already know the instant
      // Last.fm's data changed (we're the ones changing it), so invalidate
      // right away instead of leaving the sidebar to catch up on its own.
      const refreshRecentlyPlayed = () => queryClient.invalidateQueries({ queryKey: ["lastfm-recent-tracks"] });
      if (submission) {
        api.lastfmScrobble(meta, listenTime(), serverId).then(refreshRecentlyPlayed).catch(() => {});
      } else {
        // No cache-poking here (an earlier attempt tried optimistically
        // writing into the "lastfm-recent-tracks" query cache directly) — the
        // pre-existing 30s refetchInterval on that query runs on its own
        // independent timer, unaffected by a manual setQueryData call, and can
        // clobber an optimistic write with still-lagging server data at any
        // point in its own cycle. LeftPanel.tsx instead derives the "now
        // playing" row straight from local playback state whenever this app
        // itself is the one reporting to Last.fm — zero network dependency,
        // so there's no race to lose. This call still needs to happen so
        // Last.fm's own record (and any other device reading it) is accurate.
        api.lastfmNowPlaying(meta, serverId).catch(() => {});
      }
    }
  }, 0);
}

// Purely visual (Settings > Appearance > Left Panel's "Show Recently
// Played") — deliberately still a plain global flag, not scoped per server
// like the connection/toggle state above: no account behind it, no reason
// to reset when switching profiles.
const LS_LASTFM_SIDEBAR_VISIBLE_KEY = "icosahedron_lastfm_sidebar_visible";

function loadLastFmSidebarVisible(): boolean {
  try {
    return localStorage.getItem(LS_LASTFM_SIDEBAR_VISIBLE_KEY) === "true";
  } catch {
    return false;
  }
}

const LS_LEFT_PANEL_PLAYLISTS_VISIBLE_KEY = "icosahedron_left_panel_playlists_visible";

function loadLeftPanelPlaylistsVisible(): boolean {
  try {
    const raw = localStorage.getItem(LS_LEFT_PANEL_PLAYLISTS_VISIBLE_KEY);
    return raw === null ? true : raw === "true";
  } catch {
    return true;
  }
}

const LS_HOME_DAILY_MIX_VISIBLE_KEY = "icosahedron_home_daily_mix_visible";

function loadHomeDailyMixVisible(): boolean {
  try {
    const raw = localStorage.getItem(LS_HOME_DAILY_MIX_VISIBLE_KEY);
    return raw === null ? true : raw === "true";
  } catch {
    return true;
  }
}

// A <input type="range"> fires onChange on essentially every pixel of
// movement during a drag — setCastVolume below used to send a fresh SOAP
// SetVolume call (over its own brand-new TCP connection, DLNA's
// Connection: close) for every single one of those, which turned one
// volume-slider drag into a burst of 20-30+ back-to-back requests. That's
// exactly the kind of load that's already wedged a real receiver's fragile
// embedded HTTP server (see castDlna.ts's own comments) — trailing-debounce
// it so a continuous drag sends nothing at all until movement actually
// pauses, then exactly one call with the final value; local UI state still
// updates on every event for an instantly-responsive slider.
let castVolumeSendTimer: ReturnType<typeof setTimeout> | null = null;
const CAST_VOLUME_DEBOUNCE_MS = 200;

// ── 10-band EQ persistence ── device-local preference (like volume), not
// per-server: the same speakers/headphones are behind every profile.
const LS_EQ = "eq_settings";

function loadEqSettings(): { eqEnabled: boolean; eqPreampDb: number; eqBandsDb: number[] } {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_EQ) ?? "");
    const bands = Array.isArray(raw.bandsDb) ? raw.bandsDb.map((b: unknown) => Number(b) || 0) : [];
    return {
      eqEnabled: !!raw.enabled,
      eqPreampDb: Number(raw.preampDb) || 0,
      eqBandsDb: Array.from({ length: 10 }, (_, i) => bands[i] ?? 0),
    };
  } catch {
    return { eqEnabled: false, eqPreampDb: 0, eqBandsDb: Array(10).fill(0) };
  }
}

/** Push the current EQ state to the native engine and persist it — every
 *  setter funnels through here so the two can't drift apart. */
function pushEq(get: () => AppStore): void {
  const { eqEnabled, eqPreampDb, eqBandsDb } = get();
  api.audioSetEq(eqEnabled, eqPreampDb, eqBandsDb).catch(() => {});
  localStorage.setItem(LS_EQ, JSON.stringify({ enabled: eqEnabled, preampDb: eqPreampDb, bandsDb: eqBandsDb }));
}

// ── Cast output sync ───────────────────────────────────────────────────────
// A cast device plays a stream some time after it is sent (AirPlay: the
// render delay plus the device's own output chain), local output does not, so
// local playback is held back by `castSyncOffsetMs`. Per device, in
// localStorage; measured with the microphone (calibrateCastSync) or set by hand.
const CAST_SYNC_KEY_PREFIX = "icosahedron_cast_sync_";
/** Used for an AirPlay device that hasn't been calibrated: measured at ~150 ms
 *  (releasing the prepared local output that long after the cast stream's first
 *  audio went out) on an Apple TV behind an AVR; calibrating replaces it. */
const DEFAULT_AIRPLAY_SYNC_MS = 150;

function loadCastSyncOffset(device: CastDevice): number {
  try {
    const stored = localStorage.getItem(CAST_SYNC_KEY_PREFIX + device.id);
    if (stored !== null && Number.isFinite(Number(stored))) return Number(stored);
  } catch { /* storage unavailable: use the default */ }
  return device.protocol === "airplay" ? DEFAULT_AIRPLAY_SYNC_MS : 0;
}

// Local-output work runs in order, lined up with the cast operation it goes
// with:
//   immediate  runs first (e.g. silence the local output while the cast device
//              restarts its stream);
//   castOp     is then awaited, and its result handed to
//   prepare    (e.g. put the still-silent local output at exactly the position
//              the cast device restarted at — wherever local happened to be);
//   release    runs after `castSyncOffsetMs` more — or, with `nativeTimed`,
//              straight away: it then hands the offset to the native side
//              (audioResumeAtCastStart), which times it against when the cast
//              stream's first audio actually went out, to the microsecond. A
//              timer here would be at the mercy of whatever the UI is busy
//              with at that moment, and of IPC.
// Starting, resuming and seeking all go through this same pause → position →
// release pattern, so the one measured offset (calibrateCastSync) is the
// latency of releasing a prepared local output, whichever it was. Starting
// local playback directly instead would add however long the engine takes to
// fetch and decode the track, which differs every time.
// With no cast device, release runs straight away.
let localChain: Promise<void> = Promise.resolve();
function alignWithCast(opts: {
  castOp?: Promise<unknown> | null;
  immediate?: () => void;
  prepare?: (castResult: unknown) => void;
  nativeTimed?: boolean;
  release: () => void;
}): void {
  const { castConnected, castSyncOffsetMs } = useStore.getState();
  localChain = localChain.then(async () => {
    if (!castConnected) {
      opts.release();
      return;
    }
    opts.immediate?.();
    const result = opts.castOp ? await opts.castOp.catch(() => undefined) : undefined;
    opts.prepare?.(result);
    if (!opts.nativeTimed && castSyncOffsetMs > 0) await new Promise((r) => setTimeout(r, castSyncOffsetMs));
    opts.release();
  });
}

/** Whether the connected cast device is AirPlay, whose stream restarts on every start, seek and resume. */
function castIsAirplay(): boolean {
  return useStore.getState().castDevice?.protocol === "airplay";
}

// A seek restarts an AirPlay stream, which takes a while and resolves once it
// is up: local output stays silent meanwhile, is put at the new position, and
// is released after the offset — the same pattern as starting. A cast device
// that seeks in place (Chromecast, DLNA) just gets local seeked after it.
function seekLocalAndCast(secs: number): void {
  const { castConnected } = useStore.getState();
  if (!castConnected) {
    api.audioSeek(secs);
    return;
  }
  const castOp = api.castSeek(secs).catch(() => {});
  if (castIsAirplay()) {
    alignWithCast({
      immediate: () => api.audioPause(),
      castOp,
      prepare: () => api.audioSeek(secs),
      nativeTimed: true,
      // Seeking while paused must leave it paused.
      release: () => {
        if (useStore.getState().playing) api.audioResumeAtCastStart(useStore.getState().castSyncOffsetMs);
      },
    });
  } else {
    alignWithCast({ castOp, release: () => api.audioSeek(secs) });
  }
}

const LS_SPEED = "playback_speed";
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 2;
/** 0.5 to 2 in steps of 0.05. */
export function clampSpeed(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.round(Math.max(SPEED_MIN, Math.min(SPEED_MAX, v)) * 20) / 20;
}
function loadPlaybackSpeed(): number {
  try { const v = localStorage.getItem(LS_SPEED); return v ? clampSpeed(Number(v)) : 1; } catch { return 1; }
}

export const useStore = create<AppStore>((set, get) => ({
  connected: false,
  offline: false,
  offlineReason: "network",
  retryOnline: async () => {
    const result = await api.tryAutoConnectSaved().catch(() => null);
    if (!result) return false;
    useStore.setState(result.offline ? { offlineReason: result.reason ?? "network" } : { offline: false });
    return !result.offline;
  },
  serverUrl: "",
  username: "",
  coverUrl: () => "",

  scrobbleEnabled: loadScrobbleEnabled(),
  setScrobbleEnabled: (v) => {
    try { localStorage.setItem(LS_SCROBBLE_ENABLED_KEY, String(v)); } catch { /* best-effort */ }
    set({ scrobbleEnabled: v });
  },

  bpmDetectionEnabled: loadBpmDetectionEnabled(),
  setBpmDetectionEnabled: (v) => {
    try { localStorage.setItem(LS_BPM_DETECTION_ENABLED_KEY, String(v)); } catch { /* best-effort */ }
    set({ bpmDetectionEnabled: v });
  },

  lyricsLrclibEnabled: loadLyricsSourceEnabled(LS_LYRICS_LRCLIB_ENABLED_KEY),
  setLyricsLrclibEnabled: (v) => {
    try { localStorage.setItem(LS_LYRICS_LRCLIB_ENABLED_KEY, String(v)); } catch { /* best-effort */ }
    set({ lyricsLrclibEnabled: v });
  },
  lyricsNeteaseEnabled: loadLyricsSourceEnabled(LS_LYRICS_NETEASE_ENABLED_KEY),
  setLyricsNeteaseEnabled: (v) => {
    try { localStorage.setItem(LS_LYRICS_NETEASE_ENABLED_KEY, String(v)); } catch { /* best-effort */ }
    set({ lyricsNeteaseEnabled: v });
  },
  lyricsSimpmusicEnabled: loadLyricsSourceEnabled(LS_LYRICS_SIMPMUSIC_ENABLED_KEY),
  setLyricsSimpmusicEnabled: (v) => {
    try { localStorage.setItem(LS_LYRICS_SIMPMUSIC_ENABLED_KEY, String(v)); } catch { /* best-effort */ }
    set({ lyricsSimpmusicEnabled: v });
  },

  // Real initial values come from tryAutoConnect()/connect()/switchServer()
  // hydrating the *current* server profile's Last.fm state asynchronously
  // (can't read main-process storage synchronously at store-creation time)
  // — these are just the pre-hydration defaults. Disconnecting sets this to
  // null too, via setLastfmConnection, which switches off both toggles
  // below at the same time — both require a connection to do anything, so
  // leaving them "on" with no account behind them would be a stale,
  // confusing state.
  lastfmConnected: false,
  lastfmConnectedUsername: null,
  setLastfmConnection: (conn) => set({
    lastfmConnected: conn != null,
    lastfmConnectedUsername: conn?.username ?? null,
    lastFmEnabled: conn?.historyEnabled ?? false,
    lastfmScrobbleEnabled: conn?.scrobbleEnabled ?? false,
  }),
  lastfmPublicApiKey: "",

  lastFmEnabled: false,
  setLastFmEnabled: (v) => {
    api.lastfmSetHistoryEnabled(activeLastfmKey(), v).catch(() => {});
    set({ lastFmEnabled: v });
  },

  lastFmSidebarVisible: loadLastFmSidebarVisible(),
  setLastFmSidebarVisible: (v) => {
    try { localStorage.setItem(LS_LASTFM_SIDEBAR_VISIBLE_KEY, String(v)); } catch { /* best-effort */ }
    set({ lastFmSidebarVisible: v });
  },

  leftPanelPlaylistsVisible: loadLeftPanelPlaylistsVisible(),
  setLeftPanelPlaylistsVisible: (v) => {
    try { localStorage.setItem(LS_LEFT_PANEL_PLAYLISTS_VISIBLE_KEY, String(v)); } catch { /* best-effort */ }
    set({ leftPanelPlaylistsVisible: v });
  },

  homeDailyMixVisible: loadHomeDailyMixVisible(),
  setHomeDailyMixVisible: (v) => {
    try { localStorage.setItem(LS_HOME_DAILY_MIX_VISIBLE_KEY, String(v)); } catch { /* best-effort */ }
    set({ homeDailyMixVisible: v });
  },

  lastfmScrobbleEnabled: false,
  setLastfmScrobbleEnabled: (v) => {
    api.lastfmSetScrobbleEnabled(activeLastfmKey(), v).catch(() => {});
    set({ lastfmScrobbleEnabled: v });
  },

  lbConnected: false,
  lbUsername: null,
  lbHistoryEnabled: false,
  lbScrobbleEnabled: false,
  setListenBrainzConnection: (conn) => set({
    lbConnected: conn != null,
    lbUsername: conn?.username ?? null,
    lbHistoryEnabled: conn?.historyEnabled ?? false,
    lbScrobbleEnabled: conn?.scrobbleEnabled ?? false,
  }),
  setLbHistoryEnabled: (v) => {
    listenBrainz.setHistoryEnabled(v).catch(() => {});
    set({ lbHistoryEnabled: v });
  },
  setLbScrobbleEnabled: (v) => {
    listenBrainz.setScrobbleEnabled(v).catch(() => {});
    set({ lbScrobbleEnabled: v });
  },

  bpmCache: {},
  setBpm: (trackId, bpm) => set((s) => ({ bpmCache: { ...s.bpmCache, [trackId]: bpm } })),
  loadBpmCache: async () => {
    try {
      const cache = await api.getBpmCacheAll();
      set({ bpmCache: cache });
    } catch { /* best-effort — tracklists just fall back to the ID3 tag */ }
  },

  queuePanelTab: "queue",
  setQueuePanelTab: (tab) => set({ queuePanelTab: tab }),

  mixRequest: null,
  startMixFrom: (seed) => {
    set((s) => ({ mixRequest: { n: (s.mixRequest?.n ?? 0) + 1, ...seed } }));
    get().navigateTo({ tab: "mixBuilder" });
  },

  spotlightOpen: false,
  spotlightInitial: "",
  openSpotlight: (initialChar = "") => set({ spotlightOpen: true, spotlightInitial: initialChar }),
  closeSpotlight: () => set({ spotlightOpen: false, spotlightInitial: "" }),

  shareTarget: null,
  openShareDialog: (target) => set({ shareTarget: target }),
  closeShareDialog: () => set({ shareTarget: null }),

  // `remember` matches the old app's "Remember my credentials" checkbox
  // (login_dialog.py/main.py): url+username are non-secret, but the
  // password is only ever persisted through the OS-backed secret store
  // (electron/main/credentials.ts), never in localStorage — and only at
  // all if the user opts in. Since a saved profile is what Settings >
  // Servers switches between, "remember" now means "add this as a server
  // profile" — unchecking just connects for this session without adding one.
  connect: async (url, user, pass, remember) => {
    await api.connect(url, user, pass);
    let activeServerId: string | null = null;
    if (remember) {
      const profile = await api.saveServer({ name: hostLabel(url), url, username: user, password: pass });
      await api.setActiveServer(profile.id);
      activeServerId = profile.id;
      set((s) => ({ servers: [...s.servers.filter((x) => x.id !== profile.id), profile] }));
    }
    set({
      connected: true,
      serverUrl: url,
      username: user,
      activeServerId,
      activeTab: "home", navHistory: [{ tab: "home" }], navPos: 0,
      coverUrl: (coverId, size = 200) => platform.coverUrl(coverId, size),
    });
    api.lastfmGetConnection(activeServerId ?? LASTFM_DEFAULT_SERVER_KEY)
      .then((conn) => get().setLastfmConnection(conn)).catch(() => {});
    listenBrainz.getConnection().then((conn) => useStore.getState().setListenBrainzConnection(conn));
    try {
      await get().restoreSession();
    } catch { /* a failed session restore shouldn't be treated as a bad-credentials error */ }
    get().loadBpmCache();
  },

  servers: [],
  activeServerId: null,

  loadServers: async () => {
    try {
      const servers = await api.listServers();
      set({ servers });
    } catch { /* best-effort — Servers tab just shows an empty list */ }
  },

  // Tests + persists a profile without touching the live connection or
  // marking it active — matches "Add Server" saving to the list without an
  // implicit "Use" (switching is a separate, explicit action below).
  addServer: async (name, url, username, password) => {
    const ok = await api.testConnection(url, username, password);
    if (!ok) throw new Error("Couldn't connect with those credentials.");
    const profile = await api.saveServer({ name, url, username, password });
    set((s) => ({ servers: [...s.servers, profile] }));
  },

  // Reconnects to an already-saved profile, then discards anything tied to
  // the previous server: the queue/playback, every cached Navidrome query
  // (react-query — stale albums/artists/etc. from the old server shouldn't
  // leak into the new one's screens), and finally seeds/restores this
  // server's own session (namespaced by id, see sessionKey).
  switchServer: async (id) => {
    const result = await api.connectServer(id);
    if (!result) throw new Error("Couldn't connect to that server.");
    get().clearQueue();
    queryClient.clear();
    set({
      connected: true,
      serverUrl: result.url,
      username: result.username,
      activeServerId: id,
      activeTab: "home", navHistory: [{ tab: "home" }], navPos: 0,
      coverUrl: (coverId, size = 200) => platform.coverUrl(coverId, size),
    });
    // Last.fm is scoped per server profile — the newly-active profile's own
    // connection/toggle state (or none at all) replaces whatever the
    // previous profile had, exactly like everything else this function
    // already resets on switch.
    api.lastfmGetConnection(id).then((conn) => get().setLastfmConnection(conn)).catch(() => {});
    listenBrainz.getConnection().then((conn) => useStore.getState().setListenBrainzConnection(conn));
    try {
      await get().restoreSession();
    } catch { /* a failed session restore shouldn't block the switch itself */ }
    get().loadBpmCache();
  },

  removeServer: async (id) => {
    await api.deleteServer(id);
    localStorage.removeItem(sessionKey(id));
    set((s) => ({ servers: s.servers.filter((x) => x.id !== id) }));
  },

  setServerLibrary: async (id, folderIds, folderNames) => {
    await api.setServerLibrary(id, folderIds, folderNames);
    set((s) => ({
      servers: s.servers.map((x) => x.id === id ? { ...x, musicFolderIds: folderIds, musicFolderNames: folderNames } : x),
    }));
    // Active server: the main-process client already switched folders —
    // every cached list is now from the wrong library, so refetch it all.
    if (get().activeServerId === id) queryClient.clear();
  },

  // Stops playback and drops back to connected:false — App.tsx renders
  // <Login /> as soon as that flips, same gate the initial boot check uses.
  // This only signs the current user out; the server profile itself (and
  // its saved credentials) stays put in Settings > Servers / Login's saved-
  // servers list, just no longer marked active so next launch won't
  // auto-connect into it without the user picking it again.
  logout: async () => {
    const { activeServerId } = get();
    get().clearQueue();
    if (activeServerId) await api.setActiveServer(null);
    queryClient.clear();
    set({ connected: false, serverUrl: "", username: "", activeServerId: null });
  },

  activeTab: "home",
  navHistory: [{ tab: "home" }],
  navPos: 0,

  setTab: (tab) => {
    const { activeTab, navHistory, navPos } = get();
    if (tab === activeTab) return;
    // Truncate forward history, push new entry
    const newHistory = [...navHistory.slice(0, navPos + 1), { tab }];
    set({ activeTab: tab, navHistory: newHistory, navPos: newHistory.length - 1 });
  },

  pushNav: (extra) => {
    const { activeTab, navHistory, navPos } = get();
    const entry: NavEntry = { tab: activeTab, album: extra?.album, artistId: extra?.artistId, artistQuery: extra?.artistQuery, playlist: extra?.playlist };
    const newHistory = [...navHistory.slice(0, navPos + 1), entry];
    set({ navHistory: newHistory, navPos: newHistory.length - 1 });
  },

  navigateTo: (entry) => {
    const { navHistory, navPos } = get();
    const newHistory = [...navHistory.slice(0, navPos + 1), entry];
    set({ activeTab: entry.tab, navHistory: newHistory, navPos: newHistory.length - 1 });
  },

  navBack: () => {
    const { navHistory, navPos } = get();
    if (navPos <= 0) return;
    const newPos = navPos - 1;
    set({ navPos: newPos, activeTab: navHistory[newPos].tab });
  },

  navFwd: () => {
    const { navHistory, navPos } = get();
    if (navPos >= navHistory.length - 1) return;
    const newPos = navPos + 1;
    set({ navPos: newPos, activeTab: navHistory[newPos].tab });
  },

  sidebarArtExpanded: false,
  toggleSidebarArt: () => set((s) => ({ sidebarArtExpanded: !s.sidebarArtExpanded })),

  queue: [],
  currentIndex: -1,
  playing: false,
  shuffle: false,
  repeat: false,
  volume: 100,
  playbackSpeed: loadPlaybackSpeed(),
  currentTime: 0,
  currentTimeRaw: 0,
  currentTimeAnchorMs: 0,
  duration: 0,
  _committedNext: null,
  _committedNextIndex: null,
  _chainedForTrackId: null,
  // True once stop() has torn down the native sink entirely (as opposed to
  // merely pausing it) — playPause() needs this to know a plain resume()
  // call would be a no-op and it must restart playback via playTrack instead.
  _stopped: false,
  queueSyncBusy: false,
  castDevices: [],
  castScanning: false,
  castConnecting: false,
  castConnectError: null,
  castPinDeviceId: null,
  cancelCastPin: () => set({ castPinDeviceId: null, castConnectError: null }),
  castConnected: false,
  castDevice: null,
  castVolume: 100,
  castSyncOffsetMs: 0,
  castCalibration: { running: false, message: null },

  playTrack: (track, queue, opts) => {
    const resolvedQueue = queue ?? [track];
    if (!opts?.local && routePlay(resolvedQueue, Math.max(0, resolvedQueue.findIndex((t) => t.id === track.id)))) return;
    const idx = resolvedQueue.findIndex((t) => t.id === track.id);
    const { volume, queue: prevQueue, currentIndex: prevIndex, currentTime, duration } = get();

    // Submit the real "played" scrobble for whatever this replaces — a
    // manual switch never reaches handleAudioEvent's track_switched/ended
    // cases (those are gapless-engine-only signals), so without this, plays
    // interrupted by picking a new track (as opposed to letting one finish)
    // would never actually scrobble at all. Gated on the standard
    // half-the-track-or-4-minutes threshold so a 10-second skip doesn't
    // falsely count as a full play.
    const prevTrack = prevQueue[prevIndex];
    if (prevTrack && prevTrack.id !== track.id && pastScrobbleThreshold(currentTime, duration)) {
      scrobble(prevTrack, true);
    }

    // manual=true: bypasses the gapless pre-chain hit and starts immediately
    // (this is always a user-initiated action — auto-advance never calls
    // playTrack, see handleAudioEvent's "track_switched" case, which has its
    // own matching cast-relay call since it can't reach this one). Local
    // playback always gets this call — casting is a second, independent
    // output alongside it (not a takeover), so a connected cast session
    // additionally gets the same track relayed, never instead of local.
    // With a cast device connected, local playback starts only once the cast
    // stream is up (+ the device's render delay) so both are heard together.
    if (get().castConnected) {
      const castOp = api.castPlayTrack({
        trackId: track.id, title: track.title, artist: track.artist,
        coverId: track.cover_id, format: track.format, positionSecs: 0,
      }).catch(() => {});
      if (castIsAirplay()) {
        // Local playback fetches and decodes the track from the server first,
        // which takes an unpredictable while. Prepare it paused, alongside the
        // cast start, and release it at the exact moment.
        const localReady = api.audioPlay(track.stream_url, volume / 100, track.duration_secs, true, true).catch(() => {});
        alignWithCast({
          castOp: Promise.all([castOp, localReady]),
          nativeTimed: true,
          release: () => { api.audioResumeAtCastStart(useStore.getState().castSyncOffsetMs).catch(() => {}); },
        });
      } else {
        alignWithCast({
          castOp,
          release: () => { api.audioPlay(track.stream_url, volume / 100, track.duration_secs, true, false).catch(() => {}); },
        });
      }
    } else {
      api.audioPlay(track.stream_url, volume / 100, track.duration_secs, true, false).catch(() => {});
    }
    scrobble(track, false);

    set({
      queue: resolvedQueue,
      currentIndex: idx,
      playing: true,
      ...positionPatch(0),
      duration: track.duration_secs || 0,
      _committedNext: null,
      _committedNextIndex: null,
      _chainedForTrackId: null,
      _stopped: false,
    });
  },

  playPause: () => {
    const { playing, castConnected, _stopped, queue, currentIndex, playTrack } = get();
    // stop() tears down the native sink entirely — resume() is a no-op
    // against a torn-down sink, so a plain pause/resume toggle here would
    // silently do nothing after Stop. Restart properly instead.
    if (!playing && _stopped) {
      const track = queue[currentIndex];
      if (track) playTrack(track, queue, { local: true });
      return;
    }
    // Resuming a cast device restarts its stream (resolving once it is up), so
    // local playback resumes after it — like a seek, which is what keeps the
    // two lined up; a plain RECORD-style resume starts again after an
    // unpredictable delay.
    let castOp: Promise<unknown> | null = null;
    if (castConnected) {
      if (playing) api.castPause();
      else castOp = api.castResume().catch(() => undefined);
    }
    if (playing) {
      alignWithCast({ release: () => api.audioPause() });
    } else {
      const airplay = castConnected && castIsAirplay();
      alignWithCast({
        castOp,
        // The cast stream restarted at a known position; local stopped
        // wherever it happened to, so put it exactly there first.
        prepare: (position) => { if (typeof position === "number") api.audioSeek(position); },
        nativeTimed: airplay,
        release: () => {
          if (airplay) api.audioResumeAtCastStart(useStore.getState().castSyncOffsetMs);
          else api.audioResume();
        },
      });
    }
    set({ playing: !playing });
  },

  stop: () => {
    if (get().castConnected) api.castStop();
    alignWithCast({ release: () => api.audioStop() });
    set({ playing: false, _stopped: true, ...positionPatch(0) });
  },

  next: () => {
    const { queue, currentIndex, shuffle, repeat, playTrack } = get();
    const picked = computeNextTrack(queue, currentIndex, shuffle, repeat);
    if (picked) playTrack(picked.track, queue, { local: true });
  },

  prev: () => {
    const { queue, currentIndex, currentTime, playTrack } = get();
    if (currentTime > 3) {
      seekLocalAndCast(0);
      set(positionPatch(0));
      return;
    }
    const prevTrack = queue[currentIndex - 1];
    if (prevTrack) playTrack(prevTrack, queue, { local: true });
  },

  setCurrentTime: (secs) => {
    seekLocalAndCast(secs);
    set(positionPatch(secs));
  },

  // Local-only — the connected cast device (if any) has its own independent
  // volume, setCastVolume below, same as "This device" vs. each device
  // getting its own slider in CastPicker.tsx.
  setVolume: (v) => {
    const clamped = Math.max(0, Math.min(100, v));
    api.audioSetVolume(clamped / 100);
    set({ volume: clamped });
  },

  setPlaybackSpeed: (v) => {
    const speed = clampSpeed(v);
    api.audioSetSpeed(speed).catch(() => {});
    try { localStorage.setItem(LS_SPEED, String(speed)); } catch { /* best-effort */ }
    set({ playbackSpeed: speed });
  },

  ...loadEqSettings(),
  setEqEnabled: (on) => { set({ eqEnabled: on }); pushEq(get); },
  setEqPreamp: (db) => { set({ eqPreampDb: Math.max(-12, Math.min(6, db)) }); pushEq(get); },
  setEqBand: (index, db) => {
    set((s) => ({ eqBandsDb: s.eqBandsDb.map((b, i) => i === index ? Math.max(-12, Math.min(12, db)) : b) }));
    pushEq(get);
  },
  resetEq: () => { set({ eqPreampDb: 0, eqBandsDb: Array(10).fill(0) }); pushEq(get); },

  setCastSyncOffset: (ms) => {
    const offset = Math.max(0, Math.min(3000, Math.round(ms)));
    set({ castSyncOffsetMs: offset });
    const device = get().castDevice;
    if (device) {
      try { localStorage.setItem(CAST_SYNC_KEY_PREFIX + device.id, String(offset)); } catch { /* not persisted */ }
    }
  },

  calibrateCastSync: async () => {
    if (!get().castConnected || get().castCalibration.running) return;
    set({ castCalibration: { running: true, message: "Listening — keep the room quiet (about 12 s)…" } });
    try {
      const { offsetMs } = await measureCastDelay(
        () => api.castCalibrationStart(get().volume / 100),
        () => api.castCalibrationStop(),
      );
      get().setCastSyncOffset(offsetMs);
      set({ castCalibration: { running: false, message: `Measured ${offsetMs} ms` } });
    } catch (err) {
      set({ castCalibration: { running: false, message: err instanceof Error ? err.message : "Calibration failed" } });
    }
    // The test signals replaced whatever was playing.
    set({ playing: false, _stopped: true });
  },

  setCastVolume: (v) => {
    const clamped = Math.max(0, Math.min(100, v));
    set({ castVolume: clamped });
    if (castVolumeSendTimer) clearTimeout(castVolumeSendTimer);
    castVolumeSendTimer = setTimeout(() => {
      castVolumeSendTimer = null;
      api.castSetVolume(clamped / 100);
    }, CAST_VOLUME_DEBOUNCE_MS);
  },

  toggleShuffle: () => set((s) => ({ shuffle: !s.shuffle })),
  toggleRepeat:  () => set((s) => ({ repeat:  !s.repeat  })),

  clearQueue: () => {
    api.audioStop();
    set({
      queue: [], currentIndex: -1, playing: false, ...positionPatch(0), duration: 0,
      _committedNext: null, _committedNextIndex: null, _chainedForTrackId: null, _stopped: true,
    });
  },

  // Matches the old app's play_track_next: inserts right after the currently
  // playing track without interrupting playback; if nothing's queued yet,
  // falls back to just playing it (there's no "current" to insert after).
  addTrackNext: (track) => {
    if (routeNext(track)) return;
    const { queue, currentIndex, playTrack } = get();
    if (!queue.length) { playTrack(track, [track], { local: true }); return; }
    const newQueue = [...queue];
    newQueue.splice(currentIndex + 1, 0, track);
    set({ queue: newQueue });
  },

  // Matches the old app's add_track_to_queue: always just appends, never
  // auto-plays even if the queue was empty.
  addTrackToQueue: (track) => {
    if (routeEnd([track])) return;
    set((s) => ({ queue: [...s.queue, track] }));
  },

  appendToQueue: (tracks) => {
    if (!tracks.length) return;
    if (routeEnd(tracks)) return;
    set((s) => ({ queue: [...s.queue, ...tracks] }));
  },

  reorderQueue: (fromId, toIndex) => {
    const { queue, currentIndex } = get();
    const currentTrackId = queue[currentIndex]?.id;
    const from = queue.findIndex((t) => t.id === fromId);
    if (from === -1) return;
    const next = [...queue];
    const [moved] = next.splice(from, 1);
    // toIndex was computed against the pre-removal array — once the source
    // item is spliced out, every index after it shifts down by one.
    const insertAt = Math.max(0, Math.min(next.length, from < toIndex ? toIndex - 1 : toIndex));
    next.splice(insertAt, 0, moved);
    const newCurrentIndex = currentTrackId ? next.findIndex((t) => t.id === currentTrackId) : currentIndex;
    set({ queue: next, currentIndex: newCurrentIndex });
  },

  removeFromQueue: (id) => {
    const { queue, currentIndex } = get();
    const currentTrackId = queue[currentIndex]?.id;
    const next = queue.filter((t) => t.id !== id);
    if (id === currentTrackId) {
      // The removed track was the one playing — stop rather than adopt a new one.
      api.audioStop();
      set({
        queue: next, currentIndex: -1, playing: false, ...positionPatch(0), duration: 0,
        _committedNext: null, _committedNextIndex: null, _chainedForTrackId: null, _stopped: true,
      });
    } else {
      const newCurrentIndex = currentTrackId ? next.findIndex((t) => t.id === currentTrackId) : -1;
      set({ queue: next, currentIndex: newCurrentIndex });
    }
  },

  radioLoading: false,

  // Matches the old app's start_radio: clear queue, play the seed track alone,
  // then fill the queue with similar-artist songs + top songs in the
  // background (silently gives up on either if the server can't provide them).
  // set_radio_loading(True/False) around the worker becomes radioLoading here.
  startRadio: async (track) => {
    const { playTrack, appendToQueue } = get();
    playTrack(track, [track]);
    set({ radioLoading: true });

    try {
      const [similar, top] = await Promise.all([
        track.artist_id ? api.getSimilarSongs(track.artist_id, 50).catch(() => []) : Promise.resolve([]),
        track.artist ? api.getTopSongs(track.artist, 10).catch(() => []) : Promise.resolve([]),
      ]);

      const seen = new Set([track.id]);
      const pool = [...similar, ...top].filter((t) => {
        if (seen.has(t.id)) return false;
        seen.add(t.id);
        return true;
      });
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      if (pool.length) appendToQueue(pool);
    } finally {
      set({ radioLoading: false });
    }
  },

  // Matches the old app's save_playlist/load_playlist (persistence.py): full
  // queue + current index + position, saved once on close and restored eagerly
  // on next launch — paused, not auto-played. Track stream_urls stay valid
  // indefinitely (Subsonic's salt/token auth isn't time-limited), so restored
  // tracks are usable as-is with no server round-trip. Unlike the old app,
  // shuffle/repeat/volume were never persisted there either — matching that,
  // not extending scope.
  persistSession: () => {
    const { queue, currentIndex, currentTime, activeServerId } = get();
    try {
      localStorage.setItem(sessionKey(activeServerId), JSON.stringify({ queue, currentIndex, positionSecs: currentTime }));
    } catch { /* ignore quota/serialization errors — losing the session is non-fatal */ }
  },

  restoreSession: async () => {
    let saved: { queue: Track[]; currentIndex: number; positionSecs: number } | null = null;
    try {
      const raw = localStorage.getItem(sessionKey(get().activeServerId));
      saved = raw ? JSON.parse(raw) : null;
    } catch { saved = null; }

    if (!saved || !saved.queue.length || saved.currentIndex < 0 || saved.currentIndex >= saved.queue.length) {
      // No prior session to restore — matches the old app's first-launch
      // behavior of seeding the queue with one random library track instead
      // of leaving the player looking empty/broken before anything's ever
      // been played.
      await get().loadRandomTrack();
      return;
    }

    const track = saved.queue[saved.currentIndex];
    const { volume } = get();

    set({
      queue: saved.queue, currentIndex: saved.currentIndex, playing: false,
      ...positionPatch(saved.positionSecs), duration: track.duration_secs || 0,
      _committedNext: null, _committedNextIndex: null, _chainedForTrackId: null,
    });

    // start_paused=true: the engine sits paused at position 0 until the
    // explicit seek below — avoids the audible blip a naive play-then-pause
    // would cause on a real device.
    await api.audioPlay(track.stream_url, volume / 100, track.duration_secs, true, true)
      .then(() => api.audioSeek(saved!.positionSecs))
      .catch(() => {});
  },

  // Seeds the queue with a single random library track, paused at position 0
  // — same "primed and ready, not auto-played" state restoreSession leaves a
  // restored session in, just from a random pick instead of prior history.
  loadRandomTrack: async () => {
    try {
      const [track] = await api.getRandomSongs(1);
      if (!track) return;
      const { volume } = get();
      set({
        queue: [track], currentIndex: 0, playing: false,
        ...positionPatch(0), duration: track.duration_secs || 0,
        _committedNext: null, _committedNextIndex: null, _chainedForTrackId: null,
      });
      await api.audioPlay(track.stream_url, volume / 100, track.duration_secs, true, true).catch(() => {});
    } catch { /* best-effort — an empty queue beats a boot-time error */ }
  },

  saveQueueToServer: async () => {
    const { queue, currentIndex, currentTime } = get();
    if (!queue.length) return;
    set({ queueSyncBusy: true });
    try {
      await api.savePlayQueue(queue.map((t) => t.id), queue[currentIndex]?.id ?? null, currentTime);
    } finally {
      set({ queueSyncBusy: false });
    }
  },

  // Same "primed and ready, paused" landing state as restoreSession/
  // loadRandomTrack above — start_paused=true then seek, so the engine never
  // audibly blips through position 0 before jumping to the saved position.
  restoreQueueFromServer: async () => {
    set({ queueSyncBusy: true });
    try {
      const saved = await api.getPlayQueue();
      if (!saved || !saved.tracks.length) return;
      const idx = saved.currentIndex >= 0 && saved.currentIndex < saved.tracks.length ? saved.currentIndex : 0;
      const track = saved.tracks[idx];
      const { volume } = get();
      set({
        queue: saved.tracks, currentIndex: idx, playing: false,
        ...positionPatch(saved.positionSecs), duration: track.duration_secs || 0,
        _committedNext: null, _committedNextIndex: null, _chainedForTrackId: null,
      });
      await api.audioPlay(track.stream_url, volume / 100, track.duration_secs, true, true)
        .then(() => api.audioSeek(saved.positionSecs))
        .catch(() => {});
    } finally {
      set({ queueSyncBusy: false });
    }
  },

  discoverCastDevices: async () => {
    const devices = await api.castDiscover().catch(() => []);
    set({ castDevices: devices });
  },

  // Fire-and-forget — the actual result arrives via the existing
  // onCastDevices push (above) once the scan resolves, same as it already
  // did for the old auto-rescan-on-open behavior, just user-triggered now.
  rescanCastDevices: async () => {
    await api.castRescan().catch(() => {});
  },

  // castConnected/castDevice flip once handleCastEvent sees the "connected"
  // push from castManager.ts (below) — not set optimistically here, so the
  // store never claims a session exists that the main process didn't
  // actually confirm.
  connectCast: async (deviceId, pin) => {
    set({ castConnecting: true, castConnectError: null });
    try {
      await api.castConnect(deviceId, pin);
      set({ castPinDeviceId: null });
      const { queue, currentIndex, currentTime } = get();
      const track = queue[currentIndex];
      if (track) {
        await api.castPlayTrack({
          trackId: track.id, title: track.title, artist: track.artist,
          coverId: track.cover_id, format: track.format, positionSecs: currentTime,
        }).catch(() => {});
        // Local kept playing while the cast stream started: bring it back to
        // where the cast device began, so the two are heard together.
        if (get().playing) {
          alignWithCast({
            immediate: () => api.audioPause(),
            prepare: () => api.audioSeek(currentTime),
            nativeTimed: castIsAirplay(),
            release: () => {
              if (castIsAirplay()) api.audioResumeAtCastStart(useStore.getState().castSyncOffsetMs);
              else api.audioResume();
            },
          });
        }
      }
    } catch (err) {
      // api.castConnect's rejection used to propagate uncaught out of this
      // action (CastPicker's onConnect={connectCast} has no .catch of its
      // own) — silent from the user's POV, which just reads as the picker
      // not responding to the click at all.
      const message = err instanceof Error ? err.message : "Couldn't connect to that device";
      // castManager.ts's AirPlay path rejects with these codes (the receiver
      // is already showing a PIN on its screen by the time we get here).
      if (message.includes("PIN_REQUIRED")) {
        set({ castPinDeviceId: deviceId });
      } else if (message.includes("PIN_WRONG")) {
        set({ castPinDeviceId: deviceId, castConnectError: "Wrong PIN — a new one is showing on the device" });
      } else {
        set({ castPinDeviceId: null, castConnectError: message });
      }
    } finally {
      set({ castConnecting: false });
    }
  },

  disconnectCast: async () => {
    await api.castDisconnect().catch(() => {});
    // Doesn't touch `playing` — local playback runs independently of the
    // cast session now, so disconnecting has no effect on it either way.
    set({ castConnected: false, castDevice: null, castConnectError: null, castPinDeviceId: null });
  },
}));

// ── Native audio engine event handling ──────────────────────────────────────
// The engine is the sole source of truth for playback; this just reconciles
// store state with what it reports. Registered once at module scope (there's
// exactly one BrowserWindow/renderer, matching the old app's single audio
// backend instance).
function handleAudioEvent(payload: AudioEventPayload) {
  const s = useStore.getState();
  switch (payload.kind) {
    case "progress": {
      const rawTime = payload.currentTime ?? 0;
      const duration = Math.floor(payload.duration ?? 0);
      const currentTime = Math.floor(rawTime);
      useStore.setState({ ...positionPatch(rawTime), duration });

      // ~30s-before-end gapless chain trigger (mirrors the old native
      // engine's own preload-at-track-start, just window-based instead of
      // duration-based since JS learns position via these ticks).
      const currentTrack = s.queue[s.currentIndex];
      const remaining = duration - currentTime;
      if (currentTrack && lbSubmittedId !== currentTrack.id && s.lbConnected && s.lbScrobbleEnabled
        && pastScrobbleThreshold(currentTime, duration)) {
        lbSubmittedId = currentTrack.id;
        submitListenBrainz({ title: currentTrack.title, artist: currentTrack.artist, album: currentTrack.album ?? "", duration: currentTrack.duration_secs });
      }
      // No gapless chain while casting: the cast device can't follow it, and
      // local playback has to be started again through playTrack so that it
      // stays lined up with the cast stream (see the "ended" case below).
      if (currentTrack && !s.castConnected && s._chainedForTrackId !== currentTrack.id && remaining > 0 && remaining <= 30) {
        const picked = computeNextTrack(s.queue, s.currentIndex, s.shuffle, s.repeat);
        useStore.setState({
          _chainedForTrackId: currentTrack.id,
          _committedNext: picked?.track ?? null,
          _committedNextIndex: picked?.index ?? null,
        });
        if (picked) {
          api.audioChainPreload(picked.track.stream_url, picked.track.duration_secs).catch(() => {});
        }
      }
      break;
    }
    case "playing": {
      useStore.setState({ duration: Math.floor(payload.duration ?? 0) });
      break;
    }
    case "track_switched": {
      // Sample-accurate gapless boundary — arrives with no preceding
      // playTrack()/audio_play call. Apply the committed choice from the
      // chain-preload trigger above, not a fresh pick (which could disagree
      // with what the engine actually chained under shuffle/repeat).
      const finishedTrack = s.queue[s.currentIndex];
      const committed = s._committedNext;
      const duration = Math.floor(payload.duration ?? 0);
      let newIndex = s.currentIndex;
      if (committed) {
        const atCommittedIndex = s._committedNextIndex != null ? s.queue[s._committedNextIndex] : undefined;
        newIndex = atCommittedIndex?.id === committed.id
          ? s._committedNextIndex!
          : s.queue.findIndex((t) => t.id === committed.id);
        if (newIndex === -1) newIndex = s.currentIndex;
      }
      useStore.setState({
        currentIndex: newIndex,
        ...positionPatch(0),
        duration,
        playing: true,
        _committedNext: null,
        _committedNextIndex: null,
        _chainedForTrackId: null,
      });
      // The track that just finished played out in full — always counts as
      // a real play, unlike playTrack's threshold-gated manual-switch case.
      if (finishedTrack) scrobble(finishedTrack, true);
      if (committed) scrobble(committed, false);
      // Gapless auto-advance never goes through playTrack (this event *is*
      // the advance — local has already started the new track by the time
      // this fires), so it needs its own cast-relay call to keep a
      // connected device following along. No gapless equivalent exists on
      // the cast side (loadMedia is a discrete "load and play" call, not a
      // preloaded chain), so there's an inherent brief gap here that local
      // playback doesn't have — same limitation the old app's single-
      // track-at-a-time relay design already accepted.
      if (s.castConnected) {
        const newTrack = s.queue[newIndex];
        if (newTrack) {
          api.castPlayTrack({
            trackId: newTrack.id, title: newTrack.title, artist: newTrack.artist,
            coverId: newTrack.cover_id, format: newTrack.format, positionSecs: 0,
          }).catch(() => {});
        }
      }
      break;
    }
    case "ended": {
      // Only reached at true queue exhaustion — chain commits happen ~30s
      // ahead, so there's nothing left to advance to. The track that just
      // ended played out in full, so it always counts as a real play.
      const finishedTrack = s.queue[s.currentIndex];
      if (finishedTrack) scrobble(finishedTrack, true);
      if (s.castConnected) {
        // While casting there is no chain (see above), so the end of a track
        // is where the queue advances — through playTrack, which starts the
        // cast stream and local playback together.
        const picked = computeNextTrack(s.queue, s.currentIndex, s.shuffle, s.repeat);
        if (picked) {
          s.playTrack(picked.track, s.queue, { local: true });
          break;
        }
        api.castStop();
      }
      // The sink played out its source fully — same "resume() is a no-op"
      // situation stop() leaves behind, so playPause() must restart via
      // playTrack rather than resume.
      useStore.setState({ playing: false, _stopped: true });
      break;
    }
    case "error": {
      console.error("[audio]", payload.message);
      useStore.setState({ playing: false, _stopped: true });
      break;
    }
  }
}

platform.onAudioEvent(handleAudioEvent);

// Reconciles the single active cast session's state, pushed from
// castManager.ts — structured like handleAudioEvent above (module-scope,
// reads/writes via useStore directly, since it runs outside any
// component/action context). `playing`/`currentTime`/`duration` stay
// local-engine-authoritative throughout (see handleAudioEvent above) — cast
// is a second, independent output, not a takeover, so its own reported
// transport state only ever updates castVolume here, never the shared
// playback-position fields local's own scrubber/play-pause icon reflect.
function handleCastEvent(payload: CastPush) {
  switch (payload.kind) {
    case "connected":
      useStore.setState({
        castConnected: true,
        castDevice: payload.device,
        castSyncOffsetMs: loadCastSyncOffset(payload.device),
      });
      break;
    case "status":
      useStore.setState({ castVolume: Math.round(payload.volume * 100) });
      break;
    case "ended":
      // Deliberately a no-op — local's own track_switched/ended handling
      // (handleAudioEvent above) already drives queue advancement and
      // relays the next track to cast itself. Reacting to the *device's*
      // end-of-track here too would double-advance the queue whenever the
      // two happen to finish within the same tick of each other.
      break;
    case "remote": {
      // Something done on the cast device itself (the Apple TV remote). The
      // device only *asks*; local playback and the cast stream are ours to
      // change, through the same actions the player's own controls use.
      const s = useStore.getState();
      if (payload.command === "play" && !s.playing) s.playPause();
      else if (payload.command === "pause" && s.playing) s.playPause();
      else if (payload.command === "next") s.next();
      else if (payload.command === "seek" && payload.position !== undefined) s.setCurrentTime(payload.position);
      break;
    }
    case "disconnected":
    case "error":
      if (payload.kind === "error") console.error("[cast]", payload.message);
      // Doesn't touch `playing` — local keeps running unaffected by the
      // cast session dropping.
      useStore.setState({ castConnected: false, castDevice: null });
      break;
  }
}

platform.onCastStatus(handleCastEvent);

// Live-refreshes the picker's device list when castManager.ts's background
// rescan (triggered by discoverCastDevices finding its cache stale) resolves
// — the picker itself doesn't need to be open/polling for this.
platform.onCastDevices((devices) => useStore.setState({ castDevices: devices }));
platform.onCastScanning((scanning) => useStore.setState({ castScanning: scanning }));

// ── Window title ─────────────────────────────────────────────────────────
// Matches the old app's update_window_title (player/mixins/visuals.py):
// "(Playing|Paused) [i/total] Title — Artist" while a track is loaded, else
// "Icosahedron {version}". Electron syncs the title bar to `document.title`
// automatically (no page-title-updated override is installed in main), so
// setting it here is enough — no IPC round-trip needed.
let idleTitle = "Icosahedron";
api.getAppVersion().then((v) => { idleTitle = `Icosahedron ${v}`; updateWindowTitle(); }).catch(() => {});

let lastTitleKey = "";
function updateWindowTitle() {
  const { queue, currentIndex, playing } = useStore.getState();
  const track = currentIndex >= 0 ? queue[currentIndex] : undefined;
  const key = track ? `${track.id}|${playing}|${currentIndex}|${queue.length}` : "idle";
  if (key === lastTitleKey) return;
  lastTitleKey = key;
  document.title = track
    ? `(${playing ? "Playing" : "Paused"}) [${currentIndex + 1}/${queue.length}] ${track.title} — ${track.artist}`
    : idleTitle;
}
useStore.subscribe(updateWindowTitle);
updateWindowTitle();

// Save the session once on the way out, matching the old app's single
// closeEvent()-triggered save rather than continuously autosaving.
window.addEventListener("beforeunload", () => useStore.getState().persistSession());

// One-time migration: earlier builds stored url/username/password as plain
// JSON under this key. Move it into the OS-backed store instead
// (electron/main/credentials.ts) and remove the plaintext copy, so it
// doesn't just sit there unused on disk forever — and so the user isn't
// forced to re-enter their password once just because the storage
// mechanism changed underneath them.
(async () => {
  try {
    const raw = localStorage.getItem("icosahedron_creds");
    if (!raw) return;
    const { url, user, pass } = JSON.parse(raw);
    if (url && user && pass) {
      const profile = await api.saveServer({ name: hostLabel(url), url, username: user, password: pass });
      await api.setActiveServer(profile.id);
    }
  } catch {
    // best-effort — worst case the user just has to log in again
  } finally {
    try { localStorage.removeItem("icosahedron_creds"); } catch { /* best-effort */ }
  }
})();

// Auto-reconnect on startup if a server profile was marked active (main
// process handles the whole thing — reads the encrypted file, decrypts,
// pings — the plaintext password never comes back over IPC here, matching
// main.py's "trust saved credentials and open immediately" step).
export async function tryAutoConnect() {
  await useStore.getState().loadServers();
  api.lastfmPublicApiKey().then((key) => useStore.setState({ lastfmPublicApiKey: key })).catch(() => {});
  // Re-arm the engine with the persisted EQ settings — the engine process
  // starts flat every launch, the renderer owns the saved state.
  pushEq(useStore.getState);
  // Last.fm is scoped per server profile (electron/main/lastfmSession.ts) —
  // hydrate as soon as the active profile id is known, independent of
  // tryAutoConnectSaved's slower network ping to Navidrome below (that one
  // might fail or find nothing; Last.fm's own state shouldn't wait on it).
  const activeServerIdPromise = api.getActiveServerId();
  activeServerIdPromise.then((activeServerId) =>
    api.lastfmGetConnection(activeServerId ?? LASTFM_DEFAULT_SERVER_KEY)
  ).then((conn) => useStore.getState().setLastfmConnection(conn)).catch(() => {});
  const [result, activeServerId] = await Promise.all([api.tryAutoConnectSaved(), activeServerIdPromise]);
  if (!result) return;
  // The first look (above) came before the sign-in finished: a Last.fm connection that is kept on the sync
  // server cannot be asked for until the app is signed in, so ask again now.
  const lastfmKey = activeServerId ?? LASTFM_DEFAULT_SERVER_KEY;
  useStore.setState({
    connected: true,
    offline: !!result.offline,
    offlineReason: result.reason ?? "network",
    ...(result.offline ? { activeTab: "downloads" as Tab, navHistory: [{ tab: "downloads" as Tab }], navPos: 0 } : {}),
    serverUrl: result.url,
    username: result.username,
    activeServerId,
      coverUrl: (coverId, size = 200) => platform.coverUrl(coverId, size),
  });
  api.lastfmGetConnection(lastfmKey).then((conn) => useStore.getState().setLastfmConnection(conn)).catch(() => {});
  listenBrainz.getConnection().then((conn) => useStore.getState().setListenBrainzConnection(conn));
  try {
    await useStore.getState().restoreSession();
  } catch { /* a failed session restore shouldn't be treated as a bad-credentials error */ }
  useStore.getState().loadBpmCache();
}
