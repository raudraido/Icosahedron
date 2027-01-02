import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useStore, currentPlayStartedSec } from "../store";
import { api, Playlist } from "../lib/api";
import { useDownloads } from "../lib/downloads";
import { getRecentTracks, formatRelativeTime, LastFmTrack } from "../lib/lastfm";
import { listenBrainz } from "../lib/listenbrainz";
import { NewPlaylistDialog } from "../screens/Playlists";
import { ArtistTokens, matchesArtistCredit } from "./ArtistTokens";
import { CoverArt } from "./CoverArt";
import { Icon } from "./Icon";
import { TetrisWidget } from "./TetrisWidget";
import { PongWidget } from "./PongWidget";
import { SpaceInvadersWidget } from "./SpaceInvadersWidget";
import { BreakoutWidget } from "./BreakoutWidget";
import { XonixWidget } from "./XonixWidget";
import { SnakeWidget } from "./SnakeWidget";
import { ContextMenu } from "./ContextMenu";
import { ScrollThumb } from "./ScrollThumb";
import { ResizeHandle } from "./ResizeHandle";
import { loadJSON, saveJSON } from "./TrackTable";

const LS_LEFT_PANEL_WIDTH = "icosahedron_left_panel_width";
const LEFT_PANEL_DEFAULT_WIDTH = 297;
const LEFT_PANEL_MIN_WIDTH = LEFT_PANEL_DEFAULT_WIDTH * 0.8;
const LEFT_PANEL_MAX_WIDTH = LEFT_PANEL_DEFAULT_WIDTH * 1.2;

const LS_RECENTLY_PLAYED_HEIGHT = "icosahedron_recently_played_height";
const LS_RECENTLY_PLAYED_COLLAPSED = "icosahedron_recently_played_collapsed";
const RECENTLY_PLAYED_DEFAULT_HEIGHT = 220;
const RECENTLY_PLAYED_MIN_HEIGHT = 80;
// Row height depends on the theme's fs-secondary/fs-small sizes (Settings >
// Theme Builder), so "10 rows" can't be a fixed pixel constant — it's
// measured live from the header label + one actual rendered row (see the
// ResizeObserver effect below) and only falls back to this guess before
// that first measurement lands.
const RECENTLY_PLAYED_MAX_HEIGHT_FALLBACK = 480;
const RECENTLY_PLAYED_MAX_ROWS = 10;

const LS_PLAYLISTS_HEIGHT = "icosahedron_left_panel_playlists_height";
const LS_PLAYLISTS_COLLAPSED = "icosahedron_left_panel_playlists_collapsed";
const PLAYLISTS_DEFAULT_HEIGHT = 220;
const PLAYLISTS_MIN_HEIGHT = 80;
const PLAYLISTS_MAX_HEIGHT_FALLBACK = 480;
const PLAYLISTS_MAX_ROWS = 10;

// "Recently Played" — Last.fm's own play history for whichever account is
// connected (Settings > Integrations > Last.fm), not Navidrome's. Entirely
// separate signal from the "Scrobble" toggle: this only ever reads, never
// writes, and works regardless of whether Navidrome's own server-side
// Last.fm relay is configured at all.
function RecentlyPlayed() {
  const apiKey = useStore((s) => s.lastfmPublicApiKey);
  const username = useStore((s) => s.lastfmConnectedUsername);
  // Three gates have to be on: lastfmConnected means an account is actually
  // linked (see Settings > Integrations > Last.fm's Connect flow),
  // lastFmEnabled is the Integrations-level "Recently Played" toggle
  // (only togglable once connected), lastFmSidebarVisible is the
  // purely-visual Appearance toggle layered on top of it.
  const lastfmConnected = useStore((s) => s.lastfmConnected);
  const lastFmEnabled = useStore((s) => s.lastFmEnabled);
  const sidebarVisible = useStore((s) => s.lastFmSidebarVisible);
  // ListenBrainz wins when both are on: it needs no developer key, so it keeps working when Last.fm's
  // API does not (see src/lib/listenbrainz.ts).
  const lbHistory = useStore((s) => s.lbConnected && s.lbHistoryEnabled);
  const lbUsername = useStore((s) => s.lbUsername);
  const lastfmOn = lastfmConnected && lastFmEnabled;
  const source: "listenbrainz" | "lastfm" | null = lbHistory ? "listenbrainz" : lastfmOn ? "lastfm" : null;
  const enabled = source !== null && sidebarVisible;
  // Local playback state, used only to derive the "now playing" row below —
  // see its comment for why.
  const lastfmScrobbleEnabled = useStore((s) => s.lastfmScrobbleEnabled);
  const currentTrack = useStore((s) => s.queue[s.currentIndex]);
  const playing = useStore((s) => s.playing);
  const playTrack = useStore((s) => s.playTrack);
  const addTrackNext = useStore((s) => s.addTrackNext);
  const addTrackToQueue = useStore((s) => s.addTrackToQueue);
  const navigateTo = useStore((s) => s.navigateTo);
  const openShareDialog = useStore((s) => s.openShareDialog);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; entry: LastFmTrack } | null>(null);
  const [height, setHeight] = useState(() => loadJSON(LS_RECENTLY_PLAYED_HEIGHT, RECENTLY_PLAYED_DEFAULT_HEIGHT));
  const [collapsed, setCollapsed] = useState(() => loadJSON(LS_RECENTLY_PLAYED_COLLAPSED, false));
  const listRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const firstRowRef = useRef<HTMLButtonElement>(null);
  const [maxHeight, setMaxHeight] = useState(RECENTLY_PLAYED_MAX_HEIGHT_FALLBACK);

  // Measures the actual rendered label-block height + one row's height
  // (both theme-font-size-dependent) so "10 rows max" tracks whatever font
  // size Settings > Theme Builder has set, instead of guessing a pixel
  // value that'd only be right for one specific size.
  useEffect(() => {
    const labelEl = labelRef.current;
    const rowEl = firstRowRef.current;
    if (!labelEl || !rowEl) return;
    function measure() {
      const next = labelEl!.offsetHeight + rowEl!.offsetHeight * RECENTLY_PLAYED_MAX_ROWS;
      setMaxHeight(next);
    }
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(labelEl);
    ro.observe(rowEl);
    return () => ro.disconnect();
  });

  // Font size changes (or a max-height that shrinks for any other reason)
  // shouldn't leave a stale, now-too-tall height in place.
  useEffect(() => {
    if (height > maxHeight) {
      setHeight(maxHeight);
      saveJSON(LS_RECENTLY_PLAYED_HEIGHT, maxHeight);
    }
  }, [height, maxHeight]);

  // Drag-to-resize handle below the list — a plain local `current` variable
  // (not a ref) is enough since it only needs to live for the duration of
  // one drag, captured fresh by each onResizeStart call.
  function onResizeStart(e: React.MouseEvent) {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = height;
    let current = startHeight;
    function onMove(ev: MouseEvent) {
      current = Math.max(RECENTLY_PLAYED_MIN_HEIGHT, Math.min(maxHeight, startHeight + (ev.clientY - startY)));
      setHeight(current);
    }
    function onUp() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      saveJSON(LS_RECENTLY_PLAYED_HEIGHT, current);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  // One page shape for both sources: `next` is what to ask for after this page (Last.fm: the next
  // page number, ListenBrainz: the timestamp to go back from), undefined at the end.
  const {
    data, fetchNextPage, hasNextPage, isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: source === "listenbrainz" ? ["listenbrainz-history", lbUsername] : ["lastfm-recent-tracks", apiKey, username],
    queryFn: async ({ pageParam }): Promise<{ tracks: LastFmTrack[]; next: number | undefined }> => {
      if (source === "listenbrainz") return listenBrainz.history(pageParam);
      const p = await getRecentTracks(apiKey, username ?? "", pageParam ?? 1, 50);
      return { tracks: p.tracks, next: p.page < p.totalPages ? p.page + 1 : undefined };
    },
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (lastPage) => lastPage.next,
    // Gated on the Settings > Playback toggle too, not just "are
    // credentials present" — no point polling every 30s for a list
    // the user has deliberately turned off.
    enabled: enabled && (source === "listenbrainz" ? Boolean(lbUsername) : Boolean(apiKey && username)),
    // Auto-refresh only while just the first page is loaded — an
    // infinite-query refetch re-requests every already-fetched page in
    // sequence, so once the user's scrolled several pages deep, a 30s
    // timer doing that would mean a burst of N requests every 30s instead
    // of one. Scrolling to the bottom still fetches more on demand either way.
    refetchInterval: (query) => (query.state.data ? (query.state.data.pages.length === 1 ? 30_000 : false) : 30_000),
    retry: false,
  });
  const tracks = data?.pages.flatMap((p) => p.tracks);
  // Last.fm's read API (user.getrecenttracks) can lag several seconds
  // behind its own write API, and behind our 30s poll's own timing — when
  // this app itself is the one reporting to Last.fm (Scrobble to Last.fm
  // is on and connected), we already know what's playing with zero network
  // dependency, so trust that instead of waiting on a round-trip that's
  // both slower and race-prone. Falls back to whatever Last.fm itself
  // reports whenever we can't make that claim locally (playing on a
  // different device, or this app is paused/stopped).
  const lbScrobbleEnabled = useStore((s) => s.lbConnected && s.lbScrobbleEnabled);
  const reportingFromHere = source === "listenbrainz" ? lbScrobbleEnabled : lastfmScrobbleEnabled && lastfmConnected;
  const liveNowPlaying: LastFmTrack | null = reportingFromHere && playing && currentTrack
    ? { name: currentTrack.title, artist: currentTrack.artist, album: currentTrack.album ?? "", nowPlaying: true, playedAt: null }
    : null;
  // A play is saved to the history half-way through the song, while it is still the row at the top: leave that
  // one out until the next song starts. It carries the time this play started, so earlier plays stay.
  const startedSec = currentPlayStartedSec();
  const isThisPlay = (t: LastFmTrack) => startedSec > 0 && t.playedAt != null
    && (Math.abs(t.playedAt - startedSec) <= 5 || (t.playedAt > startedSec && t.name.toLowerCase() === liveNowPlaying?.name.toLowerCase()));
  const displayTracks = liveNowPlaying ? [liveNowPlaying, ...(tracks ?? []).filter((t) => !t.nowPlaying && !isThisPlay(t))] : tracks;

  function handleScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const nearBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 40;
    if (nearBottom && hasNextPage && !isFetchingNextPage) fetchNextPage();
  }

  // Shared "find the real library Track behind this Last.fm history entry"
  // step — Last.fm only ever gives us free-text name/artist/album, so every
  // action (play, queue, right-click menu) needs this same search-then-match
  // round-trip before it has anything real to act on.
  async function resolveTrack(entry: LastFmTrack) {
    const result = await api.search(`${entry.artist} ${entry.name}`, 0, 0, 10);
    return result.tracks.find((t) =>
      t.title.toLowerCase() === entry.name.toLowerCase() && matchesArtistCredit(t.artist, entry.artist)
    ) ?? result.tracks[0];
  }

  async function withResolvedTrack(entry: LastFmTrack, key: string, action: (track: Awaited<ReturnType<typeof resolveTrack>>) => void) {
    setResolvingKey(key);
    try {
      const match = await resolveTrack(entry);
      if (match) action(match);
    } catch {
      // best-effort — a history entry that can't be found in the library
      // just doesn't do anything, no error dialog needed for a background list
    } finally {
      setResolvingKey(null);
    }
  }

  function handlePlay(entry: LastFmTrack, key: string) {
    withResolvedTrack(entry, key, (track) => track && playTrack(track, [track]));
  }

  // "Go to Artist" has no track match to lean on — Navidrome's own artist
  // search is the more direct (and often more reliable, since an artist-only
  // query has less to disagree on than a full title+artist track match) path.
  async function goToArtist(entry: LastFmTrack, key: string) {
    setResolvingKey(key);
    try {
      const result = await api.search(entry.artist, 5, 0, 0);
      const match = result.artists.find((a) => a.name.toLowerCase() === entry.artist.toLowerCase()) ?? result.artists[0];
      navigateTo(match ? { tab: "artists", artistId: match.id } : { tab: "artists", artistQuery: entry.artist });
    } catch {
      // best-effort
    } finally {
      setResolvingKey(null);
    }
  }

  // Not configured, toggled off, or nothing to show yet — renders nothing;
  // LeftPanel's own trailing flex-1 spacer (shared with PlaylistsPanel)
  // still anchors the art section/games below to the bottom either way.
  if (!enabled || !displayTracks?.length) return null;

  function toggleCollapsed() {
    setCollapsed((prev: boolean) => {
      const next = !prev;
      saveJSON(LS_RECENTLY_PLAYED_COLLAPSED, next);
      return next;
    });
  }

  return (
    <>
      <div className="flex flex-col" style={{ height: collapsed ? "auto" : height, flexShrink: 0, minHeight: 0, padding: "8px 8px 0" }}>
        <div
          ref={labelRef}
          onClick={toggleCollapsed}
          className="flex items-center justify-between"
          style={{ padding: "0 2px 6px", cursor: "pointer" }}
        >
          <span
            style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)", letterSpacing: 1, textTransform: "uppercase" }}
          >
            Recently Played
          </span>
          <div
            title={collapsed ? "Expand" : "Collapse"}
            className="flex items-center justify-center"
            style={{ width: 18, height: 18, borderRadius: 4 }}
          >
            <Icon src={collapsed ? "img/down_arrow.png" : "img/up_arrow.png"} size={10} style={{ background: "var(--text-secondary)" }} />
          </div>
        </div>
        {!collapsed && (
        <div className="flex-1" style={{ position: "relative", minHeight: 0 }}>
        <div ref={listRef} onScroll={handleScroll} className="h-full overflow-y-auto scroll-clean" style={{ minHeight: 0 }}>
          {displayTracks.map((t, i) => {
            const key = `${t.name}|${t.artist}|${t.playedAt ?? i}`;
            const resolving = resolvingKey === key;
            return (
              <button
                key={key}
                ref={i === 0 ? firstRowRef : undefined}
                onClick={() => handlePlay(t, key)}
                onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, entry: t }); }}
                disabled={resolving}
                className="flex flex-col w-full text-left"
                style={{
                  padding: "6px 8px", borderRadius: 6, cursor: resolving ? "default" : "pointer",
                  background: "transparent",
                }}
                onMouseEnter={(e) => { if (!resolving) e.currentTarget.style.background = "var(--hover-bg)"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
              >
                <div className="flex items-center" style={{ gap: 6 }}>
                  {t.nowPlaying && (
                    <div style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--accent)", flexShrink: 0 }} />
                  )}
                  <span className="truncate" style={{ color: "var(--text-primary)", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)" }}>
                    {t.name}
                  </span>
                </div>
                <div className="flex items-center" style={{ gap: 6, paddingLeft: t.nowPlaying ? 12 : 0 }}>
                  <div className="flex-1" style={{ minWidth: 0 }}>
                    <ArtistTokens name={t.artist} artistId={null} fontSize="var(--fs-small)" />
                  </div>
                  {t.playedAt != null && (
                    <span className="shrink-0" style={{ color: "var(--text-secondary)", fontSize: "var(--fs-small)", opacity: 0.6 }}>
                      {formatRelativeTime(t.playedAt)}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
          {isFetchingNextPage && (
            <div style={{ padding: "6px 8px", color: "var(--text-secondary)", fontSize: "var(--fs-small)", textAlign: "center" }}>
              Loading more…
            </div>
          )}
        </div>
        <ScrollThumb scrollRef={listRef} />
        </div>
        )}
      </div>

      {/* Drag-to-resize handle — same "thin strip, visible divider line
          inside it" affordance as TrackTable.tsx's column resizers, just
          the vertical (row-resize) equivalent. Nothing to resize while
          collapsed, so the handle (and the spacer below) stand in for the
          expanded view's height + resize-drag + trailing-spacer trio. */}
      {!collapsed && (
        <div
          onMouseDown={onResizeStart}
          className="flex items-center justify-center shrink-0"
          style={{ height: 10, margin: "0 8px", cursor: "row-resize" }}
        >
          <div style={{ width: "100%", height: 1, background: "var(--border)" }} />
        </div>
      )}

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={[
            { label: "Play Now", icon: "img/sub_play.png", onClick: () => withResolvedTrack(menu.entry, `${menu.entry.name}|${menu.entry.artist}`, (t) => t && playTrack(t, [t])) },
            { label: "Play Next", icon: "img/sub_next.png", onClick: () => withResolvedTrack(menu.entry, `${menu.entry.name}|${menu.entry.artist}`, (t) => t && addTrackNext(t)) },
            { label: "Add to Queue", icon: "img/queue.png", onClick: () => withResolvedTrack(menu.entry, `${menu.entry.name}|${menu.entry.artist}`, (t) => t && addTrackToQueue(t)) },
            "separator",
            { label: "Go to Artist", icon: "img/sub_artist.png", onClick: () => goToArtist(menu.entry, `${menu.entry.name}|${menu.entry.artist}`) },
            { label: "Share", icon: "img/share.png", onClick: () => withResolvedTrack(menu.entry, `${menu.entry.name}|${menu.entry.artist}`, (t) => t && openShareDialog({ id: t.id, type: "song", name: t.title })) },
          ]}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

// "Playlists" — same collapsible/resizable list mechanics as RecentlyPlayed
// above (drag-to-resize handle, collapse toggle, persisted height/collapsed
// state), just backed by the user's own Navidrome playlists instead of
// Last.fm history. Shares the ["playlists"] query key with Playlists.tsx so
// opening this panel doesn't duplicate that fetch.
function PlaylistsPanel() {
  const visible = useStore((s) => s.leftPanelPlaylistsVisible);
  const navigateTo = useStore((s) => s.navigateTo);
  const playTrack = useStore((s) => s.playTrack);
  const addTrackNext = useStore((s) => s.addTrackNext);
  const openShareDialog = useStore((s) => s.openShareDialog);
  const addTrackToQueue = useStore((s) => s.appendToQueue);
  const [menu, setMenu] = useState<{ x: number; y: number; playlist: Playlist } | null>(null);
  const downloads = useDownloads();
  const [height, setHeight] = useState(() => loadJSON(LS_PLAYLISTS_HEIGHT, PLAYLISTS_DEFAULT_HEIGHT));
  const [collapsed, setCollapsed] = useState(() => loadJSON(LS_PLAYLISTS_COLLAPSED, false));
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const labelRef = useRef<HTMLDivElement>(null);
  const firstRowRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [maxHeight, setMaxHeight] = useState(PLAYLISTS_MAX_HEIGHT_FALLBACK);
  const holdTimerRef = useRef<number | null>(null);
  const heldRef = useRef(false);
  const qc = useQueryClient();

  async function handleCreate(name: string, isPublic: boolean) {
    await api.createPlaylist(name, isPublic);
    qc.invalidateQueries({ queryKey: ["playlists"] });
    setCreateOpen(false);
  }

  const { data: playlists = [] } = useQuery({
    queryKey: ["playlists"],
    queryFn: () => api.getPlaylists(),
    enabled: visible,
  });

  useEffect(() => {
    const labelEl = labelRef.current;
    const rowEl = firstRowRef.current;
    if (!labelEl || !rowEl) return;
    function measure() {
      const next = labelEl!.offsetHeight + rowEl!.offsetHeight * PLAYLISTS_MAX_ROWS;
      setMaxHeight(next);
    }
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(labelEl);
    ro.observe(rowEl);
    return () => ro.disconnect();
  });

  useEffect(() => {
    if (height > maxHeight) {
      setHeight(maxHeight);
      saveJSON(LS_PLAYLISTS_HEIGHT, maxHeight);
    }
  }, [height, maxHeight]);

  function onResizeStart(e: React.MouseEvent) {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = height;
    let current = startHeight;
    function onMove(ev: MouseEvent) {
      current = Math.max(PLAYLISTS_MIN_HEIGHT, Math.min(maxHeight, startHeight + (ev.clientY - startY)));
      setHeight(current);
    }
    function onUp() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      saveJSON(LS_PLAYLISTS_HEIGHT, current);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function toggleCollapsed() {
    setCollapsed((prev: boolean) => {
      const next = !prev;
      saveJSON(LS_PLAYLISTS_COLLAPSED, next);
      return next;
    });
  }

  function openPlaylist(p: Playlist) {
    navigateTo({ tab: "playlists", playlist: p });
  }

  async function playPlaylist(p: Playlist, andThen?: (tracks: Awaited<ReturnType<typeof api.getPlaylistTracks>>) => void) {
    const tracks = await api.getPlaylistTracks(p.id).catch(() => []);
    if (!tracks.length) return;
    if (andThen) andThen(tracks);
    else playTrack(tracks[0], tracks);
  }

  async function shufflePlaylist(p: Playlist) {
    const tracks = await api.getPlaylistTracks(p.id).catch(() => []);
    if (!tracks.length) return;
    const shuffled = [...tracks];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    playTrack(shuffled[0], shuffled);
  }

  function clearHoldTimer() {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }

  function handlePlayIconMouseDown(e: React.MouseEvent, p: Playlist) {
    e.stopPropagation();
    heldRef.current = false;
    holdTimerRef.current = window.setTimeout(() => {
      heldRef.current = true;
      holdTimerRef.current = null;
      shufflePlaylist(p);
    }, 600);
  }
  function handlePlayIconMouseUp(e: React.MouseEvent, p: Playlist) {
    e.stopPropagation();
    const held = holdTimerRef.current === null && heldRef.current;
    clearHoldTimer();
    if (!held) playPlaylist(p);
  }

  if (!visible || !playlists.length) return null;

  return (
    <>
      <div className="flex flex-col" style={{ height: collapsed ? "auto" : height, flexShrink: 0, minHeight: 0, padding: "8px 8px 0" }}>
        <div
          ref={labelRef}
          onClick={toggleCollapsed}
          className="flex items-center justify-between"
          style={{ padding: "0 2px 6px", cursor: "pointer" }}
        >
          <span
            style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)", letterSpacing: 1, textTransform: "uppercase" }}
          >
            Playlists
          </span>
          <div className="flex items-center" style={{ gap: 4 }}>
            <div
              title="New Playlist"
              onClick={(e) => { e.stopPropagation(); setCreateOpen(true); }}
              className="flex items-center justify-center"
              style={{ width: 18, height: 18, borderRadius: 4 }}
            >
              <Icon src="img/add.png" size={11} style={{ background: "var(--text-secondary)" }} />
            </div>
            <div
              title={collapsed ? "Expand" : "Collapse"}
              className="flex items-center justify-center"
              style={{ width: 18, height: 18, borderRadius: 4 }}
            >
              <Icon src={collapsed ? "img/down_arrow.png" : "img/up_arrow.png"} size={10} style={{ background: "var(--text-secondary)" }} />
            </div>
          </div>
        </div>
        {createOpen && <NewPlaylistDialog onCreate={handleCreate} onCancel={() => setCreateOpen(false)} />}
        {!collapsed && (
        <div className="flex-1" style={{ position: "relative", minHeight: 0 }}>
        <div ref={listRef} className="h-full overflow-y-auto scroll-clean" style={{ minHeight: 0 }}>
          {playlists.map((p, i) => (
            <button
              key={p.id}
              ref={i === 0 ? firstRowRef : undefined}
              onClick={() => openPlaylist(p)}
              onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, playlist: p }); }}
              className="flex items-center w-full text-left"
              style={{ gap: 8, padding: "6px 8px", borderRadius: 6, cursor: "pointer", background: "transparent" }}
              onMouseEnter={(e) => { e.currentTarget.style.background = "var(--hover-bg)"; setHoveredId(p.id); }}
              onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; setHoveredId((cur) => (cur === p.id ? null : cur)); clearHoldTimer(); }}
            >
              <CoverArt coverId={p.cover_id} size={44} className="shrink-0" style={{ width: 44, height: 44, borderRadius: 4 }} />
              <div className="flex flex-col min-w-0 flex-1">
                <span className="truncate" style={{ color: "var(--text-primary)", fontSize: "var(--fs-secondary)", fontWeight: "var(--fw-emphasis)" }}>
                  {p.name}
                </span>
                <span className="truncate" style={{ color: "var(--text-secondary)", fontSize: "var(--fs-small)" }}>
                  {p.song_count} track{p.song_count === 1 ? "" : "s"}
                </span>
              </div>
              {hoveredId === p.id && (
                <div
                  role="button"
                  title="Play (hold to shuffle)"
                  onMouseDown={(e) => handlePlayIconMouseDown(e, p)}
                  onMouseUp={(e) => handlePlayIconMouseUp(e, p)}
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center justify-center shrink-0"
                  style={{ width: 22, height: 22, borderRadius: 4, cursor: "pointer", transition: "transform 120ms" }}
                  onMouseEnter={(e) => { e.currentTarget.style.transform = "scale(1.35)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.transform = "scale(1)"; }}
                >
                  <Icon src="img/sub_play.png" size={17} style={{ background: "var(--accent)" }} />
                </div>
              )}
              {hoveredId === p.id && (
                <div
                  role="button"
                  title="Add to Queue"
                  onClick={(e) => { e.stopPropagation(); playPlaylist(p, (tracks) => addTrackToQueue(tracks)); }}
                  className="flex items-center justify-center shrink-0"
                  style={{ width: 22, height: 22, borderRadius: 4, cursor: "pointer", marginRight: 6, transition: "transform 120ms" }}
                  onMouseEnter={(e) => { e.currentTarget.style.transform = "scale(1.35)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.transform = "scale(1)"; }}
                >
                  <Icon src="img/add_list.png" size={17} style={{ background: "var(--accent)" }} />
                </div>
              )}
            </button>
          ))}
        </div>
        <ScrollThumb scrollRef={listRef} />
        </div>
        )}
      </div>

      {!collapsed && (
        <div
          onMouseDown={onResizeStart}
          className="flex items-center justify-center shrink-0"
          style={{ height: 10, margin: "0 8px", cursor: "row-resize" }}
        >
          <div style={{ width: "100%", height: 1, background: "var(--border)" }} />
        </div>
      )}

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={[
            { label: "Play Now", icon: "img/sub_play.png", onClick: () => playPlaylist(menu.playlist) },
            { label: "Play Next", icon: "img/sub_next.png", onClick: () => playPlaylist(menu.playlist, (tracks) => tracks.forEach((t) => addTrackNext(t))) },
            { label: "Add to Queue", icon: "img/queue.png", onClick: () => playPlaylist(menu.playlist, (tracks) => addTrackToQueue(tracks)) },
            ...(downloads.supported ? [{
              label: downloads.hasCollection("playlist", menu.playlist.id) ? "Remove Download" : "Download", icon: "img/download.png",
              onClick: async () => {
                const p = menu.playlist;
                if (downloads.hasCollection("playlist", p.id)) return downloads.removeCollection("playlist", p.id);
                const tracks = await api.getPlaylistTracks(p.id).catch(() => []);
                if (tracks.length) await downloads.download(tracks, { kind: "playlist", id: p.id, name: p.name, subtitle: `${tracks.length} songs`, cover_id: p.cover_id });
              },
            }] : []),
            "separator",
            { label: "Open Playlist", icon: "img/sub_artist.png", onClick: () => openPlaylist(menu.playlist) },
            { label: "Share", icon: "img/share.png", onClick: () => openShareDialog({ id: menu.playlist.id, type: "playlist", name: menu.playlist.name }) },
          ]}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

type GameId = "tetris" | "pong" | "spaceInvaders" | "breakout" | "xonix" | "snake";

// Matches left_panel.qml's artTargetSize = leftPanel.width() - 16 (8px margin
// each side) — now derived from the panel's own (resizable) width instead of
// a fixed constant, so the art keeps filling the panel edge-to-edge at any
// width the user's dragged it to.

// 30×30 button matching the old app's ArrowButton (player/widgets.py:1988):
// chevron is 6px wide × 12px tall with a 2px stroke (drawn via QPainter.drawLine
// there; an SVG polyline gets the same result), always full opacity — enabled
// is the accent color (re-tinted via set_color(masterColor) in the old app,
// not the theme's plain text color), disabled swaps to a fixed #333 rather
// than fading via opacity. Hover fills the whole 30×30 box (12px radius,
// matching the button's own border-radius) with the theme's hover color.
export function NavArrow({ direction, disabled, onClick }: { direction: "left" | "right"; disabled: boolean; onClick: () => void }) {
  const color = disabled ? "#333333" : "var(--accent)";
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        width: 30, height: 30, flexShrink: 0,
        background: "transparent", border: "none", cursor: disabled ? "default" : "pointer",
        display: "flex", alignItems: "center", justifyContent: "center",
        borderRadius: 12,
        transition: "background 150ms",
      }}
      onMouseEnter={(e) => { if (!disabled) e.currentTarget.style.background = "var(--hover-bg)"; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
    >
      {/* Chevron drawn in SVG — matches paintEvent drawLine approach */}
      <svg width="8" height="14" viewBox="0 0 8 14" fill="none">
        {direction === "left" ? (
          <polyline points="7,1 1,7 7,13" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <polyline points="1,1 7,7 1,13" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        )}
      </svg>
    </button>
  );
}

export function LeftPanel() {
  const queue   = useStore((s) => s.queue);
  const idx     = useStore((s) => s.currentIndex);
  const track   = queue[idx] ?? null;
  const expanded = useStore((s) => s.sidebarArtExpanded);
  const toggleSidebarArt = useStore((s) => s.toggleSidebarArt);
  const [artHov, setArtHov] = useState(false);
  const [logoHovered, setLogoHovered] = useState(false);
  const [searchHandoff, setSearchHandoff] = useState("");
  const [panelWidth, setPanelWidth] = useState(() => loadJSON(LS_LEFT_PANEL_WIDTH, LEFT_PANEL_DEFAULT_WIDTH));
  const [panelResizing, setPanelResizing] = useState(false);
  const artSize = panelWidth - 8 * 2;

  function onPanelResizeStart(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = panelWidth;
    let current = startWidth;
    setPanelResizing(true);
    function onMove(ev: MouseEvent) {
      current = Math.max(LEFT_PANEL_MIN_WIDTH, Math.min(LEFT_PANEL_MAX_WIDTH, startWidth + (ev.clientX - startX)));
      setPanelWidth(current);
    }
    function onUp() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setPanelResizing(false);
      saveJSON(LS_LEFT_PANEL_WIDTH, current);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  // Server switcher — click opens a menu (see render below); the active
  // server, its saved siblings, and the switch/navigate actions all come
  // straight from the same multi-server store used by Settings > Servers.
  const servers = useStore((s) => s.servers);
  const activeServerId = useStore((s) => s.activeServerId);
  const switchServer = useStore((s) => s.switchServer);
  const navigateTo = useStore((s) => s.navigateTo);
  const openSpotlight = useStore((s) => s.openSpotlight);
  const username = useStore((s) => s.username);
  const [serverMenuPos, setServerMenuPos] = useState<{ x: number; y: number } | null>(null);
  const activeServer = servers.find((s) => s.id === activeServerId);
  const setServerLibrary = useStore((s) => s.setServerLibrary);
  // Library checklist for the active server's submenu — same source and
  // query key as Settings > Servers' LibraryPicker, so the two stay in sync.
  const { data: musicFolders = [] } = useQuery({
    queryKey: ["music-folders", activeServerId],
    queryFn: () => api.getMusicFolders(),
    enabled: !!activeServerId,
  });

  function toggleLibrary(folderId: string) {
    if (!activeServer) return;
    const ids = activeServer.musicFolderIds.includes(folderId)
      ? activeServer.musicFolderIds.filter((x) => x !== folderId)
      : [...activeServer.musicFolderIds, folderId];
    const names = ids.map((id) => musicFolders.find((f) => f.id === id)?.name ?? id);
    setServerLibrary(activeServer.id, ids, names);
  }

  // Easter egg — ported from the old app's 7-rapid-clicks-on-Home-tab
  // Tetris trigger (window.py:1066-1082), retargeted to 3 clicks on the
  // logo instead. Same 600ms "must be rapid" reset window. Now opens a game
  // picker next to the logo rather than jumping straight to Tetris, since
  // there's more than one game to choose from.
  const [activeGame, setActiveGame] = useState<GameId | null>(null);
  const [gameMenuPos, setGameMenuPos] = useState<{ x: number; y: number } | null>(null);
  const logoClickCountRef = useRef(0);
  const logoClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // ContextMenu closes itself on any outside `mousedown` (see ContextMenu.tsx),
  // which fires on the logo *before* this click handler's own `click` event
  // does — so by the time this runs, serverMenuPos has often already been
  // reset to null by that same click-to-close-again gesture, and toggling off
  // the (now stale) state would just reopen it. This mousedown captures
  // whether the menu was open *before* that same-click close happens, so the
  // click handler below can tell "was already open, this click is a close"
  // apart from "was closed, this click is an open".
  const menuWasOpenRef = useRef(false);
  function handleLogoMouseDown() {
    menuWasOpenRef.current = serverMenuPos !== null;
  }
  function handleLogoClick(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    // A plain click always toggles the server menu immediately (no delay —
    // this is the primary, everyday gesture and should feel instant). The
    // rapid-triple-click game-picker egg below rides along on the same
    // click stream; overlapping both menus on an intentional triple-click
    // is a harmless, rare edge case next to keeping the common case snappy.
    if (!menuWasOpenRef.current) setServerMenuPos({ x: rect.left, y: rect.bottom + 6 });

    logoClickCountRef.current += 1;
    if (logoClickTimerRef.current) clearTimeout(logoClickTimerRef.current);
    logoClickTimerRef.current = setTimeout(() => { logoClickCountRef.current = 0; }, 600);
    if (logoClickCountRef.current >= 4) {
      logoClickCountRef.current = 0;
      clearTimeout(logoClickTimerRef.current);
      setGameMenuPos({ x: rect.right + 8, y: rect.top });
    }
  }

  return (
    <div
      className="flex flex-col shrink-0"
      style={{ position: "relative", width: panelWidth, background: "var(--left-panel-bg)", borderRight: "1px solid var(--border)" }}
    >
      <ResizeHandle placement="right" dragging={panelResizing} onMouseDown={onPanelResizeStart} />

      {/* Header: just the logo now — nav arrows moved to the tab bar's left
          corner (App.tsx) so the tab row itself stays centered on the whole
          window instead of the remaining space next to these buttons.
          Entire row is still drag region. */}
      <div
        className="flex items-center shrink-0"
        data-tauri-drag-region
        style={{ height: 62, gap: 4, borderBottom: "1px solid var(--border)", paddingRight: 8 }}
      >
        {/* Logo: shahedron2 base + shahedron1 alpha-masked with accent —
            scales up slightly on hover so it reads as clickable (triple-click
            opens the game picker, see handleLogoClick above). */}
        <div
          onMouseDown={handleLogoMouseDown}
          onClick={handleLogoClick}
          onMouseEnter={() => setLogoHovered(true)}
          onMouseLeave={() => setLogoHovered(false)}
          style={{
            position: "relative", width: 46, height: 46, marginLeft: 8, flexShrink: 0,
            cursor: "pointer",
            transform: `scale(${logoHovered ? 1.12 : 1})`,
            transition: "transform 150ms cubic-bezier(0.34, 1.56, 0.64, 1)",
          }}
        >
          <img
            src="img/shahedron2.png"
            alt=""
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }}
          />
          <div
            style={{
              position: "absolute", inset: 0,
              background: "var(--accent)",
              WebkitMaskImage: "url(img/shahedron1.png)",
              WebkitMaskSize: "100% 100%",
              WebkitMaskRepeat: "no-repeat",
              maskImage: "url(img/shahedron1.png)",
              maskSize: "100% 100%",
              maskRepeat: "no-repeat",
            }}
          />
        </div>

        {/* Search bar — a real input, but only ever holds the very first
            keystroke: onChange immediately hands off to Spotlight (pre-filled,
            same openSpotlight(initialChar) mechanism GlobalHotkeys.tsx uses
            for "type anywhere" already) and clears itself, so the rest of
            the query is typed into Spotlight's own input with live results
            building as you go — not typed blind into this box first. */}
        <div
          className="flex items-center"
          style={{
            flex: 1, marginLeft: 10, height: 34, gap: 8, padding: "0 12px",
            background: "var(--card-bg)", border: "1px solid var(--border)", borderRadius: 8,
          }}
        >
          <Icon src="img/search.png" size={14} style={{ background: "var(--text-secondary)", flexShrink: 0 }} />
          <input
            value={searchHandoff}
            onChange={(e) => {
              const v = e.target.value;
              // Explicit state reset (not a hardcoded value="") — guarantees
              // this component re-renders and the input clears immediately,
              // rather than relying on openSpotlight() incidentally causing
              // one.
              setSearchHandoff("");
              if (v) openSpotlight(v);
            }}
            onClick={() => openSpotlight()}
            placeholder="Search…"
            className="w-full outline-none"
            style={{
              background: "transparent", border: "none", color: "var(--text-primary)",
              fontSize: "var(--fs-secondary)", cursor: "text",
            }}
          />
        </div>
      </div>

      <div className="flex flex-col flex-1" style={{ position: "relative", minHeight: 0 }}>
        <RecentlyPlayed />
        <PlaylistsPanel />

        {/* Absorbs whatever space the panels above don't use — shared by
            both since each now renders only its own fixed-height content. */}
        <div className="flex-1" />

        {/* Art section — collapsed (height 0, taking no layout space) by default.
            When expanded, it detaches from the flex flow and overlays the widgets
            above (Recently Played / Playlists) instead of being squeezed into
            whatever leftover space the flex-1 spacer above didn't use, with a
            scrim behind it so it reads as "temporarily on top" rather than a
            layout glitch. Collapsing (X button or footer thumbnail) removes both
            instantly. */}
        <div style={{ padding: expanded ? 0 : 8, flexShrink: 0, height: expanded ? 0 : undefined }}>
          {expanded && (
            <div
              onClick={() => { setArtHov(false); toggleSidebarArt(); }}
              style={{
                position: "absolute", inset: 0,
                backdropFilter: "blur(2px)", WebkitBackdropFilter: "blur(2px)",
                background: "color-mix(in srgb, var(--left-panel-bg) 55%, transparent)",
                zIndex: 20, cursor: "pointer",
              }}
            />
          )}
          {/* Hovering zooms the picture a little (the box keeps its size); a click anywhere on it closes it,
              like a click on the scrim around it. */}
          <div
            onMouseEnter={() => setArtHov(true)}
            onMouseLeave={() => setArtHov(false)}
            onClick={() => { setArtHov(false); toggleSidebarArt(); }}
            title={expanded ? "Close the big picture" : undefined}
            style={{
              position: expanded ? "absolute" : "relative",
              left: expanded ? 8 : undefined,
              bottom: expanded ? 8 : undefined,
              zIndex: 21,
              width: artSize,
              height: expanded ? artSize : 0,
              overflow: "hidden", borderRadius: 5, background: "#121212",
              boxShadow: expanded ? "0 8px 24px rgba(0,0,0,0.5)" : "none",
              cursor: expanded ? "pointer" : "default",
              transition: "height 250ms cubic-bezier(0.65, 0, 0.35, 1)",
            }}
          >
            <div style={{ width: "100%", height: "100%", transform: expanded && artHov ? "scale(1.05)" : "scale(1)", transition: "transform 200ms ease-out" }}>
              {track?.cover_id ? (
                <CoverArt coverId={track.cover_id} size={artSize} className="w-full h-full" />
              ) : (
                <div className="flex items-center justify-center w-full h-full" style={{ fontSize: Math.max(20, artSize * 0.3), color: "#333333" }}>
                  💿
                </div>
              )}
            </div>
          </div>
        </div>

        {activeGame === "tetris" && <TetrisWidget onClose={() => setActiveGame(null)} />}
        {activeGame === "pong" && <PongWidget onClose={() => setActiveGame(null)} />}
        {activeGame === "spaceInvaders" && <SpaceInvadersWidget onClose={() => setActiveGame(null)} />}
        {activeGame === "breakout" && <BreakoutWidget onClose={() => setActiveGame(null)} />}
        {activeGame === "xonix" && <XonixWidget onClose={() => setActiveGame(null)} />}
        {activeGame === "snake" && <SnakeWidget onClose={() => setActiveGame(null)} />}
      </div>

      {gameMenuPos && (
        <ContextMenu
          x={gameMenuPos.x}
          y={gameMenuPos.y}
          items={[
            { label: "Tetris", onClick: () => setActiveGame("tetris") },
            { label: "Pong", onClick: () => setActiveGame("pong") },
            { label: "Space Invaders", onClick: () => setActiveGame("spaceInvaders") },
            { label: "Breakout", onClick: () => setActiveGame("breakout") },
            { label: "Xonix", onClick: () => setActiveGame("xonix") },
            { label: "Snake", onClick: () => setActiveGame("snake") },
          ]}
          onClose={() => setGameMenuPos(null)}
        />
      )}

      {serverMenuPos && (
        <ContextMenu
          x={serverMenuPos.x}
          y={serverMenuPos.y}
          items={[
            {
              label: activeServer?.name ?? username ?? "Not connected",
              // Which of this server's libraries are being browsed — set in
              // Settings > Servers; this is just the readout.
              subtitle: activeServer
                ? (activeServer.musicFolderNames.length === 0 ? "All libraries"
                  : activeServer.musicFolderNames.length === 1 ? activeServer.musicFolderNames[0]
                  : "Multiple libraries")
                : undefined,
              icon: "img/navidrome.png",
              rawIcon: true,
              iconSize: 32,
              iconOffsetX: -6,
              submenu: [
                ...servers.map((s) => ({
                  label: s.name,
                  icon: "img/navidrome.png",
                  rawIcon: true,
                  color: s.id === activeServerId ? "var(--accent)" : undefined,
                  onClick: () => { if (s.id !== activeServerId) switchServer(s.id).catch(() => {}); },
                  // Active server (and only it — the others would need their
                  // own live connection to list folders): a library checklist
                  // submenu with the same toggle logic as Settings > Servers.
                  ...(s.id === activeServerId && musicFolders.length > 1 ? {
                    submenu: [
                      {
                        label: "All libraries",
                        checked: s.musicFolderIds.length === 0,
                        keepOpen: true,
                        onClick: () => setServerLibrary(s.id, [], []),
                      },
                      ...musicFolders.map((f) => ({
                        label: f.name,
                        checked: s.musicFolderIds.includes(f.id),
                        keepOpen: true,
                        onClick: () => toggleLibrary(f.id),
                      })),
                    ],
                  } : {}),
                })),
                "separator" as const,
                {
                  label: "Manage Servers",
                  icon: "img/settings.png",
                  onClick: () => navigateTo({ tab: "settings", settingsTab: "servers" }),
                },
              ],
            },
            "separator",
            {
              label: "Settings",
              icon: "img/settings.png",
              onClick: () => navigateTo({ tab: "settings" }),
            },
            {
              label: "Quit",
              icon: "img/sub_close.png",
              onClick: () => api.quitApp(),
            },
          ]}
          onClose={() => setServerMenuPos(null)}
        />
      )}
    </div>
  );
}
