import CryptoKit
import Darwin
import Foundation

private let largestSafePolicyInteger: Int64 = 9_007_199_254_740_991
private let mappedIPv4Prefix = [UInt8](repeating: 0, count: 10) + [255, 255]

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

        func isValid(snapshotDeadline: Int64) -> Bool {
            guard expiresAt >= -largestSafePolicyInteger, expiresAt <= snapshotDeadline,
                  source.utf16.count <= 250,
                  !source.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
            switch kind {
            case "ip": return numericEndpoint(target) != nil
            case "url":
                guard target.utf8.count <= 4096,
                      target.rangeOfCharacter(from: CharacterSet.whitespacesAndNewlines.union(.controlCharacters)) == nil,
                      let parts = URLComponents(string: target),
                      parts.scheme == "https" || parts.scheme == "http",
                      let host = parts.host, !host.isEmpty,
                      parts.user == nil, parts.password == nil, parts.fragment == nil,
                      parts.url != nil else { return false }
                return true
            default: return false
            }
        }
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
              envelope.payload.count <= 576_000, envelope.signature.count == 64,
              publicKey.isValidSignature(envelope.signature, for: envelope.payload),
              let snapshot = try? JSONDecoder().decode(Self.self, from: envelope.payload),
              snapshot.version > 0, snapshot.version <= largestSafePolicyInteger,
              snapshot.expiresAt > now, snapshot.expiresAt <= largestSafePolicyInteger, snapshot.rules.count <= 100,
              snapshot.rules.allSatisfy({ $0.isValid(snapshotDeadline: snapshot.expiresAt) }) else {
            return nil
        }
        return snapshot
    }

    func blocks(address: Data, now: Int64) -> Bool {
        expiresAt > now && rules.contains {
            $0.kind == "ip" && $0.expiresAt > now && numericEndpoint($0.target) == address
        }
    }
}

func numericEndpoint(_ source: String) -> Data? {
    guard (2...45).contains(source.utf8.count), source.utf8.allSatisfy({ byte in
        (48...57).contains(byte) || (65...70).contains(byte) || (97...102).contains(byte) || byte == 46 || byte == 58
    }) else { return nil }
    var v4 = in_addr()
    var v6 = in6_addr()
    if source.withCString({ inet_pton(AF_INET, $0, &v4) }) == 1 {
        return Data(bytes: &v4, count: MemoryLayout<in_addr>.size)
    }
    if source.withCString({ inet_pton(AF_INET6, $0, &v6) }) == 1 {
        let bytes = Data(bytes: &v6, count: MemoryLayout<in6_addr>.size)
        return bytes.starts(with: mappedIPv4Prefix) ? Data(bytes.suffix(4)) : bytes
    }
    return nil
}

