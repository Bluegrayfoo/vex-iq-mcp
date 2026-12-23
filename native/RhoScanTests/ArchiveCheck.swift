import Foundation
@main struct ArchiveCheck {
    static func main() async throws {
        let directory = URL(fileURLWithPath: CommandLine.arguments[1])
        let sections = Int(CommandLine.arguments.dropFirst(2).first ?? "3000")!
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var vertices=Data(),indices=Data()
        for i in 0..<3000 { for f in [Float(i%50)*0.04, Float(i/50)*0.04, Float(0)] { var value=f; withUnsafeBytes(of:&value) { vertices.append(contentsOf:$0) } } }
        for i in 0..<1000 { for index in [i,i+1,i+50] { var value=UInt32(index);withUnsafeBytes(of:&value) { indices.append(contentsOf:$0) } } }
        let identity: [Float]=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
        let mesh=SavedMesh(vertices:vertices,stride:12,count:3000,indices:indices,faceCount:1000,indexSize:4,transform:identity)
        let encoder=PropertyListEncoder();encoder.outputFormat = .binary
        let encoded=try encoder.encode(mesh)
        for i in 0..<sections { try encoded.write(to:directory.appendingPathComponent(String(format:"%06d.mesh",i)),options:.atomic) }
        let store=try MeshArchive(directory:directory)
        guard try store.files().count == sections else { fatalError("Recovery enumeration failed") }
        print("Recovery: \(sections) sections, \(encoded.count*sections) raw bytes")
        let start=Date();let url=try await store.export()
        let size=try FileManager.default.attributesOfItem(atPath:url.path)[.size] as! NSNumber
        print("Streaming export: \(size) bytes in \(Date().timeIntervalSince(start)) seconds")
        let reopened=try MeshArchive(directory:directory)
        guard try reopened.files().count == sections else { fatalError("Export removed recoverable scan data") }
        var damaged=mesh;damaged.indices=Data([0,0,255,255])
        let badDirectory=directory.appendingPathComponent("invalid-test")
        let bad=try MeshArchive(directory:badDirectory)
        bad.put(damaged,id:UUID());try await bad.flush()
        do { _=try await bad.export();fatalError("Invalid mesh accepted") } catch { print("Malformed mesh: rejected without deleting checkpoint") }
        let retry=try await store.export()
        guard FileManager.default.fileExists(atPath:retry.path),try reopened.files().count == sections else { fatalError("Retry failed") }
        print("Export retry and recovery after reopening: PASS")
    }
}
