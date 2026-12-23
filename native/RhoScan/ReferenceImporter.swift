import Foundation
import SceneKit
import simd

enum ReferenceImporter {
    static func load(_ url:URL) async throws -> MeshArchive {
        try await Task.detached(priority:.utility) {
            let root=FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("RhoScans")
            let name=String(format:"%020.0f",Date().timeIntervalSince1970*1000)+"-reference-"+UUID().uuidString
            let store=try MeshArchive(directory:root.appendingPathComponent(name))
            try Data("Reference model; not a live scan".utf8).write(to:store.directory.appendingPathComponent(".reference-only"),options:.atomic)
            try FileManager.default.copyItem(at:url,to:store.directory.appendingPathComponent("Original.usdz"))
            let scene=try SCNScene(url:url,options:[.checkConsistency:true])
            let encoder=PropertyListEncoder();encoder.outputFormat = .binary
            var count=0
            func visit(_ node:SCNNode) throws {
                if let geometry=node.geometry,let source=geometry.sources(for:.vertex).first {
                    guard source.usesFloatComponents,source.bytesPerComponent==4,source.componentsPerVector>=3,source.vectorCount>0 else { throw ScanFailure(message:"This USDZ uses an unsupported vertex layout.") }
                    var points=Data();points.reserveCapacity(source.vectorCount*12)
                    for i in 0..<source.vectorCount {
                        let offset=source.dataOffset+i*source.dataStride
                        guard offset+12<=source.data.count else { throw ScanFailure(message:"Reference geometry is truncated.") }
                        points.append(source.data.subdata(in:offset..<(offset+12)))
                    }
                    var indices=Data();var triangles=0
                    for element in geometry.elements {
                        guard element.primitiveType == .triangles else { throw ScanFailure(message:"Export a triangulated USDZ reference. This geometry is not triangle-based.") }
                        for i in 0..<(element.primitiveCount*3) {
                            let offset=i*element.bytesPerIndex
                            guard offset+element.bytesPerIndex<=element.data.count else { throw ScanFailure(message:"Reference indices are truncated.") }
                            let index:UInt32=element.data.withUnsafeBytes { raw in switch element.bytesPerIndex { case 1:return UInt32(raw.load(fromByteOffset:offset,as:UInt8.self));case 2:return UInt32(raw.loadUnaligned(fromByteOffset:offset,as:UInt16.self));case 4:return raw.loadUnaligned(fromByteOffset:offset,as:UInt32.self);default:return UInt32.max } }
                            guard index<source.vectorCount else { throw ScanFailure(message:"Reference has an invalid triangle index.") }
                            var value=index.littleEndian;withUnsafeBytes(of:&value) { indices.append(contentsOf:$0) }
                        }
                        triangles+=element.primitiveCount
                    }
                    if triangles>0 {
                        let matrix=node.simdWorldTransform
                        let saved=SavedMesh(vertices:points,stride:12,count:source.vectorCount,indices:indices,faceCount:triangles,indexSize:4,transform:(0..<4).flatMap { c in (0..<4).map { r in matrix[c][r] } })
                        try encoder.encode(saved).write(to:store.directory.appendingPathComponent(UUID().uuidString+".mesh"),options:.atomic);count+=1
                    }
                }
                for child in node.childNodes { try visit(child) }
            }
            try visit(scene.rootNode)
            guard count>0 else { throw ScanFailure(message:"No triangle surfaces found in the selected USDZ.") }
            return store
        }.value
    }
}
