import SwiftUI

/// Settings > Sync Server: the connection, this phone's name, what this phone keeps in sync
/// and what the engine stores. Design: docs/sync-settings.md.
struct SyncSettingsView: View {
    @Environment(AppModel.self) private var app
    @AppStorage(SyncModel.Switch.playback.rawValue) private var playback = true
    @AppStorage(SyncModel.Switch.equalizer.rawValue) private var equalizer = true
    @AppStorage(SyncModel.Switch.lyrics.rawValue) private var lyrics = true
    @State private var nameDraft = ""
    @State private var confirm: ClearKind?

    private enum ClearKind: Identifiable {
        case queue, settings
        var id: Int { self == .queue ? 0 : 1 }
    }

    var body: some View {
        let sync = app.sync
        List {
            Section("Connection") {
                LabeledContent("Server", value: app.client?.baseURL.host ?? "")
                LabeledContent("Status", value: statusText(sync.status))
                Text("The sync server is the address you signed in with. To use a different one, sign out and sign in with it.")
                    .font(.footnote).foregroundStyle(.secondary)
            }

            if sync.status == "online" {
                Section("This phone") {
                    HStack {
                        TextField("Name", text: $nameDraft)
                            .onSubmit { saveName() }
                        Button("Save") { saveName() }
                            .disabled(nameDraft.trimmingCharacters(in: .whitespaces).isEmpty || nameDraft == (sync.name ?? ""))
                    }
                }

                Section {
                    Toggle("Playback and remote control", isOn: $playback)
                        .onChange(of: playback) { _, _ in sync.switchChanged(.playback) }
                    Toggle("Equalizer", isOn: $equalizer)
                        .onChange(of: equalizer) { _, _ in sync.switchChanged(.equalizer) }
                    Toggle("Lyrics source", isOn: $lyrics)
                        .onChange(of: lyrics) { _, _ in sync.switchChanged(.lyrics) }
                } header: {
                    Text("What this phone keeps in sync")
                } footer: {
                    Text("Playback off: the other players do not see this phone and cannot control it. Theme, library layout and BPM belong to the desktop and web apps and are not changed from here.")
                }

                Section {
                    Button("Clear stored queue", role: .destructive) { confirm = .queue }
                    Button("Clear shared preferences", role: .destructive) { confirm = .settings }
                } header: {
                    Text("Server data")
                } footer: {
                    Text("What the sync server stores for your account. Clearing does not touch anything on your players.")
                }
            }
        }
        .navigationTitle("Sync Server")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { nameDraft = sync.name ?? "" }
        .onChange(of: sync.name) { _, new in nameDraft = new ?? "" }
        .confirmationDialog(
            confirm == .queue ? String(localized: "Clear the stored queue?") : String(localized: "Clear the shared preferences?"),
            isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }),
            titleVisibility: .visible
        ) {
            Button("Clear", role: .destructive) {
                switch confirm {
                case .queue: sync.clearServerData(state: true)
                case .settings: sync.clearServerData(settings: true)
                case nil: break
                }
                confirm = nil
            }
        }
    }

    private func saveName() {
        let n = nameDraft.trimmingCharacters(in: .whitespaces)
        if !n.isEmpty { app.sync.rename(app.sync.deviceId, to: n) }
    }

    private func statusText(_ s: String) -> String {
        switch s {
        case "online": return String(localized: "Connected")
        case "connecting": return String(localized: "Connecting…")
        default: return String(localized: "Sync server not reachable")
        }
    }
}
