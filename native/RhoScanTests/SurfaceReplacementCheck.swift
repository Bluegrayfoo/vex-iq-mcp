import Foundation
import simd

@main struct SurfaceReplacementCheck {
    static func mesh(_ points: [Float], texture: UUID? = nil) -> SavedMesh {
        let indices=(0..<(points.count/3)).map(UInt32.init)
        return SavedMesh(vertices:points.withUnsafeBytes { Data($0) },stride:12,count:points.count/3,
            indices:indices.withUnsafeBytes { Data($0) },faceCount:points.count/9,indexSize:4,
            transform:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],texture:texture,
            textureCoordinates:texture == nil ? nil : [0,0,0,1,1,0])
    }

    static func main() {
        var coverage=SurfaceReplacement()
        coverage.add(mesh([0,0,0.02, 0.2,0,0.02, 0,0.2,0.02]))
        precondition(coverage.hasSurface(near:SIMD3(0.07,0.07,0.025)))
        precondition(!coverage.hasSurface(near:SIMD3(0.7,0.7,0)))

        let old=mesh([0,0,0, 0.2,0,0, 0,0.2,0])
        let (covered, removed)=coverage.retainingUnmeasuredFaces(old)
        precondition(covered.faceCount==0 && removed>0)
        let adjacent=mesh([0,0,0.17, 0.2,0,0.17, 0,0.2,0.17])
        let (untouched, count)=coverage.retainingUnmeasuredFaces(adjacent)
        precondition(count==0 && untouched.indices==adjacent.indices)

        let wall=mesh([0,0,0, 0,1,0, 1,0,0],texture:UUID())
        let (trimmed, split)=coverage.retainingUnmeasuredFaces(wall)
        precondition(split>0 && trimmed.faceCount>0 && trimmed.texture==wall.texture)
        precondition(trimmed.textureCoordinates?.count==trimmed.faceCount*6)
        let surviving=Set((0..<(trimmed.faceCount*3)).map { trimmed.vertex(trimmed.vertexIndex($0)) })
        precondition(surviving.contains(SIMD3(1,0,0)))
        precondition(surviving.contains(SIMD3(0,1,0)))
        print("Replaces the measured face, preserves a nearby separate surface, and trims large triangles with UVs intact.")
    }
}
