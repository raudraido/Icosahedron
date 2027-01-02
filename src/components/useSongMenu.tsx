import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useStore } from "../store";
import { api, Track } from "../lib/api";
import { useDownloads } from "../lib/downloads";
import { useSync, syncActions } from "../lib/sync";
import { FAVORITE_PINK } from "../lib/theme";
import { ContextMenu, MenuEntry } from "./ContextMenu";
import { PromptDialog } from "./PromptDialog";
import { TrackInfoDialog } from "./TrackInfoDialog";

/** The right-click menu of a song, for lists that are not a TrackTable. Render `menu` once in the list. */
export function useSongMenu(onFavorite: (id: string, starred: boolean) => void) {
  const [open, setOpen] = useState<{ x: number; y: number; track: Track; list: Track[] } | null>(null);
  const [infoTrack, setInfoTrack] = useState<Track | null>(null);
  const [newPlaylistFor, setNewPlaylistFor] = useState<Track | null>(null);
  const qc = useQueryClient();
  const { data: playlists = [] } = useQuery({ queryKey: ["playlists"], queryFn: api.getPlaylists, enabled: !!open });

  function openMenu(e: React.MouseEvent, track: Track, list: Track[]) {
    e.preventDefault();
    setOpen({ x: e.clientX, y: e.clientY, track, list });
  }

  async function addTo(playlistId: string, track: Track) {
    await api.addTracksToPlaylist(playlistId, [track.id]);
    qc.invalidateQueries({ queryKey: ["playlists"] });
  }

  async function createPlaylistAndAdd(name: string) {
    const track = newPlaylistFor;
    setNewPlaylistFor(null);
    if (!track) return;
    const playlist = await api.createPlaylist(name);
    await addTo(playlist.id, track);
  }

  async function toggleFavorite(track: Track) {
    try {
      await api.setFavorite(track.id, !track.starred, "id");
      onFavorite(track.id, !track.starred);
      qc.invalidateQueries({ queryKey: ["starred"] });
    } catch { /* best-effort: the row keeps its old state */ }
  }

  async function openAlbum(track: Track) {
    if (!track.album_id) return;
    const album = await api.getAlbum(track.album_id);
    useStore.getState().navigateTo({ tab: "albums", album });
  }

  function build(track: Track, list: Track[]): MenuEntry[] {
    const store = useStore.getState();
    const { status, devices, deviceId } = useSync.getState();
    const others = status === "online" ? devices.filter((d) => d.deviceId !== deviceId) : [];
    const dl = useDownloads.getState();
    const kept = dl.has(track.id);
    return [
      { label: "Play Now", icon: "img/sub_play.png", onClick: () => store.playTrack(track, list) },
      { label: "Play Next", icon: "img/sub_next.png", onClick: () => store.addTrackNext(track) },
      { label: "Add to Queue", icon: "img/queue.png", onClick: () => store.addTrackToQueue(track) },
      ...(others.length ? [{
        label: "Add to Device Queue", icon: "img/queue.png",
        submenu: others.flatMap((d) => [
          { label: `${d.name}: Play Now`, icon: "img/sub_play.png", onClick: () => syncActions.enqueue(d.deviceId, [track], "now") },
          { label: `${d.name}: Play Next`, icon: "img/sub_next.png", onClick: () => syncActions.enqueue(d.deviceId, [track], "next") },
          { label: `${d.name}: Add to Queue`, icon: "img/queue.png", onClick: () => syncActions.enqueue(d.deviceId, [track], "end") },
        ]),
      }] : []),
      { label: "Go to Artist", icon: "img/sub_artist.png", disabled: !track.artist_id, onClick: () => track.artist_id && store.navigateTo({ tab: "artists", artistId: track.artist_id }) },
      { label: "Open Album", icon: "img/album.png", disabled: !track.album_id, onClick: () => openAlbum(track) },
      { label: "Start Radio", icon: "img/radio.png", onClick: () => store.startRadio(track) },
      { label: "Start a Mix from this", icon: "img/mix.png", disabled: !track.artist, onClick: () => store.startMixFrom({ kind: "artist", value: track.artist, id: track.artist_id ?? undefined }) },
      {
        label: "Add to Playlist", icon: "img/playlist.png",
        submenu: [
          { label: "New Playlist…", icon: "img/add.png", onClick: () => setNewPlaylistFor(track) },
          ...playlists.map((p) => ({ label: `${p.name}  (${p.song_count})`, icon: "img/playlist.png", onClick: () => addTo(p.id, track) })),
        ],
      },
      { label: "Get Info", icon: "img/info.png", onClick: () => setInfoTrack(track) },
      {
        label: track.starred ? "Remove from Favorites" : "Add to Favorites",
        icon: track.starred ? "img/heart_filled.png" : "img/heart.png",
        color: FAVORITE_PINK,
        onClick: () => toggleFavorite(track),
      },
      { label: "Share", icon: "img/share.png", onClick: () => store.openShareDialog({ id: track.id, type: "song", name: track.title }) },
      ...(dl.supported ? [{
        label: kept ? "Remove Download" : "Download", icon: "img/download.png",
        onClick: () => { void (kept ? dl.removeTracks([track.id]) : dl.download([track])); },
      }] : []),
    ];
  }

  const menu = (
    <>
      {open && <ContextMenu x={open.x} y={open.y} items={build(open.track, open.list)} onClose={() => setOpen(null)} />}
      {infoTrack && <TrackInfoDialog track={infoTrack} onClose={() => setInfoTrack(null)} />}
      {newPlaylistFor && (
        <PromptDialog title="New Playlist" placeholder="Playlist name" confirmLabel="Create" onSubmit={createPlaylistAndAdd} onCancel={() => setNewPlaylistFor(null)} />
      )}
    </>
  );
  return { openMenu, menu };
}
