import Foundation
import NetworkExtension

final class FilterDataProvider: NEFilterDataProvider {
    private let state = NSLock()
    private var policy: EndpointSnapshot?
    private var policyBytes: Data?
    private var latestVersion: Int64 = 0
    private var refreshedAt: Int64 = 0
    private let trustKey = Bundle.main.object(forInfoDictionaryKey: "Agent007PolicyPublicKey") as? String
    private let appGroup = Bundle.main.object(forInfoDictionaryKey: "Agent007PolicyAppGroup") as? String

    override func startFilter(completionHandler: @escaping (Error?) -> Void) {
        completionHandler(nil)
    }

    override func stopFilter(with reason: NEProviderStopReason, completionHandler: @escaping () -> Void) {
        state.lock()
        policy = nil
        policyBytes = nil
        refreshedAt = 0
        state.unlock()
        completionHandler()
    }

    override func handleNewFlow(_ flow: NEFilterFlow) -> NEFilterNewFlowVerdict {
        guard flow.direction == .outbound,
              let socket = flow as? NEFilterSocketFlow,
              let endpoint = socket.remoteEndpoint as? NWHostEndpoint,
              let address = numericEndpoint(endpoint.hostname) else { return .allow() }
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        state.lock()
        defer { state.unlock() }
        if now < refreshedAt || now - refreshedAt >= 1000 { refresh(now: now) }
        guard let policy, policy.expiresAt > now else { return .allow() }
        let matching = policy.rules.contains {
            $0.kind == "ip" && $0.expiresAt > now && numericEndpoint($0.target) == address
        }
        return matching ? .drop() : .allow()
    }

    private func refresh(now: Int64) {
        refreshedAt = now
        guard let trustKey, let appGroup,
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup),
              let file = try? FileHandle(forReadingFrom: container.appendingPathComponent("agent007-policy.json"))
        else { policy = nil; return }
        defer { try? file.close() }
        guard let bytes = try? file.read(upToCount: 768_257), bytes.count <= 768_256,
              let next = EndpointSnapshot.read(bytes, spki: trustKey, now: now),
              next.version > latestVersion || next.version == latestVersion && bytes == policyBytes
        else { policy = nil; return }
        policy = next
        policyBytes = bytes
        latestVersion = next.version
    }
}
