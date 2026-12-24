import Foundation

struct SavedMesh: Codable {
    var vertices: Data
    var stride: Int
    var count: Int
    var indices: Data
    var faceCount: Int
    var indexSize: Int
    var transform: [Float]
    var texture: UUID?
    var textureCoordinates: [Float]?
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
        var textures = Set<UUID>()
        do {
            try text("#usda 1.0\n(\n defaultPrim = \"House\"\n metersPerUnit = 1\n upAxis = \"Y\"\n)\ndef Xform \"House\" {\n", to: output)
            for (number, file) in files.enumerated() {
                try autoreleasepool {
                    let mesh = try PropertyListDecoder().decode(SavedMesh.self, from: Data(contentsOf: file))
                    guard mesh.count > 0, mesh.stride >= 12, mesh.vertices.count >= (mesh.count-1)*mesh.stride+12,
                          [2,4].contains(mesh.indexSize), mesh.faceCount > 0,
                          mesh.indices.count >= mesh.faceCount*3*mesh.indexSize, mesh.transform.count == 16,
                          mesh.transform.allSatisfy({ $0.isFinite }) else { throw ScanFailure(message: "Invalid saved mesh section: \(file.lastPathComponent). Original scan files were kept.") }
                    if let texture = mesh.texture { textures.insert(texture) }
                    let bindingAPI = mesh.texture == nil ? "" : " (prepend apiSchemas = [\"MaterialBindingAPI\"])"
                    try text(" def Mesh \"Section_\(number)\"\(bindingAPI) {\n  uniform token subdivisionScheme = \"none\"\n  bool doubleSided = true\n  color3f[] primvars:displayColor = [(0.65, 0.74, 0.60)]\n  matrix4d xformOp:transform = (", to: output)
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
                    try text(chunk + "]\n", to: output)
                    if let texture = mesh.texture {
                        guard let uv = mesh.textureCoordinates, uv.count == mesh.faceCount * 6,
                              uv.allSatisfy({ $0.isFinite }) else { throw ScanFailure(message:"Invalid camera texture coordinates.") }
                        let name = materialName(texture)
                        try text("  rel material:binding = </House/\(name)>\n  texCoord2f[] primvars:st = [", to: output)
                        chunk = ""
                        for i in stride(from:0,to:uv.count,by:2) {
                            chunk += (i == 0 ? "" : ",") + "(\(uv[i]),\(uv[i+1]))"
                            if chunk.utf8.count > 16000 { try text(chunk,to:output);chunk = "" }
                        }
                        try text(chunk + "] (interpolation = \"faceVarying\")\n",to:output)
                    }
                    try text(" }\n",to:output)
                }
            }
            for id in textures.sorted(by: { $0.uuidString < $1.uuidString }) {
                let name = materialName(id)
                try text("""
                 def Material "\(name)" {
                  token outputs:surface.connect = </House/\(name)/Surface.outputs:surface>
                  def Shader "Surface" {
                   uniform token info:id = "UsdPreviewSurface"
                   color3f inputs:diffuseColor.connect = </House/\(name)/Image.outputs:rgb>
                   float inputs:roughness = 0.9
                   token outputs:surface
                  }
                  def Shader "Image" {
                   uniform token info:id = "UsdUVTexture"
                   asset inputs:file = @./\(id.uuidString).jpg@
                   token inputs:sourceColorSpace = "sRGB"
                   float2 inputs:st.connect = </House/\(name)/UV.outputs:result>
                   float3 outputs:rgb
                  }
                  def Shader "UV" {
                   uniform token info:id = "UsdPrimvarReader_float2"
                   string inputs:varname = "st"
                   float2 outputs:result
                  }
                 }
                """ + "\n",to:output)
            }
            try text("}\n", to: output); try output.synchronize(); try output.close()
        } catch { try? output.close(); throw error }
        let final = directory.appendingPathComponent("House.usdz")
        let images = textures.sorted { $0.uuidString < $1.uuidString }.map {
            directory.appendingPathComponent($0.uuidString + ".jpg")
        }
        try package(entries: [(source, "house.usda")] + images.map { ($0, $0.lastPathComponent) }, destination: final)
        return final
    }
    private static func text(_ value: String, to handle: FileHandle) throws { try handle.write(contentsOf: Data(value.utf8)) }
    private static func materialName(_ id: UUID) -> String {
        "Texture_" + id.uuidString.replacingOccurrences(of:"-",with:"_")
    }
    private static func package(entries: [(URL, String)], destination: URL) throws {
        let partial = destination.deletingLastPathComponent().appendingPathComponent("house.partial.usdz")
        FileManager.default.createFile(atPath: partial.path, contents: nil)
        let archive = try FileHandle(forWritingTo: partial)
        defer { try? archive.close() }
        var header = Data()
        var central = Data()
        func u16(_ value: UInt16) { var n=value.littleEndian; withUnsafeBytes(of:&n) { header.append(contentsOf:$0) } }
        func u32(_ value: UInt32) { var n=value.littleEndian; withUnsafeBytes(of:&n) { header.append(contentsOf:$0) } }
        for (source, filename) in entries {
            let input = try FileHandle(forReadingFrom: source)
            defer { try? input.close() }
            let size = try input.seekToEnd()
            let offset = try archive.offset()
            guard size + offset + 512 < UInt64(UInt32.max) else {
                throw ScanFailure(message:"USDZ exceeds this exporter’s 4 GB archive format.")
            }
            try input.seek(toOffset:0)
            var crc: UInt32 = 0xffffffff
            while let bytes = try input.read(upToCount:65536), !bytes.isEmpty {
                for byte in bytes { crc=crcTable[Int((crc ^ UInt32(byte)) & 255)] ^ (crc >> 8) }
            }
            crc ^= 0xffffffff
            try input.seek(toOffset:0)
            let name = Data(filename.utf8)
            let padding = (64 - (Int(offset) + 30 + name.count + 4) % 64) % 64
            header.removeAll(keepingCapacity:true)
            u32(0x04034b50);u16(20);u16(0);u16(0);u16(0);u16(0);u32(crc)
            u32(UInt32(size));u32(UInt32(size));u16(UInt16(name.count));u16(UInt16(padding+4))
            header.append(name);u16(0x1986);u16(UInt16(padding));header.append(Data(repeating:0,count:padding))
            try archive.write(contentsOf:header)
            while let bytes = try input.read(upToCount:65536), !bytes.isEmpty { try archive.write(contentsOf:bytes) }
            header.removeAll(keepingCapacity:true)
            u32(0x02014b50);u16(20);u16(20);u16(0);u16(0);u16(0);u16(0);u32(crc)
            u32(UInt32(size));u32(UInt32(size));u16(UInt16(name.count));u16(0);u16(0);u16(0);u16(0)
            u32(0);u32(UInt32(offset));header.append(name);central.append(header)
        }
        let centralOffset = try archive.offset()
        try archive.write(contentsOf:central)
        header.removeAll(keepingCapacity:true)
        u32(0x06054b50);u16(0);u16(0);u16(UInt16(entries.count));u16(UInt16(entries.count))
        u32(UInt32(central.count));u32(UInt32(centralOffset));u16(0)
        try archive.write(contentsOf:header);try archive.synchronize();try archive.close()
        if FileManager.default.fileExists(atPath:destination.path) { _ = try FileManager.default.replaceItemAt(destination,withItemAt:partial) }
        else { try FileManager.default.moveItem(at:partial,to:destination) }
    }
}
