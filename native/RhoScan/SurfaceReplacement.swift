import Foundation
import simd

private extension SIMD4<Float> {
    var xyz: SIMD3<Float> { SIMD3(x,y,z) }
}

extension SavedMesh {
    var matrix: simd_float4x4 {
        simd_float4x4(columns:(SIMD4(transform[0],transform[1],transform[2],transform[3]),
            SIMD4(transform[4],transform[5],transform[6],transform[7]),
            SIMD4(transform[8],transform[9],transform[10],transform[11]),
            SIMD4(transform[12],transform[13],transform[14],transform[15])))
    }

    func vertexIndex(_ corner: Int) -> Int {
        indices.withUnsafeBytes { raw in
            let offset=corner*indexSize
            return indexSize == 2 ? Int(raw.loadUnaligned(fromByteOffset:offset,as:UInt16.self)) :
                Int(raw.loadUnaligned(fromByteOffset:offset,as:UInt32.self))
        }
    }

    func vertex(_ index: Int) -> SIMD3<Float> {
        vertices.withUnsafeBytes { raw in
            let offset=index*stride
            return SIMD3(raw.loadUnaligned(fromByteOffset:offset,as:Float.self),
                raw.loadUnaligned(fromByteOffset:offset+4,as:Float.self),
                raw.loadUnaligned(fromByteOffset:offset+8,as:Float.self))
        }
    }
}

struct SurfaceReplacement {
    private struct Sample {
        let point: SIMD3<Float>
        let normal: SIMD3<Float>
    }
    private let tolerance: Float = 0.055
    private var cells = [SIMD3<Int32>:[Sample]]()
    private var lower = SIMD3<Float>(repeating:.infinity)
    private var upper = SIMD3<Float>(repeating: -.infinity)

    private func cell(_ point: SIMD3<Float>) -> SIMD3<Int32> {
        SIMD3(Int32(floor(point.x/tolerance)),Int32(floor(point.y/tolerance)),Int32(floor(point.z/tolerance)))
    }

    private mutating func insert(_ point: SIMD3<Float>, normal: SIMD3<Float>) {
        lower=simd_min(lower,point)
        upper=simd_max(upper,point)
        let key=cell(point)
        // ARKit sections can share edges. Keep the grid from filling with near-identical samples.
        if cells[key]?.contains(where:{ simd_distance_squared($0.point,point)<0.000064 && abs(simd_dot($0.normal,normal))>0.98 }) == true { return }
        cells[key,default:[]].append(Sample(point:point,normal:normal))
    }

    mutating func add(_ mesh: SavedMesh) {
        let matrix=mesh.matrix
        for face in 0..<mesh.faceCount {
            let points=(0..<3).map { (matrix*SIMD4(mesh.vertex(mesh.vertexIndex(face*3+$0)),1)).xyz }
            let a=points[0], b=points[1], c=points[2]
            let normal=simd_cross(b-a,c-a)
            guard simd_length_squared(normal)>1e-10 else { continue }
            let direction=simd_normalize(normal)
            let intervals=max(1,Int(ceil(max(simd_distance(a,b),simd_distance(a,c),simd_distance(b,c))/0.038)))
            for i in 0...intervals {
                for j in 0...(intervals-i) {
                    let point=a+(b-a)*(Float(i)/Float(intervals))+(c-a)*(Float(j)/Float(intervals))
                    insert(point,normal:direction)
                }
            }
        }
    }

    func hasSurface(near point: SIMD3<Float>) -> Bool {
        let key=cell(point)
        let radius: Int32=2
        for x in -radius...radius { for y in -radius...radius { for z in -radius...radius {
            if cells[key &+ SIMD3(x,y,z)]?.contains(where:{simd_distance_squared(point,$0.point)<=0.0036}) == true {
                return true
            }
        } } }
        return false
    }

    private func contains(_ point: SIMD3<Float>, normal: SIMD3<Float>) -> Bool {
        let key=cell(point)
        for x in -1...1 { for y in -1...1 { for z in -1...1 {
            let other=key&+SIMD3(Int32(x),Int32(y),Int32(z))
            if cells[other]?.contains(where:{
                let delta=point-$0.point
                let separation=simd_dot(delta,$0.normal)
                let lateral=simd_length_squared(delta)-separation*separation
                return abs(simd_dot(normal,$0.normal))>=0.78 && abs(separation)<=tolerance && lateral<=0.0009
            }) == true { return true }
        } } }
        return false
    }

    private struct Vertex {
        let local: SIMD3<Float>
        let world: SIMD3<Float>
        let uv: SIMD2<Float>

        func midpoint(to other: Vertex) -> Vertex {
            Vertex(local:(local+other.local)/2,world:(world+other.world)/2,uv:(uv+other.uv)/2)
        }
    }

    // Split only reference triangles that could touch the measured area, preserving the
    // remote half of a large face and any original UVs on the retained triangles.
    func retainingUnmeasuredFaces(_ mesh: SavedMesh) -> (SavedMesh, Int) {
        var output=mesh
        var extraVertices=Data()
        var indices=[UInt32]()
        var uv=[Float]()
        var removed=0
        let matrix=mesh.matrix
        func appendUV(_ value: SIMD2<Float>) {
            if mesh.texture != nil { uv.append(value.x);uv.append(value.y) }
        }
        func appendVertex(_ value: Vertex) {
            indices.append(UInt32(mesh.count+extraVertices.count/mesh.stride))
            var point=value.local
            withUnsafeBytes(of:&point) { extraVertices.append(contentsOf:$0.prefix(12)) }
            extraVertices.append(Data(repeating:0,count:mesh.stride-12))
            appendUV(value.uv)
        }
        func intersects(_ a: SIMD3<Float>,_ b: SIMD3<Float>,_ c: SIMD3<Float>) -> Bool {
            let minimum=simd_min(a,simd_min(b,c))
            let maximum=simd_max(a,simd_max(b,c))
            return minimum.x<=upper.x+tolerance && minimum.y<=upper.y+tolerance && minimum.z<=upper.z+tolerance &&
                maximum.x>=lower.x-tolerance && maximum.y>=lower.y-tolerance && maximum.z>=lower.z-tolerance
        }
        func retain(_ a: Vertex,_ b: Vertex,_ c: Vertex,normal: SIMD3<Float>,level: Int) {
            let size=max(simd_distance(a.world,b.world),simd_distance(a.world,c.world),simd_distance(b.world,c.world))
            if intersects(a.world,b.world,c.world) {
                if size>0.055 && level<10 {
                    let ab=a.midpoint(to:b),bc=b.midpoint(to:c),ca=c.midpoint(to:a)
                    retain(a,ab,ca,normal:normal,level:level+1)
                    retain(ab,b,bc,normal:normal,level:level+1)
                    retain(ca,bc,c,normal:normal,level:level+1)
                    retain(ab,bc,ca,normal:normal,level:level+1)
                    return
                }
                if contains((a.world+b.world+c.world)/3,normal:normal) { removed+=1;return }
            }
            appendVertex(a);appendVertex(b);appendVertex(c)
        }
        for face in 0..<mesh.faceCount {
            let ids=(0..<3).map { mesh.vertexIndex(face*3+$0) }
            let corners=ids.enumerated().map { corner,index in
                let point=mesh.vertex(index)
                let base=(face*3+corner)*2
                let st=mesh.textureCoordinates.map { SIMD2($0[base],$0[base+1]) } ?? .zero
                return Vertex(local:point,world:(matrix*SIMD4(point,1)).xyz,uv:st)
            }
            let a=corners[0],b=corners[1],c=corners[2]
            let normal=simd_cross(b.world-a.world,c.world-a.world)
            if simd_length_squared(normal)>1e-10 && intersects(a.world,b.world,c.world) {
                retain(a,b,c,normal:simd_normalize(normal),level:0)
            } else {
                indices.append(contentsOf:ids.map(UInt32.init))
                corners.forEach { appendUV($0.uv) }
            }
        }
        guard removed>0 else { return (mesh,0) }
        let existingBytes=mesh.count*mesh.stride
        if output.vertices.count<existingBytes {
            output.vertices.append(Data(repeating:0,count:existingBytes-output.vertices.count))
        }
        output.vertices.append(extraVertices)
        output.count+=extraVertices.count/mesh.stride
        output.indices=indices.withUnsafeBytes { Data($0) }
        output.faceCount=indices.count/3
        output.indexSize=4
        if mesh.texture != nil { output.textureCoordinates=uv }
        return (output,removed)
    }
}
