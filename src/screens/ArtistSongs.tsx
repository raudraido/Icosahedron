import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useStore } from "../store";
import { TrackTable } from "../components/TrackTable";
import { fetchArtistPlaybackTracks } from "./ArtistDetail";

/** "All songs" of an artist: the very list the page's Play button plays, as a song table. */
export function ArtistSongs({ artistId }: { artistId: string }) {
  const navBack = useStore((s) => s.navBack);
  const { data } = useQuery({ queryKey: ["artist-detail", artistId], queryFn: () => api.getArtist(artistId) });
  const name = data?.artist.name;
  const { data: tracks = [], isLoading } = useQuery({
    queryKey: ["artist-play-all", artistId],
    queryFn: () => fetchArtistPlaybackTracks(artistId, name!),
    enabled: !!name,
  });

  return (
    <div className="h-full flex flex-col" style={{ padding: 12, gap: 10, minHeight: 0 }}>
      <div className="flex items-center" style={{ gap: 12, minWidth: 0 }}>
        <button
          onClick={navBack}
          style={{ background: "transparent", border: "1px solid var(--border)", borderRadius: 6, padding: "4px 12px", color: "var(--text-primary)", cursor: "pointer", flexShrink: 0 }}
        >
          ‹ Back
        </button>
        <h1 className="truncate" style={{ color: "var(--text-primary)", fontSize: "var(--fs-title)", fontWeight: "var(--fw-emphasis)" }}>
          {name ? `All songs by ${name}` : "All songs"}
        </h1>
        {!isLoading && name && <span style={{ color: "var(--text-secondary)", fontSize: "var(--fs-secondary)", flexShrink: 0 }}>{tracks.length} songs</span>}
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        <TrackTable tracks={tracks} loading={isLoading || !name} viewKey="artist_songs" defaultSort={null} persistSort numColSource="position" />
      </div>
    </div>
  );
}
