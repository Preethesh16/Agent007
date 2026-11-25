import Foundation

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
print("macOS policy smoke passed: signed fixture, IPv4/IPv6 identity, tamper rejection and expiry.")
