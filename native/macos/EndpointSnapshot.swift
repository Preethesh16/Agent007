import CryptoKit
import Darwin
import Foundation

struct SignedSnapshot: Decodable {
    let payload: Data
    let signature: Data
}

struct EndpointSnapshot: Decodable {
    struct Rule: Decodable {
        let kind: String
        let target: String
        let expiresAt: Int64
        let source: String
    }
    let version: Int64
    let expiresAt: Int64
    let rules: [Rule]

    static func read(_ data: Data, spki: String, now: Int64) -> Self? {
        let prefix = Data([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00])
        guard data.count <= 768_256,
              let der = Data(base64Encoded: spki), der.count == 44, der.starts(with: prefix),
              let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: der.suffix(32)),
              let envelope = try? JSONDecoder().decode(SignedSnapshot.self, from: data),
              publicKey.isValidSignature(envelope.signature, for: envelope.payload),
              let snapshot = try? JSONDecoder().decode(Self.self, from: envelope.payload),
              snapshot.version > 0, snapshot.expiresAt > now, snapshot.rules.count <= 100,
              snapshot.rules.allSatisfy({ $0.expiresAt <= snapshot.expiresAt && !$0.source.isEmpty }) else {
            return nil
        }
        return snapshot
    }
}

func numericEndpoint(_ source: String) -> Data? {
    var v4 = in_addr()
    var v6 = in6_addr()
    if source.withCString({ inet_pton(AF_INET, $0, &v4) }) == 1 {
        return Data(bytes: &v4, count: MemoryLayout<in_addr>.size)
    }
    if source.withCString({ inet_pton(AF_INET6, $0, &v6) }) == 1 {
        return Data(bytes: &v6, count: MemoryLayout<in6_addr>.size)
    }
    return nil
}

