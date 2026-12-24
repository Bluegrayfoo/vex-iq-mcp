import SwiftUI
import ARKit
import CoreImage
import SceneKit
import AVFoundation
import UniformTypeIdentifiers

@main struct RhoScanApp: App {
    var body: some Scene { WindowGroup { ScanScreen() } }
}
struct MeshPiece {
    let vertices: Data
    let stride: Int
    let count: Int
    let indices: Data
    let faceCount: Int
    let indexSize: Int
    let transform: simd_float4x4
    func geometry(lines: Bool) -> SCNGeometry {
        guard count>0,stride>=12,vertices.count >= (count-1)*stride+12,[2,4].contains(indexSize),indices.count >= faceCount*3*indexSize else { return SCNGeometry() }
        let source = SCNGeometrySource(data: vertices, semantic: .vertex, vectorCount: count, usesFloatComponents: true, componentsPerVector: 3, bytesPerComponent: 4, dataOffset: 0, dataStride: stride)
        let faces = SCNGeometryElement(data: indices, primitiveType: .triangles, primitiveCount: faceCount, bytesPerIndex: indexSize)
        var normals=Array(repeating:SIMD3<Float>(repeating:0),count:count)
        func vertex(_ index:Int) -> SIMD3<Float> { vertices.withUnsafeBytes { raw in SIMD3<Float>(raw.loadUnaligned(fromByteOffset:index*stride,as:Float.self),raw.loadUnaligned(fromByteOffset:index*stride+4,as:Float.self),raw.loadUnaligned(fromByteOffset:index*stride+8,as:Float.self)) } }
        for face in 0..<faceCount {
            let ids=(0..<3).map { component in indices.withUnsafeBytes { raw -> Int in let offset=(face*3+component)*indexSize;return indexSize==2 ? Int(raw.loadUnaligned(fromByteOffset:offset,as:UInt16.self)) : Int(raw.loadUnaligned(fromByteOffset:offset,as:UInt32.self)) } }
            if ids.allSatisfy({ $0<count }) { let normal=simd_cross(vertex(ids[1])-vertex(ids[0]),vertex(ids[2])-vertex(ids[0]));for id in ids { normals[id] += normal } }
        }
        let normalSource=SCNGeometrySource(normals:normals.map { n in let length=simd_length(n);let value=length>0.000001 ? n/length : SIMD3<Float>(0,1,0);return SCNVector3(value.x,value.y,value.z) })
        let geometry = SCNGeometry(sources: [source,normalSource], elements: [faces])
        let material = SCNMaterial()
        material.diffuse.contents = UIColor(red:0.025,green:0.30,blue:0.25,alpha:1)
        material.transparency = 1.0
        material.lightingModel = .physicallyBased
        material.fillMode = lines ? .lines : .fill
        material.isDoubleSided = true
        material.roughness.contents = 0.9
        geometry.materials = [material]
        geometry.subdivisionLevel=1
        geometry.wantsAdaptiveSubdivision=true
        return geometry
    }
}
final class CaptureGate: @unchecked Sendable {
    private let lock = NSLock()
    private var archive: MeshArchive?
    private var previews: [UUID: MeshPiece] = [:]
    private var previewScheduled = false
    func offer(_ mesh: MeshPiece,id: UUID) -> Bool { lock.lock();defer { lock.unlock() };previews[id]=mesh;let launch = !previewScheduled;previewScheduled=true;return launch }
    func takePreviews() -> [UUID:MeshPiece] { lock.lock();defer { lock.unlock() };let result=previews;previews=[:];previewScheduled=false;return result }
    func set(_ value: MeshArchive?) { lock.lock(); archive = value; lock.unlock() }
    func get() -> MeshArchive? { lock.lock(); defer { lock.unlock() }; return archive }
}
final class WorldMapWaiter: @unchecked Sendable {
    private let lock=NSLock()
    private var continuation: CheckedContinuation<ARWorldMap?,Never>?
    init(_ continuation: CheckedContinuation<ARWorldMap?,Never>) { self.continuation=continuation }
    func finish(_ map: ARWorldMap?) { lock.lock();let callback=continuation;continuation=nil;lock.unlock();callback?.resume(returning:map) }
}
@MainActor final class HouseScanner: NSObject, ObservableObject, ARSessionDelegate {
    let view = SCNView(frame: .zero)
    private(set) var session = ARSession()
    private let gate = CaptureGate()
    private var archive: MeshArchive?
    private var nodes: [UUID: SCNNode] = [:]
    private let cameraNode = SCNNode()
    @Published var message = "Start scan. Detected surfaces appear as a green envelope."
    @Published var scanning = false
    @Published var busy = false
    @Published var surfaceCount = 0
    @Published var savedCount = 0
    @Published var exportURL: URL?
    @Published var canResume=false
    @Published var hasLiveSession=false
    @Published var relocalizing=false
    private var mapSaving=false
    let matcher=RescanClient()
    private var rescanReference: MeshArchive?
    private var proposedTransform: simd_float4x4?
    @Published var tagPhoto: UIImage?
    @Published var tagCoordinatesURL: URL?
    @Published var tagPatternWidth = "63"
    private let imageContext = CIContext()
    private let tagTextureRoot = SCNNode()
    @Published var alignmentReview=false
    @Published var rescanActive=false
    private var root: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("RhoScans") }
    static var supported: Bool { ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh) }
    override init() {
        super.init()
        session.delegate = self
        view.scene = SCNScene(); view.backgroundColor = .black
        view.preferredFramesPerSecond = 30; view.antialiasingMode = .multisampling2X
        cameraNode.camera = SCNCamera();cameraNode.camera?.wantsHDR=true;cameraNode.camera?.exposureOffset = -0.7;cameraNode.camera?.wantsExposureAdaptation=false; cameraNode.camera?.zNear = 0.03; cameraNode.camera?.zFar = 1000
        view.scene?.rootNode.addChildNode(cameraNode); view.scene?.rootNode.addChildNode(tagTextureRoot); view.pointOfView = cameraNode
        let fill=SCNNode();fill.light=SCNLight();fill.light?.type = .ambient;fill.light?.intensity=100;view.scene?.rootNode.addChildNode(fill)
        let key=SCNNode();key.light=SCNLight();key.light?.type = .directional;key.light?.intensity=500;key.eulerAngles=SCNVector3(-0.8,-0.5,0);view.scene?.rootNode.addChildNode(key)
        let headlight=SCNNode();headlight.light=SCNLight();headlight.light?.type = .omni;headlight.light?.intensity=12;cameraNode.addChildNode(headlight)
        restore()
        Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds:20_000_000_000)
                guard let self else { return }
                if self.scanning && !self.relocalizing { await self.saveTrackingMap() }
            }
        }
        if ProcessInfo.processInfo.arguments.contains("--capture-self-test") {
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                start()
                try? await Task.sleep(nanoseconds: 15_000_000_000)
                finish()
                while busy { try? await Task.sleep(nanoseconds: 200_000_000) }
                let result: [String: Any] = ["captured": surfaceCount, "saved": savedCount, "exported": exportURL != nil, "message": message]
                let report=FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("CaptureSelfTest.json")
                if let bytes=try? JSONSerialization.data(withJSONObject:result,options:.prettyPrinted) { try? bytes.write(to:report,options:.atomic) }
            }
        }
    }
    private func observeSaves(_ store: MeshArchive) {
        store.onSaved = { [weak self, weak store] count, error in
            Task { @MainActor in
                guard let self, self.archive === store else { return }
                self.savedCount = count
                if let error { self.gate.set(nil); self.session.pause(); self.scanning = false; self.message = "Saving failed: \(error). Scan stopped; existing saved sections are retained." }
            }
        }
    }
    private func restore() {
        do {
            let folders = try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: [.creationDateKey]).sorted { $0.lastPathComponent > $1.lastPathComponent }
            for folder in folders {
                if FileManager.default.fileExists(atPath:folder.appendingPathComponent(".incomplete-merge").path) || FileManager.default.fileExists(atPath:folder.appendingPathComponent(".reference-only").path) { continue }
                let store = try MeshArchive(directory: folder), files = try store.files()
                if files.isEmpty { continue }
                archive = store
                if let name=try? String(contentsOf:folder.appendingPathComponent("rescan-parent.txt"),encoding:.utf8), !name.contains("/"),FileManager.default.fileExists(atPath:root.appendingPathComponent(name).path) { rescanReference=try? MeshArchive(directory:root.appendingPathComponent(name));rescanActive=rescanReference != nil }
                canResume=FileManager.default.fileExists(atPath:folder.appendingPathComponent("tracking.worldmap").path);savedCount = files.count; surfaceCount = files.count; observeSaves(store)
                let output = folder.appendingPathComponent("House.usdz")
                if FileManager.default.fileExists(atPath: output.path) { exportURL = output }
                message = "Recovered \(files.count) saved mesh sections. Export recovery, or start a separate new scan."
                return
            }
        } catch { if FileManager.default.fileExists(atPath: root.path) { message = "Could not open saved scans: \(error.localizedDescription). Existing files were retained." } }
    }
    func start(rescan reference: MeshArchive? = nil) {
        guard Self.supported, !busy else { return }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { allowed in Task { @MainActor in if allowed { self.start(rescan:reference) } else { self.message = "Camera permission is required for ARKit tracking. A color photo is saved when you tap Capture tag photo." } } }; return
        case .authorized: break
        default: message = "Enable camera access in Settings for ARKit tracking."; return
        }
        do {
            let name = String(format: "%020.0f", Date().timeIntervalSince1970*1000) + "-" + UUID().uuidString
            let store = try MeshArchive(directory: root.appendingPathComponent(name))
            archive = store; observeSaves(store); gate.set(nil)
            tagPhoto=nil;tagCoordinatesURL=nil;tagTextureRoot.childNodes.forEach { $0.removeFromParentNode() }
            rescanReference=reference;rescanActive=reference != nil;alignmentReview=false;proposedTransform=nil
            if let reference { try Data(reference.directory.lastPathComponent.utf8).write(to:store.directory.appendingPathComponent("rescan-parent.txt"),options:.atomic) }
            surfaceCount = 0; savedCount = 0; exportURL = nil;canResume=false;relocalizing=false
            nodes.values.forEach { $0.removeFromParentNode() }; nodes = [:]
            let config = ARWorldTrackingConfiguration(); config.sceneReconstruction = .mesh
            config.planeDetection = [.horizontal, .vertical]; config.environmentTexturing = .none
            hasLiveSession=true;scanning = true; session.run(config, options: [.resetTracking, .removeExistingAnchors])
            message = reference == nil ? "Detecting surfaces… Captured sections save automatically." : "Rescan: first capture a previously scanned corner, floor and distinctive objects. Then pause to match surfaces."
        } catch { message = "Cannot create a saved scan: \(error.localizedDescription)" }
    }
    nonisolated private func receive(_ anchors: [ARAnchor]) {
        guard let store = gate.get() else { return }
        for case let anchor as ARMeshAnchor in anchors {
            let g=anchor.geometry,v=g.vertices,f=g.faces
            guard v.count > 0, f.count > 0, v.offset + (v.count-1)*v.stride+12 <= v.buffer.length else { continue }
            let piece = MeshPiece(vertices: Data(bytes:v.buffer.contents().advanced(by:v.offset),count:(v.count-1)*v.stride+12),stride:v.stride,count:v.count,indices:Data(bytes:f.buffer.contents(),count:f.count*f.indexCountPerPrimitive*f.bytesPerIndex),faceCount:f.count,indexSize:f.bytesPerIndex,transform:anchor.transform)
            let matrix = (0..<4).flatMap { c in (0..<4).map { r in anchor.transform[c][r] } }
            store.put(SavedMesh(vertices:piece.vertices,stride:piece.stride,count:piece.count,indices:piece.indices,faceCount:piece.faceCount,indexSize:piece.indexSize,transform:matrix),id:anchor.identifier)
            if gate.offer(piece,id:anchor.identifier) {
                Task { @MainActor in
                    let updates=gate.takePreviews()
                    guard archive === store, scanning else { return }
                    for (id,piece) in updates {
                        let node=nodes[id] ?? SCNNode()
                        node.geometry=piece.geometry(lines:false);node.simdTransform=piece.transform
                        if nodes[id] == nil { nodes[id]=node;view.scene?.rootNode.addChildNode(node) }
                    }
                    surfaceCount=nodes.count;message="Capturing surfaces · green envelope · saving automatically"
                }
            }
        }
    }
    nonisolated func session(_ session: ARSession, didAdd anchors: [ARAnchor]) { receive(anchors) }
    nonisolated func session(_ session: ARSession, didUpdate anchors: [ARAnchor]) { receive(anchors) }
    // Removed live anchors do not erase already scanned geometry or its saved file.
    nonisolated func session(_ session: ARSession, didUpdate frame: ARFrame) {
        let camera=frame.camera
        Task { @MainActor in
            guard scanning || alignmentReview else { return }
            if scanning,!busy,case .normal=camera.trackingState,let store=archive { relocalizing=false;gate.set(store) }
            let orientation=view.window?.windowScene?.interfaceOrientation ?? .portrait
            cameraNode.simdTransform=(alignmentReview ? (proposedTransform ?? matrix_identity_float4x4) : matrix_identity_float4x4)*camera.viewMatrix(for:orientation).inverse
            if view.bounds.width>0 && view.bounds.height>0 { cameraNode.camera?.projectionTransform=SCNMatrix4(camera.projectionMatrix(for:orientation,viewportSize:view.bounds.size,zNear:0.03,zFar:1000)) }
        }
    }
    private func saveTrackingMap() async {
        guard !mapSaving, let store=archive, let frame=session.currentFrame,
              frame.worldMappingStatus == .mapped || frame.worldMappingStatus == .extending else { return }
        mapSaving=true;defer { mapSaving=false }
        let current=session
        let map: ARWorldMap? = await withCheckedContinuation { continuation in
            let waiter=WorldMapWaiter(continuation)
            DispatchQueue.global().asyncAfter(deadline:.now()+10) { waiter.finish(nil) }
            current.getCurrentWorldMap { map,_ in waiter.finish(map) }
        }
        guard let map, archive === store else { return }
        map.anchors=map.anchors.filter { !($0 is ARMeshAnchor) }
        let url=store.directory.appendingPathComponent("tracking.worldmap")
        do {
            try await Task.detached(priority:.utility) {
                let bytes=try NSKeyedArchiver.archivedData(withRootObject:map,requiringSecureCoding:true)
                try bytes.write(to:url,options:.atomic)
            }.value
            canResume=true
        } catch { message="Mesh saved, but resume-map saving failed: \(error.localizedDescription)" }
    }
    func resume() {
        guard !busy,!scanning,let store=archive,(canResume || hasLiveSession) else { return }
        busy=true;message="Loading saved surfaces…"
        Task { @MainActor in
            defer { busy=false }
            do {
                var savedMap: ARWorldMap?
                if !hasLiveSession {
                    let bytes=try Data(contentsOf:store.directory.appendingPathComponent("tracking.worldmap"))
                    guard let map=try NSKeyedUnarchiver.unarchivedObject(ofClass:ARWorldMap.self,from:bytes) else { throw ScanFailure(message:"Saved tracking map is invalid.") }
                    savedMap=map
                }
                nodes.values.forEach { $0.removeFromParentNode() };nodes=[:]
                let files=try store.files()
                for file in files {
                    let saved=try PropertyListDecoder().decode(SavedMesh.self,from:Data(contentsOf:file))
                    guard saved.transform.count==16 else { continue }
                    var transform=matrix_identity_float4x4
                    for c in 0..<4 { for r in 0..<4 { transform[c][r]=saved.transform[c*4+r] } }
                    let piece=MeshPiece(vertices:saved.vertices,stride:saved.stride,count:saved.count,indices:saved.indices,faceCount:saved.faceCount,indexSize:saved.indexSize,transform:transform)
                    let node=SCNNode(geometry:piece.geometry(lines:false));node.simdTransform=transform
                    if let id=UUID(uuidString:file.deletingPathExtension().lastPathComponent) { nodes[id]=node;view.scene?.rootNode.addChildNode(node) }
                    await Task.yield()
                }
                let config=ARWorldTrackingConfiguration();config.sceneReconstruction = .mesh;config.planeDetection=[.horizontal,.vertical];config.initialWorldMap=savedMap
                gate.set(nil);relocalizing=true;scanning=true;exportURL=nil
                if hasLiveSession { session.run(config) } else { session.run(config,options:[.resetTracking,.removeExistingAnchors]);hasLiveSession=true }
                message="Return to a previously scanned area and move slowly. Waiting for ARKit to restore alignment; new mesh is blocked until then."
            } catch { message="Cannot resume: \(error.localizedDescription). Saved mesh remains unchanged." }
        }
    }
    func finish() {
        guard !busy, let store=archive else { return }
        if scanning, let frame=session.currentFrame { receive(frame.anchors) }
        gate.set(nil); scanning=false;busy=true
        message = "Saving final sections, then exporting… Original scan files remain on disk."
        Task { @MainActor in
            defer { busy=false }
            do {
                await saveTrackingMap()
                session.pause()
                nodes.values.forEach { $0.removeFromParentNode() };nodes=[:]
                try await store.flush(); savedCount=try store.files().count; surfaceCount=max(surfaceCount,savedCount)
                guard savedCount>0 else { message="No ARKit mesh sections were received. No export was attempted. The capture counter must increase before a scan can be exported."; return }
                exportURL=try await store.export()
                if let reference=rescanReference {
                    message="Matching overlap with the saved house on your Mac…"
                    let (transform,summary)=try await matcher.match(reference:reference,patch:store)
                    proposedTransform=transform;alignmentReview=true
                    try await showAlignment(reference:reference,patch:store,transform:transform)
                    message=summary
                } else { message="USDZ saved. Your raw scan sections are also preserved for recovery." }
            } catch { message="\(error.localizedDescription) Saved scan sections are retained; continue for more overlap or retry." }
        }
    }
    private func loadSurfacePreview(_ store:MeshArchive,transform:simd_float4x4 = matrix_identity_float4x4,patch:Bool=false) async throws {
        for file in try store.files() {
            let mesh=try PropertyListDecoder().decode(SavedMesh.self,from:Data(contentsOf:file));guard mesh.transform.count==16 else { continue }
            var local=matrix_identity_float4x4;for c in 0..<4 { for r in 0..<4 { local[c][r]=mesh.transform[c*4+r] } }
            let piece=MeshPiece(vertices:mesh.vertices,stride:mesh.stride,count:mesh.count,indices:mesh.indices,faceCount:mesh.faceCount,indexSize:mesh.indexSize,transform:local)
            let node=SCNNode(geometry:piece.geometry(lines:false));node.simdTransform=transform*local
            if patch { node.geometry?.firstMaterial?.diffuse.contents=UIColor.systemOrange }
            let id=UUID();nodes[id]=node;view.scene?.rootNode.addChildNode(node);await Task.yield()
        }
    }
    private func showAlignment(reference:MeshArchive,patch:MeshArchive,transform:simd_float4x4) async throws {
        nodes.values.forEach { $0.removeFromParentNode() };nodes=[:]
        try await loadSurfacePreview(reference)
        try await loadSurfacePreview(patch,transform:transform,patch:true)
        cameraNode.simdTransform=transform*cameraNode.simdTransform
        let config=ARWorldTrackingConfiguration();config.sceneReconstruction = .mesh;config.planeDetection=[.horizontal,.vertical];session.run(config)
    }
    func loadReference(_ url:URL,startTagPatch:Bool=false) {
        guard !busy,!scanning else { message="Pause and save the current patch before loading a reference.";return }
        busy=true;message="Loading previous scan…"
        let access=url.startAccessingSecurityScopedResource()
        Task { @MainActor in
            defer { if access { url.stopAccessingSecurityScopedResource() };busy=false }
            do {
                let reference=try await ReferenceImporter.load(url)
                if startTagPatch {
                    busy=false
                    start(rescan:reference)
                } else if let patch=archive,savedCount>0 {
                    rescanReference=reference;rescanActive=true
                    try Data(reference.directory.lastPathComponent.utf8).write(to:patch.directory.appendingPathComponent("rescan-parent.txt"),options:.atomic)
                    message="Previous scan loaded. Match the saved patch, or Continue scan to capture overlap first."
                } else {
                    archive=reference;observeSaves(reference);savedCount=try reference.files().count;surfaceCount=savedCount
                    canResume=false;hasLiveSession=false;rescanReference=nil;rescanActive=false
                    message="Previous scan loaded. Choose Rescan missing areas, starting with an overlapping area."
                }
            } catch { message="Reference import failed: \(error.localizedDescription). Existing saved scans are unchanged." }
        }
    }
    func captureTagPhoto() {
        tagPhoto=nil
        guard scanning,rescanActive,!relocalizing,let store=archive,let frame=session.currentFrame,
              case .normal = frame.camera.trackingState else {
            message="Wait for normal tracking before taking the tag photo.";return
        }
        let original=CIImage(cvPixelBuffer:frame.capturedImage)
        let scale=min(1,1280/max(original.extent.width,original.extent.height))
        let image=original.transformed(by:CGAffineTransform(scaleX:scale,y:scale))
        guard let rendered=imageContext.createCGImage(image,from:image.extent.integral),
              let jpeg=UIImage(cgImage:rendered).jpegData(compressionQuality:0.82) else {
            message="Could not capture the tag photo. Try again.";return
        }
        let k=frame.camera.intrinsics
        let sx=Float(rendered.width)/Float(frame.camera.imageResolution.width)
        let sy=Float(rendered.height)/Float(frame.camera.imageResolution.height)
        // Keep the camera image in sensor orientation, matching these intrinsics.
        let metadata:[String:Any]=[
            "width":rendered.width,"height":rendered.height,
            "intrinsics":["fx":k[0][0]*sx,"fy":k[1][1]*sy,"cx":(k[2][0]+0.5)*sx-0.5,"cy":(k[2][1]+0.5)*sy-0.5],
            "camera_to_patch":(0..<4).flatMap { c in (0..<4).map { r in frame.camera.transform[c][r] } }
        ]
        do {
            try jpeg.write(to:store.directory.appendingPathComponent("tag-frame.jpg"),options:.atomic)
            try JSONSerialization.data(withJSONObject:metadata)
                .write(to:store.directory.appendingPathComponent("tag-frame.json"),options:.atomic)
            tagPhoto=UIImage(cgImage:rendered,scale:1,orientation:.right)
            tagCoordinatesURL=nil
            message="Tag photo saved. Check that all corners are visible, then scan the nearby overlap."
        } catch { message="Could not save the tag photo: \(error.localizedDescription)" }
    }
    func exportTagSurvey() {
        guard !busy,let reference=rescanReference,let patch=archive,let match=proposedTransform else { return }
        guard let width=Double(tagPatternWidth),width.isFinite,(20...1000).contains(width) else {
            message="Enter the full printed pattern width in millimeters.";return
        }
        guard FileManager.default.fileExists(atPath:patch.directory.appendingPathComponent("tag-frame.json").path) else {
            message="Choose More overlap, continue scanning, and take a tag photo first.";return
        }
        busy=true;message="Finding tags and exporting coordinates in the reference scan…"
        Task { @MainActor in
            defer { busy=false }
            do {
                tagCoordinatesURL=try await matcher.exportTagCoordinates(reference:reference,patch:patch,transform:match,patternWidth:width)
                if let tagCoordinatesURL { showTagTextures(from:tagCoordinatesURL) }
                message="Tag coordinates saved. Share the JSON to your Mac."
            } catch { message=error.localizedDescription }
        }
    }
    private func showTagTextures(from url:URL) {
        tagTextureRoot.childNodes.forEach { $0.removeFromParentNode() }
        guard let data=try? Data(contentsOf:url),
              let output=(try? JSONSerialization.jsonObject(with:data)) as? [String:Any],
              let photo=output["photo"] as? [String:Any], let encoded=photo["jpeg"] as? String,
              let bytes=Data(base64Encoded:encoded),let image=CIImage(data:bytes),
              let tags=output["tags"] as? [[String:Any]] else { return }
        func vector(_ value:Any?) -> SIMD3<Float>? {
            guard let parts=value as? [Double],parts.count==3 else { return nil }
            return SIMD3<Float>(Float(parts[0]),Float(parts[1]),Float(parts[2]))
        }
        for tag in tags {
            guard let corners=tag["corners"] as? [[Double]],corners.count==4,
                  corners.allSatisfy({$0.count==2}),let center=vector(tag["center_m"]),
                  let right=vector(tag["right"]),let down=vector(tag["down"]),
                  let front=vector(tag["front"]),let width=tag["pattern_mm"] as? Double,
                  let correction=CIFilter(name:"CIPerspectiveCorrection") else { continue }
            // Detector corners are bottom-left, bottom-right, top-right, top-left.
            let keys=["inputBottomLeft","inputBottomRight","inputTopRight","inputTopLeft"]
            correction.setValue(image,forKey:kCIInputImageKey)
            for (key,point) in zip(keys,corners) {
                correction.setValue(CIVector(x:point[0],y:image.extent.height-1-point[1]),forKey:key)
            }
            guard let output=correction.outputImage,let texture=imageContext.createCGImage(output,from:output.extent) else { continue }
            let size=CGFloat(width*5/9000)
            let plane=SCNPlane(width:size,height:size)
            let material=SCNMaterial();material.diffuse.contents=UIImage(cgImage:texture)
            material.lightingModel = .constant;plane.materials=[material]
            let node=SCNNode(geometry:plane)
            node.simdTransform=simd_float4x4(columns:(SIMD4(right,0),SIMD4(-down,0),SIMD4(front,0),SIMD4(center+front*0.003,1)))
            tagTextureRoot.addChildNode(node)
        }
    }
    func startRescan() { guard savedCount>0,!scanning,!busy,let reference=archive else { return };start(rescan:reference) }
    func rejectAlignment() {
        if let transform=proposedTransform { cameraNode.simdTransform=transform.inverse*cameraNode.simdTransform }
        proposedTransform=nil;alignmentReview=false;tagCoordinatesURL=nil;tagTextureRoot.childNodes.forEach { $0.removeFromParentNode() };session.pause()
        nodes.values.forEach { $0.removeFromParentNode() };nodes=[:]
        message="Match rejected. Both scans are saved separately. Continue scanning more distinctive overlap."
    }
    func acceptAlignment() {
        guard !busy,let reference=rescanReference,let patch=archive,let transform=proposedTransform else { return }
        busy=true;message="Saving a separate combined scan… Originals remain unchanged."
        Task { @MainActor in
            defer { busy=false }
            do {
                let combined=try await RescanClient.merge(reference:reference,patch:patch,transform:transform)
                let result=try await combined.export()
                // ARKit defines the new origin relative to the old coordinate system.
                session.setWorldOrigin(relativeTransform:transform.inverse)
                archive=combined;observeSaves(combined);savedCount=try combined.files().count;surfaceCount=savedCount
                exportURL=result;rescanReference=nil;rescanActive=false;alignmentReview=false;proposedTransform=nil;canResume=FileManager.default.fileExists(atPath:combined.directory.appendingPathComponent("tracking.worldmap").path)
                message="Aligned scan saved. Share its USDZ, or Continue scan in the aligned live session. Originals remain untouched."
            } catch { message="Merge failed: \(error.localizedDescription). Both original scans are unchanged." }
        }
    }
    func memoryPressure() {
        guard scanning else { return }
        gate.set(nil);session.delegate=nil;session.pause();session=ARSession();session.delegate=self;scanning=false;hasLiveSession=false
        nodes.values.forEach { $0.removeFromParentNode() };nodes=[:]
        message="Memory pressure stopped scanning. Saved sections remain; use Retry export."
        if let store=archive { Task { @MainActor in try? await store.flush();savedCount=(try? store.files().count) ?? savedCount } }
    }
    nonisolated func sessionWasInterrupted(_ session: ARSession) {
        gate.set(nil); session.pause()
        Task { @MainActor in scanning=false; message="Tracking interrupted. Saved sections are retained; export them before beginning a new scan." }
    }
    nonisolated func session(_ session: ARSession, didFailWithError error: Error) {
        gate.set(nil); session.pause()
        Task { @MainActor in scanning=false;hasLiveSession=false;message="ARKit stopped: \(error.localizedDescription). Saved sections are retained." }
    }
    nonisolated func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
        let status: String
        switch camera.trackingState {
        case .normal:
            Task { @MainActor in
                if scanning && !busy,let store=archive { relocalizing=false;gate.set(store);message="Aligned · continue scanning missing surfaces" }
            }
            return
        case .notAvailable: gate.set(nil);status="Tracking unavailable. Saved surfaces remain."
        case .limited(let reason): gate.set(nil);status="Tracking limited (\(reason)). Move slowly in good light; saved surfaces remain."
        }
        Task { @MainActor in if scanning { message=status } }
    }
}
struct CaptureSurface: UIViewRepresentable {
    let scanner: HouseScanner
    func makeUIView(context: Context) -> SCNView { scanner.view }
    func updateUIView(_ view: SCNView, context: Context) {}
}
struct ScanScreen: View {
    @StateObject private var scanner=HouseScanner()
    @State private var confirmStart=false
    @State private var alignmentSettings=false
    @State private var importingReference=false
    @State private var showingTagPhoto=false
    @State private var startTagPatch=false
    var body: some View {
        VStack(spacing:12) {
            if HouseScanner.supported { CaptureSurface(scanner:scanner).clipShape(RoundedRectangle(cornerRadius:14)) }
            else { ContentUnavailableView("LiDAR device required",systemImage:"viewfinder",description:Text("Use a supported physical LiDAR iPad or iPhone.")) }
            Text(scanner.message).font(.callout).frame(maxWidth:.infinity,alignment:.leading)
            Text("\(scanner.surfaceCount) captured · \(scanner.savedCount) saved").font(.caption).foregroundStyle(.secondary)
            if scanner.savedCount>0 && !scanner.hasLiveSession && !scanner.canResume { Text("This scan has no saved tracking map. It can be exported, but new patches need alignment before merging.").font(.caption).foregroundStyle(.secondary) }
            HStack {
                if scanner.busy { ProgressView("Processing…") }
                else if scanner.alignmentReview { Button("Accept alignment") { scanner.acceptAlignment() }.buttonStyle(.borderedProminent);Button("More overlap") { scanner.rejectAlignment() } }
                else if scanner.scanning { Button(scanner.savedCount>0 ? (scanner.rescanActive ? "Pause & Match" : "Pause & Export") : "Pause scan") { scanner.finish() }.buttonStyle(.borderedProminent) }
                else {
                    Button("Load previous scan") { startTagPatch=false;importingReference=true }
                    Button("Scan tags against USDZ") { startTagPatch=true;importingReference=true }
                    if scanner.savedCount>0 && !scanner.rescanActive { Button("Rescan missing areas") { scanner.startRescan() }.buttonStyle(.bordered) }
                    if scanner.canResume || scanner.hasLiveSession { Button("Continue scan") { scanner.resume() }.buttonStyle(.borderedProminent) }
                    if let url=scanner.exportURL { ShareLink(item:url) { Label("Save USDZ",systemImage:"square.and.arrow.up") }.buttonStyle(.borderedProminent) }
                    if scanner.savedCount>0 { Button(scanner.rescanActive ? "Match saved patch" : (scanner.exportURL == nil ? "Retry export" : "Export again")) { scanner.finish() }.buttonStyle(.bordered) }
                    Button(scanner.savedCount>0 ? "New scan" : "Start scan") { if scanner.savedCount>0 { confirmStart=true } else { scanner.start() } }.disabled(!HouseScanner.supported)
                }
            }
            if scanner.scanning && scanner.rescanActive {
                Button("Capture tag photo") {
                    scanner.captureTagPhoto()
                    showingTagPhoto=scanner.tagPhoto != nil
                }.buttonStyle(.bordered)
            }
            if scanner.alignmentReview && !scanner.busy {
                HStack {
                    TextField("Pattern width (mm)",text:$scanner.tagPatternWidth)
                        .keyboardType(.decimalPad).textFieldStyle(.roundedBorder).frame(maxWidth:170)
                    Button("Use alignment & export tag coordinates") { scanner.exportTagSurvey() }.buttonStyle(.bordered)
                }
            }
            if let coordinates=scanner.tagCoordinatesURL {
                ShareLink(item:coordinates) { Label("Share tag coordinates",systemImage:"square.and.arrow.up") }
            }
            Button("Alignment settings") { alignmentSettings=true }.font(.caption)
        }.fileImporter(isPresented:$importingReference,allowedContentTypes:[UTType(filenameExtension:"usdz") ?? .data]) { result in switch result { case .success(let url):scanner.loadReference(url,startTagPatch:startTagPatch);case .failure(let error):scanner.message=error.localizedDescription } }.sheet(isPresented:$alignmentSettings) { AlignmentSettings(client:scanner.matcher) }.padding().background(Color.black).preferredColorScheme(.dark)
        .sheet(isPresented:$showingTagPhoto) {
            VStack {
                if let image=scanner.tagPhoto { Image(uiImage:image).resizable().scaledToFit() }
                Button("Done") { showingTagPhoto=false }.buttonStyle(.borderedProminent)
            }.padding()
        }
        .confirmationDialog("Begin a separate new scan? Previous saved scans remain on disk.",isPresented:$confirmStart,titleVisibility:.visible) { Button("New scan") { scanner.start() } }
        .onReceive(NotificationCenter.default.publisher(for:UIApplication.didReceiveMemoryWarningNotification)) { _ in scanner.memoryPressure() }
        .onAppear { UIApplication.shared.isIdleTimerDisabled=true }
        .onDisappear { scanner.session.pause(); UIApplication.shared.isIdleTimerDisabled=false }
    }
}

struct AlignmentSettings: View {
    @ObservedObject var client:RescanClient
    @Environment(\.dismiss) private var dismiss
    var body:some View {
        NavigationStack { Form {
            Section("Mac scan site") { TextField("http://laika.local:5182",text:$client.server).textInputAutocapitalization(.never).autocorrectionDisabled();Text("On the Mac, open localhost:5182 and generate a pairing code.") }
            Section("Pair companion") { TextField("Six-digit code",text:$client.code).keyboardType(.numberPad);Button("Pair") { Task { await client.pair() } };Text(client.status) }
            Section { Text("Matching happens locally on your Mac. Scan a previously captured corner, floor and distinctive furniture. A single flat wall cannot establish a unique position. Inspect the proposed cyan/orange overlap before accepting.") }
        }.navigationTitle("Surface alignment").toolbar { Button("Done") { dismiss() } } }
    }
}
