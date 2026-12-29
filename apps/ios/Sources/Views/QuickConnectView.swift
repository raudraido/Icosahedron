import SwiftUI

/// Settings > Quick Connect: sign another device in with the six-digit code it shows; a server
/// administrator also switches the feature on and off here.
struct QuickConnectSettingsView: View {
    @Environment(AppModel.self) private var app
    @State private var loaded = false
    @State private var qcEnabled = false
    @State private var qcCanChange = false
    @State private var qcFromEnv = false
    @State private var qcCode = ""
    @State private var qcMessage: String?
    @State private var qcBusy = false

    var body: some View {
        List {
            if qcEnabled || qcCanChange {
                Section {
                    if qcCanChange {
                        Toggle("Allow devices to sign in with a code", isOn: Binding(
                            get: { qcEnabled },
                            set: { v in Task { await setQuickConnect(v) } }
                        ))
                    }
                    if qcFromEnv {
                        Text("Switched by the server's environment (QUICK_CONNECT), not from here.").font(.footnote).foregroundStyle(.secondary)
                    }
                    if qcEnabled {
                        TextField("123456", text: $qcCode)
                            .keyboardType(.numberPad)
                            .onChange(of: qcCode) { _, v in qcCode = String(v.filter(\.isNumber).prefix(6)) }
                        Button("Authorize") { Task { await authorizeQuickConnect() } }
                            .disabled(qcCode.count != 6 || qcBusy)
                        if let qcMessage { Text(qcMessage).font(.footnote).foregroundStyle(.secondary) }
                    }
                } footer: {
                    Text("A TV or another device shows a six-digit code. Enter it here to sign that device in with your account.")
                }
            } else if loaded {
                Text("Quick Connect is switched off on this server. A server administrator can switch it on.")
                    .foregroundStyle(.secondary)
            }
        }
        .navigationTitle("Quick Connect")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await loadQuickConnect()
            loaded = true
        }
    }

    /// Quick Connect: the code entry when the server has it on; the switch for a server administrator.
    private func loadQuickConnect() async {
        guard let r = try? await app.client?.engine("GET", "/quickconnect/settings"), r.status == 200,
              let o = try? JSONSerialization.jsonObject(with: r.data) as? [String: Any] else { return }
        qcEnabled = (o["enabled"] as? Bool) ?? false
        qcCanChange = (o["canChange"] as? Bool) ?? false
        qcFromEnv = (o["source"] as? String) == "env"
    }

    private func setQuickConnect(_ on: Bool) async {
        guard let r = try? await app.client?.engine("PUT", "/quickconnect/settings", json: ["enabled": on]), r.status == 200,
              let o = try? JSONSerialization.jsonObject(with: r.data) as? [String: Any] else { return }
        qcEnabled = (o["enabled"] as? Bool) ?? on
    }

    private func authorizeQuickConnect() async {
        qcBusy = true
        defer { qcBusy = false }
        let code = qcCode
        qcCode = ""
        guard let r = try? await app.client?.engine("POST", "/quickconnect/authorize", json: ["code": code]) else {
            qcMessage = String(localized: "The sync server is not reachable.")
            return
        }
        switch r.status {
        case 200: qcMessage = String(localized: "Done: the device is signing in.")
        case 404: qcMessage = String(localized: "That code is not known (it may have expired). Check the code on the device's screen.")
        case 409: qcMessage = String(localized: "That code was already used.")
        case 429: qcMessage = String(localized: "Too many wrong codes. Wait a minute.")
        default: qcMessage = String(localized: "Something went wrong.")
        }
    }
}
