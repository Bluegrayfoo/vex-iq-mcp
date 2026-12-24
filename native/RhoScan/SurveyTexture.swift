import ARKit
import CoreImage
import UIKit
import simd

struct SurveyFrame: Codable, Sendable {
    let id: UUID
    let width: Int
    let height: Int
    let intrinsics: [String: Float]
    let cameraToPatch: [Float]
    let depthWidth: Int
    let depthHeight: Int
    let depths: [Float]

    var metadata: [String: Any] {
        ["width":width,"height":height,"intrinsics":intrinsics,"camera_to_patch":cameraToPatch]
    }

    static func capture(_ frame: ARFrame, in directory: URL, context: CIContext) throws -> SurveyFrame? {
        guard let depth = frame.sceneDepth?.depthMap,
              CVPixelBufferGetPixelFormatType(depth) == kCVPixelFormatType_DepthFloat32 else { return nil }
        let image = CIImage(cvPixelBuffer:frame.capturedImage)
        let scale = min(1,1280/max(image.extent.width,image.extent.height))
        let resized = image.transformed(by:CGAffineTransform(scaleX:scale,y:scale))
        guard let rendered = context.createCGImage(resized,from:resized.extent.integral),
              let jpeg = UIImage(cgImage:rendered).jpegData(compressionQuality:0.84) else { return nil }
        guard CVPixelBufferLockBaseAddress(depth,.readOnly) == kCVReturnSuccess else { return nil }
        defer { CVPixelBufferUnlockBaseAddress(depth,.readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(depth) else { return nil }
        let depthWidth=CVPixelBufferGetWidth(depth)
        let depthHeight=CVPixelBufferGetHeight(depth)
        let rowBytes=CVPixelBufferGetBytesPerRow(depth)
        var depths = [Float]()
        depths.reserveCapacity(depthWidth*depthHeight)
        for y in 0..<depthHeight {
            let row = base.advanced(by:y*rowBytes).assumingMemoryBound(to:Float.self)
            depths.append(contentsOf:UnsafeBufferPointer(start:row,count:depthWidth))
        }
        let k=frame.camera.intrinsics
        let sx=Float(rendered.width)/Float(frame.camera.imageResolution.width)
        let sy=Float(rendered.height)/Float(frame.camera.imageResolution.height)
        let sample = SurveyFrame(id:UUID(),width:rendered.width,height:rendered.height,
            intrinsics:["fx":k[0][0]*sx,"fy":k[1][1]*sy,"cx":(k[2][0]+0.5)*sx-0.5,"cy":(k[2][1]+0.5)*sy-0.5],
            cameraToPatch:matrixValues(frame.camera.transform),depthWidth:depthWidth,depthHeight:depthHeight,depths:depths)
        try jpeg.write(to:sample.image(in:directory),options:.atomic)
        return sample
    }

    func image(in directory: URL) -> URL { directory.appendingPathComponent(id.uuidString + ".jpg") }
}

private func matrixValues(_ value: simd_float4x4) -> [Float] {
    (0..<4).flatMap { c in (0..<4).map { r in value[c][r] } }
}

private func matrix(_ values: [Float]) -> simd_float4x4 {
    var result=matrix_identity_float4x4
    for c in 0..<4 { for r in 0..<4 { result[c][r]=values[c*4+r] } }
    return result
}

struct SurveyProjection {
    let frame: SurveyFrame
    let worldToCamera: simd_float4x4
    let focal: SIMD2<Float>
    let principal: SIMD2<Float>

    init(_ frame: SurveyFrame) {
        self.frame=frame
        worldToCamera=matrix(frame.cameraToPatch).inverse
        focal=SIMD2(frame.intrinsics["fx"]!,frame.intrinsics["fy"]!)
        principal=SIMD2(frame.intrinsics["cx"]!,frame.intrinsics["cy"]!)
    }

    func project(_ point: SIMD4<Float>) -> (SIMD2<Float>,Float)? {
        let camera=worldToCamera*point
        let distance = -camera.z
        guard distance > 0.15, distance < 4 else { return nil }
        let pixel=focal*SIMD2(camera.x,-camera.y)/distance+principal
        let uv=(pixel+0.5)/SIMD2(Float(frame.width),Float(frame.height))
        guard uv.x>0.01,uv.x<0.99,uv.y>0.01,uv.y<0.99 else { return nil }
        let x=Int(uv.x*Float(frame.depthWidth))
        let y=Int(uv.y*Float(frame.depthHeight))
        let measured=frame.depths[y*frame.depthWidth+x]
        // Reject foreground occluders and triangles whose depth disagrees with the camera view.
        guard measured.isFinite,measured>0,abs(distance-measured)<max(0.06,distance*0.04) else { return nil }
        return (SIMD2(uv.x,1-uv.y),distance)
    }
}

enum SurveyTexture {
    static func prepare(patch: MeshArchive, frames: [SurveyFrame]) async throws -> MeshArchive {
        try await Task.detached(priority:.utility) {
            let directory=patch.directory.appendingPathComponent("TexturedSurvey-"+UUID().uuidString)
            let archive=try MeshArchive(directory:directory)
            do {
                let files=try bake(patch:patch,frames:frames,to:directory)
                _=try MeshUSDZ.export(directory:directory,files:files)
                return archive
            } catch {
                try? FileManager.default.removeItem(at:directory)
                throw error
            }
        }.value
    }

    static func correct(reference: MeshArchive, with measured: MeshArchive, around centers: [SIMD3<Float>]) async throws -> URL {
        try await Task.detached(priority:.utility) {
            let directory=measured.directory.deletingLastPathComponent().appendingPathComponent("Correction-"+UUID().uuidString)
            try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true)
            do {
                let decoder=PropertyListDecoder()
                let encoder=PropertyListEncoder()
                encoder.outputFormat = .binary
                var coverage=SurfaceReplacement()
                var files=[URL]()
                var images=Set<UUID>()
                func save(_ mesh: SavedMesh, imageDirectory: URL) throws {
                    if let id=mesh.texture,images.insert(id).inserted {
                        let name=id.uuidString+".jpg"
                        try FileManager.default.copyItem(at:imageDirectory.appendingPathComponent(name),to:directory.appendingPathComponent(name))
                    }
                    let url=directory.appendingPathComponent(UUID().uuidString+".mesh")
                    try encoder.encode(mesh).write(to:url)
                    files.append(url)
                }
                for file in try measured.files() {
                    try autoreleasepool {
                        var mesh=try decoder.decode(SavedMesh.self,from:Data(contentsOf:file))
                        guard let sourceUV=mesh.textureCoordinates else { return }
                        let matrix=mesh.matrix
                        var ids=[UInt32]()
                        var uv=[Float]()
                        for face in 0..<mesh.faceCount {
                            let corners=(0..<3).map { mesh.vertexIndex(face*3+$0) }
                            let localCenter=(mesh.vertex(corners[0])+mesh.vertex(corners[1])+mesh.vertex(corners[2]))/3
                            let world=matrix*SIMD4(localCenter,1)
                            let point=SIMD3(world.x,world.y,world.z)
                            guard centers.contains(where:{simd_distance_squared(point,$0)<=0.64}) else { continue }
                            ids.append(contentsOf:corners.map(UInt32.init))
                            uv.append(contentsOf:sourceUV[(face*6)..<(face*6+6)])
                        }
                        guard !ids.isEmpty else { return }
                        mesh.indices=ids.withUnsafeBytes { Data($0) }
                        mesh.indexSize=4
                        mesh.faceCount=ids.count/3
                        mesh.textureCoordinates=uv
                        coverage.add(mesh)
                        try save(mesh,imageDirectory:measured.directory)
                    }
                }
                guard !files.isEmpty,centers.allSatisfy({coverage.hasSurface(near:$0)}) else {
                    throw ScanFailure(message:"The tag coordinates did not land on the camera-textured LiDAR surface. Scan the tag from closer and check the printed width.")
                }
                var removed=0
                for file in try reference.files() {
                    try autoreleasepool {
                        let mesh=try decoder.decode(SavedMesh.self,from:Data(contentsOf:file))
                        let (remaining,count)=coverage.retainingUnmeasuredFaces(mesh)
                        removed+=count
                        if remaining.faceCount>0 { try save(remaining,imageDirectory:reference.directory) }
                    }
                }
                guard removed>0 else {
                    throw ScanFailure(message:"The captured surface did not meet a nearby surface in this house model. The correction was withheld.")
                }
                let usd=try MeshUSDZ.export(directory:directory,files:files)
                let result=directory.deletingLastPathComponent().appendingPathComponent("Corrected-House-"+UUID().uuidString+".usdz")
                try FileManager.default.moveItem(at:usd,to:result)
                try? FileManager.default.removeItem(at:directory)
                return result
            } catch {
                try? FileManager.default.removeItem(at:directory)
                throw error
            }
        }.value
    }

    private struct FaceGroup {
        var indices=Data()
        var uv=[Float]()
    }

    private static func bake(patch: MeshArchive, frames: [SurveyFrame], to directory: URL) throws -> [URL] {
        let views=frames.map(SurveyProjection.init)
        let encoder=PropertyListEncoder()
        encoder.outputFormat = .binary
        var files=[URL]()
        var used=Set<UUID>()
        for section in try patch.files() {
            try autoreleasepool {
                let mesh=try PropertyListDecoder().decode(SavedMesh.self,from:Data(contentsOf:section))
                let local=matrix(mesh.transform)
                let world=(0..<mesh.count).map { index in
                    mesh.vertices.withUnsafeBytes { raw in
                        let i=index*mesh.stride
                        return local*SIMD4(raw.loadUnaligned(fromByteOffset:i,as:Float.self),
                            raw.loadUnaligned(fromByteOffset:i+4,as:Float.self),
                            raw.loadUnaligned(fromByteOffset:i+8,as:Float.self),1)
                    }
                }
                var groups=[Int:FaceGroup]()
                for face in 0..<mesh.faceCount {
                    let start=face*3*mesh.indexSize
                    let vertices=(0..<3).map { i -> SIMD4<Float> in
                        let offset=start+i*mesh.indexSize
                        let index=mesh.indices.withUnsafeBytes { raw in
                            mesh.indexSize == 2 ? Int(raw.loadUnaligned(fromByteOffset:offset,as:UInt16.self)) :
                                Int(raw.loadUnaligned(fromByteOffset:offset,as:UInt32.self))
                        }
                        return world[index]
                    }
                    let center=(vertices[0]+vertices[1]+vertices[2])/3
                    var best = -1
                    var bestUV=[Float]()
                    var score: Float=0
                    for (index,view) in views.enumerated() {
                        guard let a=view.project(vertices[0]),let b=view.project(vertices[1]),
                              let c=view.project(vertices[2]),view.project(center) != nil else { continue }
                        let first=b.0-a.0
                        let second=c.0-a.0
                        let area=abs(first.x*second.y-first.y*second.x)
                        guard area>score else { continue }
                        score=area;best=index
                        bestUV=[a.0.x,a.0.y,b.0.x,b.0.y,c.0.x,c.0.y]
                    }
                    groups[best,default:FaceGroup()].indices.append(mesh.indices[start..<(start+3*mesh.indexSize)])
                    groups[best,default:FaceGroup()].uv.append(contentsOf:bestUV)
                }
                for (index,group) in groups.sorted(by:{ $0.key<$1.key }) {
                    var part=mesh
                    part.indices=group.indices
                    part.faceCount=group.indices.count/(mesh.indexSize*3)
                    if index >= 0 {
                        let frame=frames[index]
                        part.texture=frame.id
                        part.textureCoordinates=group.uv
                        if used.insert(frame.id).inserted {
                            try FileManager.default.copyItem(at:frame.image(in:patch.directory),to:frame.image(in:directory))
                        }
                    }
                    let file=directory.appendingPathComponent(UUID().uuidString+".mesh")
                    try encoder.encode(part).write(to:file)
                    files.append(file)
                }
            }
        }
        guard !used.isEmpty else { throw ScanFailure(message:"No camera frames matched the LiDAR surface. Scan the area again with the tag and nearby surfaces in view.") }
        return files
    }
}
