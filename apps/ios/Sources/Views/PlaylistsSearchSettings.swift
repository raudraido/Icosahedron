import SwiftUI

struct PlaylistsList: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        List {
            ForEach(app.playlists) { p in
                // The destination is given here, not looked up by value in the stack: from Home's See All the
                // lookup did not fire (the tap only flickered), as Home rebuilds while playlists load.
                NavigationLink {
                    PlaylistScreen(playlist: p)
                } label: {
                    HStack(spacing: 12) {
                        CoverImage(id: p.coverArt, size: 100)
                            .frame(width: 48, height: 48).clipShape(RoundedRectangle(cornerRadius: 6))
                        VStack(alignment: .leading) {
                            Text(p.name)
                            Text("\(p.songCount) tracks").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                .contextMenu {
                    CollectionMenuItems(kind: "playlist", id: p.id, name: p.name, subtitle: "\(p.songCount) tracks", coverArt: p.coverArt, playlist: p)
                }
                .swipeActions(edge: .trailing) {
                    Button(role: .destructive) { app.deletePlaylist(p) } label: { Label("Delete", systemImage: "trash") }
                    Button { app.renamePlaylist(p) } label: { Label("Rename", systemImage: "pencil") }.tint(.blue)
                }
            }
            if app.playlists.isEmpty { Text("No playlists yet").foregroundStyle(.secondary) }
        }
        .listStyle(.plain)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { app.newPlaylist() } label: { Image(systemName: "plus") }
            }
        }
        .task { await app.refreshPlaylists() }
        .refreshable { await app.refreshPlaylists() }
    }
}

struct PlaylistScreen: View {
    @Environment(AppModel.self) private var app
    let playlist: Playlist

    var body: some View {
        TrackListScreen(title: playlist.name, loader: { try await app.client?.playlistTracks(playlist.id) ?? [] }, playlist: playlist)
    }
}

struct SearchView: View {
    @Environment(AppModel.self) private var app
    @State private var query = ""
    @State private var artists: [Artist] = []
    @State private var albums: [Album] = []
    @State private var tracks: [Track] = []

    var body: some View {
        NavigationStack {
            List {
                if !artists.isEmpty {
                    Section("Artists") {
                        ForEach(artists) { a in NavigationLink(value: a) { Text(a.name) } }
                    }
                }
                if !albums.isEmpty {
                    Section("Albums") {
                        ForEach(albums) { a in
                            NavigationLink(value: a) {
                                VStack(alignment: .leading) {
                                    Text(a.name)
                                    Text(a.artist).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
                if !tracks.isEmpty {
                    Section("Tracks") {
                        ForEach(Array(tracks.enumerated()), id: \.offset) { i, t in
                            Button { app.play(tracks, at: i) } label: { TrackRow(track: t, showCover: true) }
                                .buttonStyle(.plain)
                        }
                    }
                }
            }
            .listStyle(.plain)
            .navigationTitle("Search")
            .searchable(text: $query, prompt: "Artists, albums, tracks")
            .libraryDestinations()
            .task(id: query) {
                let q = query.trimmingCharacters(in: .whitespaces)
                guard q.count >= 2 else { artists = []; albums = []; tracks = []; return }
                try? await Task.sleep(nanoseconds: 300_000_000)
                if Task.isCancelled { return }
                if let r = try? await app.client?.search(q) { (artists, albums, tracks) = (r.artists, r.albums, r.tracks) }
            }
        }
    }
}
