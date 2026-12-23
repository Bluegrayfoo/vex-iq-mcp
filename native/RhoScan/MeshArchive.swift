import Foundation

struct SavedMesh: Codable {
    var vertices: Data
    var stride: Int
    var count: Int
    var indices: Data
    var faceCount: Int
    var indexSize: Int
    var transform: [Float]
}
struct ScanFailure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}
final class MeshArchive: @unchecked Sendable {
    let directory: URL
    private let queue = DispatchQueue(label: "rho.mesh.disk", qos: .utility)
    private let lock = NSLock()
    private var pending: [UUID: SavedMesh] = [:]
    private var scheduled = false
    private var failure: Error?
    var onSaved: (@Sendable (Int, String?) -> Void)?
    init(directory: URL) throws {
        self.directory = directory
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }
    func put(_ mesh: SavedMesh, id: UUID) {
        lock.lock(); pending[id] = mesh
        let launch = !scheduled; scheduled = true; lock.unlock()
        if launch { queue.asyncAfter(deadline: .now() + 0.5) { self.drain() } }
    }
    private func drain() {
        lock.lock(); let batch = pending; pending = [:]; scheduled = false; lock.unlock()
        if batch.isEmpty { onSaved?((try? files().count) ?? 0, failure?.localizedDescription); return }
        let encoder = PropertyListEncoder(); encoder.outputFormat = .binary
        do {
            for (id, mesh) in batch {
                try autoreleasepool { try encoder.encode(mesh).write(to: directory.appendingPathComponent(id.uuidString + ".mesh"), options: .atomic) }
            }
            failure = nil
        } catch { failure = error; lock.lock(); for (id,mesh) in batch where pending[id] == nil { pending[id] = mesh }; lock.unlock() }
        let count = (try? files().count) ?? 0
        onSaved?(count, failure?.localizedDescription)
    }
    func flush() async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            queue.async { self.drain(); if let error = self.failure { continuation.resume(throwing: error) } else { continuation.resume() } }
        }
    }
    func files() throws -> [URL] {
        try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil).filter { $0.pathExtension == "mesh" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
    func export() async throws -> URL {
        try await flush()
        return try await withCheckedThrowingContinuation { continuation in
            queue.async {
                do { continuation.resume(returning: try MeshUSDZ.export(directory: self.directory, files: self.files())) }
                catch { continuation.resume(throwing: error) }
            }
        }
    }
}

enum MeshUSDZ {
    private static let crcTable: [UInt32] = (0..<256).map { value in
        var c = UInt32(value); for _ in 0..<8 { c = c & 1 == 1 ? 0xedb88320 ^ (c >> 1) : c >> 1 }; return c
    }
    static func export(directory: URL, files: [URL]) throws -> URL {
        guard !files.isEmpty else { throw ScanFailure(message: "No saved mesh sections. Export has not started.") }
        let source = directory.appendingPathComponent("house.partial.usda")
        FileManager.default.createFile(atPath: source.path, contents: nil)
        let output = try FileHandle(forWritingTo: source)
        do {
            try text("#usda 1.0\n(\n defaultPrim = \"House\"\n metersPerUnit = 1\n upAxis = \"Y\"\n)\ndef Xform \"House\" {\n", to: output)
            for (number, file) in files.enumerated() {
                try autoreleasepool {
                    let mesh = try PropertyListDecoder().decode(SavedMesh.self, from: Data(contentsOf: file))
                    guard mesh.count > 0, mesh.stride >= 12, mesh.vertices.count >= (mesh.count-1)*mesh.stride+12,
                          [2,4].contains(mesh.indexSize), mesh.faceCount > 0,
                          mesh.indices.count >= mesh.faceCount*3*mesh.indexSize, mesh.transform.count == 16,
                          mesh.transform.allSatisfy({ $0.isFinite }) else { throw ScanFailure(message: "Invalid saved mesh section: \(file.lastPathComponent). Original scan files were kept.") }
                    try text(" def Mesh \"Section_\(number)\" {\n  uniform token subdivisionScheme = \"none\"\n  bool doubleSided = true\n  color3f[] primvars:displayColor = [(0.65, 0.74, 0.60)]\n  matrix4d xformOp:transform = (", to: output)
                    for row in 0..<4 {
                        try text((row == 0 ? "" : ", ") + "(" + mesh.transform[(row*4)..<(row*4+4)].map { String($0) }.joined(separator: ", ") + ")", to: output)
                    }
                    try text(")\n  uniform token[] xformOpOrder = [\"xformOp:transform\"]\n  point3f[] points = [", to: output)
                    var chunk = ""
                    for v in 0..<mesh.count {
                        let point = (0..<3).map { axis in mesh.vertices.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: v*mesh.stride+axis*4, as: Float.self) } }
                        guard point.allSatisfy({ $0.isFinite }) else { throw ScanFailure(message: "A saved section contains invalid coordinates; raw scan retained.") }
                        chunk += (v == 0 ? "" : ",") + "(\(point[0]),\(point[1]),\(point[2]))"
                        if chunk.utf8.count > 16000 { try text(chunk, to: output); chunk = "" }
                    }
                    try text(chunk + "]\n  int[] faceVertexCounts = [", to: output); chunk = ""
                    for f in 0..<mesh.faceCount {
                        chunk += f == 0 ? "3" : ",3"
                        if chunk.utf8.count > 16000 { try text(chunk, to: output); chunk = "" }
                    }
                    try text(chunk + "]\n  int[] faceVertexIndices = [", to: output); chunk = ""
                    for i in 0..<(mesh.faceCount*3) {
                        let index: UInt32 = mesh.indices.withUnsafeBytes { raw in mesh.indexSize == 2 ? UInt32(UInt16(littleEndian: raw.loadUnaligned(fromByteOffset: i*2, as: UInt16.self))) : UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: i*4, as: UInt32.self)) }
                        guard index < mesh.count else { throw ScanFailure(message: "Invalid triangle index in saved mesh. Original scan retained.") }
                        chunk += (i == 0 ? "" : ",") + String(index)
                        if chunk.utf8.count > 16000 { try text(chunk, to: output); chunk = "" }
                    }
                    try text(chunk + "]\n }\n", to: output)
                }
            }
            try text("}\n", to: output); try output.synchronize(); try output.close()
        } catch { try? output.close(); throw error }
        let final = directory.appendingPathComponent("House.usdz")
        try package(source: source, destination: final)
        return final
    }
    private static func text(_ value: String, to handle: FileHandle) throws { try handle.write(contentsOf: Data(value.utf8)) }
    private static func package(source: URL, destination: URL) throws {
        let size = try FileManager.default.attributesOfItem(atPath: source.path)[.size] as! NSNumber
        guard size.uint64Value < UInt64(UInt32.max)-512 else { throw ScanFailure(message: "USDZ exceeds this exporter’s 4 GB archive format. The saved mesh and USDA remain available; no scan data was deleted.") }
        let input = try FileHandle(forReadingFrom: source); defer { try? input.close() }
        var crc: UInt32 = 0xffffffff
        while try autoreleasepool(invoking: { guard let bytes=try input.read(upToCount:65536), !bytes.isEmpty else { return false }; for b in bytes { crc=crcTable[Int((crc ^ UInt32(b)) & 255)] ^ (crc >> 8) }; return true }) {}
        crc ^= 0xffffffff; try input.seek(toOffset: 0)
        let partial = destination.deletingLastPathComponent().appendingPathComponent("house.partial.usdz")
        FileManager.default.createFile(atPath: partial.path, contents: nil)
        let archive = try FileHandle(forWritingTo: partial)
        defer { try? archive.close() }
        let name = Data("house.usda".utf8), padding = (64-(30+name.count+4)%64)%64
        var header = Data()
        func u16(_ n: UInt16) { var n=n.littleEndian; withUnsafeBytes(of:&n) { header.append(contentsOf:$0) } }
        func u32(_ n: UInt32) { var n=n.littleEndian; withUnsafeBytes(of:&n) { header.append(contentsOf:$0) } }
        u32(0x04034b50);u16(20);u16(0);u16(0);u16(0);u16(0);u32(crc);u32(size.uint32Value);u32(size.uint32Value);u16(UInt16(name.count));u16(UInt16(padding+4));header.append(name);u16(0x1986);u16(UInt16(padding));header.append(Data(repeating:0,count:padding))
        try archive.write(contentsOf:header)
        while try autoreleasepool(invoking: { guard let bytes=try input.read(upToCount:65536), !bytes.isEmpty else { return false }; try archive.write(contentsOf:bytes); return true }) {}
        let centralOffset = try archive.offset();header=Data()
        u32(0x02014b50);u16(20);u16(20);u16(0);u16(0);u16(0);u16(0);u32(crc);u32(size.uint32Value);u32(size.uint32Value);u16(UInt16(name.count));u16(0);u16(0);u16(0);u16(0);u32(0);u32(0);header.append(name)
        let centralSize=header.count;try archive.write(contentsOf:header);header=Data()
        u32(0x06054b50);u16(0);u16(0);u16(1);u16(1);u32(UInt32(centralSize));u32(UInt32(centralOffset));u16(0)
        try archive.write(contentsOf:header);try archive.synchronize();try archive.close()
        if FileManager.default.fileExists(atPath:destination.path) { _ = try FileManager.default.replaceItemAt(destination,withItemAt:partial) }
        else { try FileManager.default.moveItem(at:partial,to:destination) }
    }
}
