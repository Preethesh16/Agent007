import AppKit
import Foundation
import NetworkExtension
import SystemExtensions

final class Manager: NSObject, NSApplicationDelegate, OSSystemExtensionRequestDelegate {
    private let filter = NEFilterManager.shared()
    private var group: String { Bundle.main.object(forInfoDictionaryKey: "Agent007PolicyAppGroup") as? String ?? "" }
    private var providerID: String { Bundle.main.object(forInfoDictionaryKey: "Agent007ProviderID") as? String ?? "" }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.activate(ignoringOtherApps: true)
        let menu = NSAlert()
        menu.messageText = "Agent007 network protection"
        menu.informativeText = "Install an approved signed endpoint policy or pause the existing filter."
        menu.addButton(withTitle: "Load signed policy")
        menu.addButton(withTitle: "Pause")
        menu.addButton(withTitle: "Cancel")
        switch menu.runModal() {
        case .alertFirstButtonReturn: loadPolicy()
        case .alertSecondButtonReturn: configure(enabled: false)
        default: NSApp.terminate(nil)
        }
    }

    private func loadPolicy() {
        let picker = NSOpenPanel()
        picker.allowsMultipleSelection = false
        picker.canChooseDirectories = false
        guard picker.runModal() == .OK, let source = picker.url else { NSApp.terminate(nil); return }
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        guard let raw = try? EndpointPolicyStore.readPolicy(at: source),
              let key = Bundle.main.object(forInfoDictionaryKey: "Agent007PolicyPublicKey") as? String,
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group),
              !providerID.isEmpty else { finish("The signed policy file, trust key, or app group could not be opened."); return }
        let versionKey = "agent007-policy-version"
        let currentVersion = (UserDefaults.standard.object(forKey: versionKey) as? NSNumber)?.int64Value ?? 0
        do {
            try EndpointPolicyStore(directory: container).install(raw, spki: key, now: now, legacyVersion: currentVersion)
        } catch EndpointPolicyStore.InstallError.invalidPolicy {
            finish("Choose a valid, unexpired signed policy."); return
        } catch EndpointPolicyStore.InstallError.olderPolicy {
            finish("Choose the current or a newer signed policy."); return
        } catch EndpointPolicyStore.InstallError.changedVersion {
            finish("This signed policy does not match the accepted version. Choose a newer signed policy."); return
        } catch EndpointPolicyStore.InstallError.busy {
            finish("The policy store is unavailable. Close other Agent007 Network Manager windows and retry."); return
        } catch { finish("Could not stage the policy in the application group."); return }
        let request = OSSystemExtensionRequest.activationRequest(forExtensionWithIdentifier: providerID, queue: .main)
        request.delegate = self
        OSSystemExtensionManager.shared.submitRequest(request)
    }

    func requestNeedsUserApproval(_ request: OSSystemExtensionRequest) {
        let alert = NSAlert()
        alert.messageText = "Approve Agent007 in System Settings"
        alert.informativeText = "macOS requires your approval before the content filter can be enabled."
        alert.runModal()
    }
    func request(_ request: OSSystemExtensionRequest, didFinishWithResult result: OSSystemExtensionRequest.Result) {
        if result == .willCompleteAfterReboot { finish("Restart macOS, then load the signed policy again."); return }
        configure(enabled: true)
    }
    func request(_ request: OSSystemExtensionRequest, didFailWithError error: Error) {
        finish("macOS did not activate the signed extension. Check its signing, entitlement and approval state.")
    }
    func request(_ request: OSSystemExtensionRequest, actionForReplacingExtension existing: OSSystemExtensionProperties,
                 withExtension ext: OSSystemExtensionProperties) -> OSSystemExtensionRequest.ReplacementAction {
        .replace
    }

    private func configure(enabled: Bool) {
        filter.loadFromPreferences { error in
            DispatchQueue.main.async {
                guard error == nil else { self.finish("Could not load macOS filter preferences."); return }
                if enabled {
                    if let existing = self.filter.providerConfiguration, existing.filterDataProviderBundleIdentifier != self.providerID {
                        self.finish("Another filter configuration is present. Review it in System Settings before enabling Agent007."); return
                    }
                    let options = NEFilterProviderConfiguration()
                    options.filterSockets = true
                    options.filterBrowsers = false
                    options.filterDataProviderBundleIdentifier = self.providerID
                    self.filter.providerConfiguration = options
                    self.filter.localizedDescription = "Agent007"
                } else if self.filter.providerConfiguration?.filterDataProviderBundleIdentifier != self.providerID {
                    self.finish("Agent007 has no active filter configuration."); return
                }
                self.filter.isEnabled = enabled
                self.filter.saveToPreferences { error in
                    DispatchQueue.main.async {
                        self.finish(error == nil ? (enabled ? "Agent007 network protection enabled." : "Agent007 network protection paused.")
                                                  : "Could not save macOS filter preferences.")
                    }
                }
            }
        }
    }

    private func finish(_ message: String) {
        let alert = NSAlert()
        alert.messageText = message
        alert.runModal()
        NSApp.terminate(nil)
    }
}

let delegate = Manager()
let application = NSApplication.shared
application.setActivationPolicy(.regular)
application.delegate = delegate
application.run()
