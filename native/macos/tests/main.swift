import Foundation
import CryptoKit

let input = CommandLine.arguments
precondition(input.count == 3, "Supply the signed demo policy and public-key files.")
let bytes = try Data(contentsOf: URL(fileURLWithPath: input[1]))
let key = try String(contentsOfFile: input[2], encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
let now = Int64(Date().timeIntervalSince1970 * 1000)
guard let verified = EndpointSnapshot.read(bytes, spki: key, now: now) else {
    fatalError("The Swift provider could not validate the Agent007 test policy.")
}
precondition(verified.rules.contains { $0.kind == "ip" && numericEndpoint($0.target) == numericEndpoint("192.0.2.200") })
precondition(verified.rules.contains { $0.kind == "ip" && numericEndpoint($0.target) == numericEndpoint("2001:db8::200") })
precondition(EndpointSnapshot.read(bytes, spki: key, now: verified.expiresAt) == nil)
guard var tampered = try JSONSerialization.jsonObject(with: bytes) as? [String: String] else {
    fatalError("Malformed fixture.")
}
tampered["payload"] = Data("{}".utf8).base64EncodedString()
let mutated = try JSONSerialization.data(withJSONObject: tampered)
precondition(EndpointSnapshot.read(mutated, spki: key, now: now) == nil)
precondition(numericEndpoint("example.test") == nil)
precondition(numericEndpoint("192.0.2.200\u{0}trailing") == nil)
precondition(numericEndpoint("192.0.2.200") == numericEndpoint("::ffff:192.0.2.200"))

func blocks(_ snapshot: EndpointSnapshot, _ address: String, _ at: Int64) -> Bool {
    guard let numeric = numericEndpoint(address) else { return false }
    return snapshot.blocks(address: numeric, now: at)
}
precondition(blocks(verified, "192.0.2.200", now))
precondition(blocks(verified, "::ffff:192.0.2.200", now))
precondition(blocks(verified, "2001:0db8:0:0:0:0:0:0200", now))
precondition(!blocks(verified, "192.0.2.201", now))
precondition(!blocks(verified, "2001:db8::201", now))
precondition(!blocks(verified, "verify.example", now))
precondition(!blocks(verified, "192.0.2.200", verified.expiresAt))

let fixtureKey = Curve25519.Signing.PrivateKey()
var fixtureSpki = Data([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00])
fixtureSpki.append(fixtureKey.publicKey.rawRepresentation)
let fixturePublicKey = fixtureSpki.base64EncodedString()
func signedEnvelope(rules: [[String: Any]], version: Int64) throws -> Data {
    let payload = try JSONSerialization.data(withJSONObject: ["version": version, "expiresAt": now + 1000, "rules": rules])
    return try JSONSerialization.data(withJSONObject: ["payload": payload.base64EncodedString(),
        "signature": fixtureKey.signature(for: payload).base64EncodedString()])
}
func signedFixture(rules: [[String: Any]], version: Int64 = 1) throws -> EndpointSnapshot? {
    EndpointSnapshot.read(try signedEnvelope(rules: rules, version: version), spki: fixturePublicKey, now: now)
}
let live: [String: Any] = ["kind": "ip", "target": "192.0.2.200", "expiresAt": now + 500, "source": "controlled test"]
var expired = live
expired["expiresAt"] = now
expired["target"] = "2001:db8::200"
let url: [String: Any] = ["kind": "url", "target": "https://192.0.2.201/", "expiresAt": now + 500, "source": "controlled test"]
guard let mixed = try signedFixture(rules: [live, expired, url]) else { fatalError("Valid mixed policy rejected.") }
precondition(blocks(mixed, "192.0.2.200", now))
precondition(!blocks(mixed, "192.0.2.200", now + 500))
precondition(!blocks(mixed, "2001:db8::200", now))
precondition(!blocks(mixed, "192.0.2.201", now))
for (field, replacement) in [("kind", "unsupported"), ("target", "192.0.2.0/24"), ("target", "192.0.2.200\u{0}trailing"), ("source", "   ")] {
    var invalid = live
    invalid[field] = replacement
    let decoded = try signedFixture(rules: [invalid])
    precondition(decoded == nil)
}
let unsafeVersion = try signedFixture(rules: [live], version: 9_007_199_254_740_992)
precondition(unsafeVersion == nil)

func verifyCheckpoint() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: directory) }
    let store = EndpointPolicyStore(directory: directory)
    let old = try signedEnvelope(rules: [live], version: 1)
    let current = try signedEnvelope(rules: [url], version: 2)
    let changed = try signedEnvelope(rules: [live, url], version: 2)
    func activeVersion() -> Int64? {
        EndpointPolicyStore(directory: directory).active(spki: fixturePublicKey, now: now)?.snapshot.version
    }
    func install(_ data: Data, legacyVersion: Int64 = 0) throws {
        try store.install(data, spki: fixturePublicKey, now: now, legacyVersion: legacyVersion)
    }
    do {
        try install(old, legacyVersion: 1)
        fatalError("Legacy equality accepted without authenticated bytes.")
    } catch EndpointPolicyStore.InstallError.changedVersion {}
    try old.write(to: store.policyURL)
    precondition(activeVersion() == nil)
    try install(old, legacyVersion: 1)
    precondition(activeVersion() == 1)
    try install(current)
    let reformatted = try JSONSerialization.data(withJSONObject: JSONSerialization.jsonObject(with: current),
                                                   options: .prettyPrinted)
    try install(reformatted)
    precondition(activeVersion() == 2)
    try old.write(to: store.policyURL, options: .atomic)
    precondition(activeVersion() == nil)
    do {
        try install(old)
        fatalError("Install accepted an older signed version.")
    } catch EndpointPolicyStore.InstallError.olderPolicy {}
    do {
        try install(changed)
        fatalError("Install accepted different signed bytes at the current version.")
    } catch EndpointPolicyStore.InstallError.changedVersion {}
    try FileManager.default.removeItem(at: store.policyURL)
    try install(current)
    precondition(activeVersion() == 2)
    try Data("{}".utf8).write(to: store.floorURL, options: .atomic)
    precondition(activeVersion() == nil)
    do {
        try install(current)
        fatalError("Install overwrote a malformed checkpoint.")
    } catch EndpointPolicyStore.InstallError.invalidCheckpoint {}
}
try verifyCheckpoint()
print("macOS policy smoke passed: signed schema, exact endpoint decisions, expiry, and policy checkpoint recovery.")
