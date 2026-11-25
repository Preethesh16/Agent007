import Foundation
import NetworkExtension

final class FilterDataProvider: NEFilterDataProvider {
    private let state = NSLock()
    private var policy: EndpointSnapshot?
    private var latestFloor: EndpointPolicyFloor?
    private var refreshedAt: Int64 = 0
    private let trustKey = Bundle.main.object(forInfoDictionaryKey: "Agent007PolicyPublicKey") as? String
    private let appGroup = Bundle.main.object(forInfoDictionaryKey: "Agent007PolicyAppGroup") as? String

    override func startFilter(completionHandler: @escaping (Error?) -> Void) {
        completionHandler(nil)
    }

    override func stopFilter(with reason: NEProviderStopReason, completionHandler: @escaping () -> Void) {
        state.lock()
        policy = nil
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
        return policy?.blocks(address: address, now: now) == true ? .drop() : .allow()
    }

    private func refresh(now: Int64) {
        refreshedAt = now
        guard let trustKey, let appGroup,
              let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup),
              let next = EndpointPolicyStore(directory: container).active(spki: trustKey, now: now),
              latestFloor?.accepts(next.floor) != false
        else { policy = nil; return }
        policy = next.snapshot
        latestFloor = next.floor
    }
}
