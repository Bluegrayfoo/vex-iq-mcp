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
    let isSurvey: Bool
    @Published var texturedSurfaceURL: URL?
    @Published var correctedHouseURL: URL?
    @Published private(set) var surveyLocated=false
    private(set) var originalSurveyURL: URL?
    private(set) var surveyViewPose: simd_float4x4?
    private var surveyHasTrackingMap=false
    @Published private(set) var waitingForSurveyPosition=false
    @Published private(set) var surveyPositionTimedOut=false
    private var surveyOriginName: String?
    private var surveySearchStarted: TimeInterval = 0
    private var surveyLastMeshSave: TimeInterval = 0
    lazy var surveyCameraView: ARSCNView = {
        let view=ARSCNView()
        view.session=session
        return view
    }()
    private var texturedSurvey: MeshArchive?
    private var surveyFrames: [SurveyFrame] = []
    private var captureTask: Task<SurveyFrame?,Error>?
    private var lastFrameTime: TimeInterval = 0
    private var lastFramePose: simd_float4x4?
    @Published var tagCoordinatesURL: URL?
    @Published var tagPatternWidth = "63"
    private let imageContext = CIContext()
    @Published var alignmentReview=false
    @Published var rescanActive=false
    private var root: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent(isSurvey ? "AprilTagSurveys" : "RhoScans") }
    static var supported: Bool { ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh) }
    init(isSurvey: Bool = false) {
        self.isSurvey=isSurvey
        super.init()
        session.delegate = self
        view.scene = SCNScene(); view.backgroundColor = .black
        view.preferredFramesPerSecond = 30; view.antialiasingMode = .multisampling2X
        cameraNode.camera = SCNCamera();cameraNode.camera?.wantsHDR=true;cameraNode.camera?.exposureOffset = -0.7;cameraNode.camera?.wantsExposureAdaptation=false; cameraNode.camera?.zNear = 0.03; cameraNode.camera?.zFar = 1000
        view.scene?.rootNode.addChildNode(cameraNode); view.pointOfView = cameraNode
        let fill=SCNNode();fill.light=SCNLight();fill.light?.type = .ambient;fill.light?.intensity=100;view.scene?.rootNode.addChildNode(fill)
        let key=SCNNode();key.light=SCNLight();key.light?.type = .directional;key.light?.intensity=500;key.eulerAngles=SCNVector3(-0.8,-0.5,0);view.scene?.rootNode.addChildNode(key)
        let headlight=SCNNode();headlight.light=SCNLight();headlight.light?.type = .omni;headlight.light?.intensity=12;cameraNode.addChildNode(headlight)
        if isSurvey { message="On the iPad that captured the house, choose the exported USDZ." }
        else { restore() }
        Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds:20_000_000_000)
                guard let self else { return }
                if self.scanning && !self.isSurvey && !self.relocalizing { await self.saveTrackingMap() }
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
    func start(rescan reference: MeshArchive? = nil, worldMap: ARWorldMap? = nil) {
        guard Self.supported, !busy else { return }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .notDetermined:
            Task { @MainActor in
                if await AVCaptureDevice.requestAccess(for:.video) { start(rescan:reference,worldMap:worldMap) }
                else { message="Camera permission is required for ARKit tracking." }
            }
            return
        case .authorized: break
        default: message = "Enable camera access in Settings for ARKit tracking."; return
        }
        do {
            let name = String(format: "%020.0f", Date().timeIntervalSince1970*1000) + "-" + UUID().uuidString
            let store = try MeshArchive(directory: root.appendingPathComponent(name))
            archive = store; observeSaves(store); gate.set(nil)
            tagCoordinatesURL=nil;texturedSurfaceURL=nil;correctedHouseURL=nil;texturedSurvey=nil
            surveyHasTrackingMap=worldMap != nil;surveyLocated=false;surveyViewPose=nil
            waitingForSurveyPosition=false;surveyPositionTimedOut=false;surveyOriginName=nil;surveyLastMeshSave=0
            surveyFrames=[];lastFrameTime=0;lastFramePose=nil
            rescanReference=reference;rescanActive=reference != nil;alignmentReview=false;proposedTransform=nil
            if let reference { try Data(reference.directory.lastPathComponent.utf8).write(to:store.directory.appendingPathComponent("rescan-parent.txt"),options:.atomic) }
            surfaceCount = 0; savedCount = 0; exportURL = nil;canResume=false;relocalizing=false
            nodes.values.forEach { $0.removeFromParentNode() }; nodes = [:]
            hasLiveSession=true;scanning=true
            if isSurvey {
                // Attach the camera renderer before running the same session that supplies the survey.
                _=surveyCameraView
                if let worldMap {
                    let name="rho.survey."+UUID().uuidString
                    worldMap.anchors.append(ARAnchor(name:name,transform:matrix_identity_float4x4))
                    surveyOriginName=name
                    waitingForSurveyPosition=true;relocalizing=true
                    surveySearchStarted=ProcessInfo.processInfo.systemUptime
                    let tracking=ARWorldTrackingConfiguration()
                    tracking.initialWorldMap=worldMap
                    session.run(tracking,options:[.resetTracking,.removeExistingAnchors])
                    message="Point the camera at recognizable parts of the room from the original scan."
                } else {
                    session.run(surveyCaptureConfiguration(),options:[.resetTracking,.removeExistingAnchors])
                    message="No matching tracking map was found. You can capture and save a textured surface."
                }
            } else {
                let config=ARWorldTrackingConfiguration()
                config.sceneReconstruction = .mesh
                config.planeDetection=[.horizontal,.vertical]
                session.run(config,options:[.resetTracking,.removeExistingAnchors])
                message=reference == nil ? "Detecting surfaces… Captured sections save automatically."
                    : "Rescan: first capture a previously scanned corner, floor and distinctive objects. Then pause to match surfaces."
            }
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
            if !isSurvey,gate.offer(piece,id:anchor.identifier) {
                Task { @MainActor in
                    let updates=gate.takePreviews()
                    guard archive === store, scanning else { return }
                    for (id,piece) in updates {
                        let node=nodes[id] ?? SCNNode()
                        node.geometry=piece.geometry(lines:false);node.simdTransform=piece.transform
                        if nodes[id] == nil { nodes[id]=node;view.scene?.rootNode.addChildNode(node) }
                    }
                    surfaceCount=nodes.count
                    if !isSurvey { message="Capturing surfaces · green envelope · saving automatically" }
                }
            }
        }
    }
    nonisolated func session(_ session: ARSession, didAdd anchors: [ARAnchor]) { if !isSurvey { receive(anchors) } }
    nonisolated func session(_ session: ARSession, didUpdate anchors: [ARAnchor]) { if !isSurvey { receive(anchors) } }
    // Removed live anchors do not erase already scanned geometry or its saved file.
    nonisolated func session(_ session: ARSession, didUpdate frame: ARFrame) {
        guard !isSurvey else { return }
        let camera=frame.camera
        Task { @MainActor in
            guard scanning || alignmentReview else { return }
            if scanning,!busy,case .normal=camera.trackingState,let store=archive { relocalizing=false;gate.set(store) }
            let orientation=view.window?.windowScene?.interfaceOrientation ?? .portrait
            cameraNode.simdTransform=(alignmentReview ? (proposedTransform ?? matrix_identity_float4x4) : matrix_identity_float4x4)*camera.viewMatrix(for:orientation).inverse
            if view.bounds.width>0 && view.bounds.height>0 { cameraNode.camera?.projectionTransform=SCNMatrix4(camera.projectionMatrix(for:orientation,viewportSize:view.bounds.size,zNear:0.03,zFar:1000)) }
        }
    }
    private func surveyCaptureConfiguration() -> ARWorldTrackingConfiguration {
        let config=ARWorldTrackingConfiguration()
        config.sceneReconstruction = .mesh
        config.planeDetection=[.horizontal,.vertical]
        config.frameSemantics.insert(.sceneDepth)
        return config
    }

    func captureWithoutHousePosition() {
        guard waitingForSurveyPosition,scanning,!busy else { return }
        waitingForSurveyPosition=false;surveyLocated=false;surveyOriginName=nil
        relocalizing=true;gate.set(nil)
        session.run(surveyCaptureConfiguration(),options:[.resetTracking,.removeExistingAnchors])
        message="Capturing a textured surface in its own coordinates."
    }

    func runSurveyCamera() async {
        while !Task.isCancelled && scanning {
            processSurveyFrame()
            try? await Task.sleep(for:.milliseconds(100))
        }
    }

    private func processSurveyFrame() {
        guard scanning,!busy,let archive else { return }
        if waitingForSurveyPosition {
            if let frame=session.currentFrame,case .normal=frame.camera.trackingState,
               let name=surveyOriginName,frame.anchors.contains(where:{ $0.name==name }) {
                waitingForSurveyPosition=false;surveyLocated=true
                // Continue in the restored coordinate system when turning on LiDAR.
                session.run(surveyCaptureConfiguration())
                message="House position restored. Move slowly around the tag and the surface you want to correct."
            } else if !surveyPositionTimedOut && ProcessInfo.processInfo.systemUptime-surveySearchStarted>=15 {
                surveyPositionTimedOut=true
                message="The iPad hasn’t recognized this view. Pan across the room to keep looking, or start a textured capture now."
            }
            return
        }
        guard let frame=session.currentFrame,case .normal=frame.camera.trackingState else {
            relocalizing=true;gate.set(nil);return
        }
        relocalizing=false
        gate.set(archive)
        if frame.timestamp-surveyLastMeshSave>=0.5 {
            surveyLastMeshSave=frame.timestamp
            receive(frame.anchors)
        }
        captureSurveyFrame()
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
        if isSurvey {
            guard hasLiveSession else { return }
            texturedSurvey=nil;texturedSurfaceURL=nil;correctedHouseURL=nil;tagCoordinatesURL=nil
            scanning=true;relocalizing=true;gate.set(nil)
            if waitingForSurveyPosition,let config=session.configuration {
                surveyPositionTimedOut=false
                surveySearchStarted=ProcessInfo.processInfo.systemUptime
                session.run(config)
                message="Point the camera at recognizable parts of the room from the original scan."
            } else {
                session.run(surveyCaptureConfiguration())
                message="Move slowly around the tag and the surface you want to correct."
            }
            return
        }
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
        if isSurvey { finishSurvey();return }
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
        let config=ARWorldTrackingConfiguration();config.sceneReconstruction = .mesh;config.planeDetection=[.horizontal,.vertical]
        session.run(config)
    }
    func loadReference(_ url:URL) {
        guard !busy,!scanning else { message="Pause and save the current patch before loading a reference.";return }
        busy=true;message="Loading previous scan…"
        let access=url.startAccessingSecurityScopedResource()
        Task { @MainActor in
            defer { if access { url.stopAccessingSecurityScopedResource() };busy=false }
            do {
                let reference=try await ReferenceImporter.load(url)
                if isSurvey {
                    let original=reference.directory.appendingPathComponent("Original.usdz")
                    let map=try await ScanTrackingMap.matching(original)
                    originalSurveyURL=original
                    busy=false
                    start(rescan:reference,worldMap:map)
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
    private func captureSurveyFrame() {
        guard captureTask == nil,let store=archive,let frame=session.currentFrame,
              frame.timestamp-lastFrameTime >= 0.7,frame.sceneDepth != nil,
              case .normal=frame.camera.trackingState else { return }
        let pose=frame.camera.transform
        if let last=lastFramePose {
            let moved=simd_length(pose.columns.3-last.columns.3)
            let turned=simd_dot(pose.columns.2,last.columns.2)<0.99
            guard moved>=0.09 || turned else { return }
        }
        lastFrameTime=frame.timestamp
        lastFramePose=pose
        let context=imageContext
        let directory=store.directory
        let job=Task.detached(priority:.utility) { try SurveyFrame.capture(frame,in:directory,context:context) }
        captureTask=job
        Task { @MainActor in
            defer { captureTask=nil }
            do {
                guard let sample=try await job.value,archive === store else { return }
                surveyFrames.append(sample)
                if surveyFrames.count>24 {
                    let old=surveyFrames.removeFirst()
                    try? FileManager.default.removeItem(at:old.image(in:directory))
                }
            } catch { if scanning { message="Camera texture could not be saved. \(error.localizedDescription)" } }
        }
    }

    private func finishSurvey() {
        guard !busy,let patch=archive else { return }
        if scanning,!relocalizing,let frame=session.currentFrame {
            receive(frame.anchors)
            let orientation=UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.interfaceOrientation }.first ?? .portrait
            surveyViewPose=frame.camera.viewMatrix(for:orientation).inverse
        }
        scanning=false;gate.set(nil);session.pause()
        busy=true;message="Applying camera textures to the LiDAR surface…"
        Task { @MainActor in
            defer { busy=false }
            do {
                if let captureTask { _=try? await captureTask.value }
                while captureTask != nil { await Task.yield() }
                try await patch.flush()
                guard !surveyFrames.isEmpty,try !patch.files().isEmpty else {
                    message=surveyHasTrackingMap && !surveyLocated
                        ? "The original scan position wasn’t restored. Continue capture and aim at a familiar part of the room."
                        : "Continue capture and move the camera slowly around the tag."
                    return
                }
                let textured=try await SurveyTexture.prepare(patch:patch,frames:surveyFrames)
                texturedSurvey=textured
                texturedSurfaceURL=textured.directory.appendingPathComponent("House.usdz")
                if surveyLocated { message="Check the printed tag width, then update the house model." }
                else { message="Textured surface ready. A matching tracking map is needed to place it in the house." }
            } catch { message=error.localizedDescription }
        }
    }

    func exportTagSurvey() {
        guard isSurvey,surveyLocated,!busy,let reference=rescanReference,
              let patch=archive,let textured=texturedSurvey else { return }
        guard let width=Double(tagPatternWidth.replacingOccurrences(of:",",with:".")),width.isFinite,(20...1000).contains(width) else {
            message="Enter the full printed pattern width in millimeters.";return
        }
        let frames=surveyFrames
        busy=true;message="Locating the tag in the original scan coordinates…"
        Task { @MainActor in
            defer { busy=false }
            do {
                let url=try await matcher.exportTagCoordinates(reference:reference,patch:patch,
                    transform:matrix_identity_float4x4,patternWidth:width,frames:frames)
                let output=try JSONSerialization.jsonObject(with:Data(contentsOf:url)) as? [String:Any]
                let tags=output?["tags"] as? [[String:Any]] ?? []
                let centers=tags.compactMap { tag -> SIMD3<Float>? in
                    guard let center=tag["center_m"] as? [Double],center.count==3 else { return nil }
                    return SIMD3(Float(center[0]),Float(center[1]),Float(center[2]))
                }
                message="Updating the house around the measured tag location…"
                let house=try await SurveyTexture.correct(reference:reference,with:textured,around:centers)
                correctedHouseURL=house
                tagCoordinatesURL=url
                message="Compare Original and Corrected, then share the updated house and the tag coordinates."
            } catch { message=error.localizedDescription }
        }
    }
    func startRescan() { guard savedCount>0,!scanning,!busy,let reference=archive else { return };start(rescan:reference) }
    func rejectAlignment() {
        if let transform=proposedTransform { cameraNode.simdTransform=transform.inverse*cameraNode.simdTransform }
        proposedTransform=nil;alignmentReview=false;tagCoordinatesURL=nil;texturedSurfaceURL=nil;session.pause()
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
        guard !isSurvey else { return }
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
    @State private var showingAprilSurvey=false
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
                    Button("Load previous scan") { importingReference=true }
                    Button("AprilTag Survey") { showingAprilSurvey=true }.disabled(!HouseScanner.supported)
                    if scanner.savedCount>0 && !scanner.rescanActive { Button("Rescan missing areas") { scanner.startRescan() }.buttonStyle(.bordered) }
                    if scanner.canResume || scanner.hasLiveSession { Button("Continue scan") { scanner.resume() }.buttonStyle(.borderedProminent) }
                    if let url=scanner.exportURL { ShareLink(item:url) { Label("Save USDZ",systemImage:"square.and.arrow.up") }.buttonStyle(.borderedProminent) }
                    if scanner.savedCount>0 { Button(scanner.rescanActive ? "Match saved patch" : (scanner.exportURL == nil ? "Retry export" : "Export again")) { scanner.finish() }.buttonStyle(.bordered) }
                    Button(scanner.savedCount>0 ? "New scan" : "Start scan") { if scanner.savedCount>0 { confirmStart=true } else { scanner.start() } }.disabled(!HouseScanner.supported)
                }
            }
            Button("Alignment settings") { alignmentSettings=true }.font(.caption)
        }.fileImporter(isPresented:$importingReference,allowedContentTypes:[UTType(filenameExtension:"usdz") ?? .data]) { result in
            switch result {
            case .success(let url):scanner.loadReference(url)
            case .failure(let error):scanner.message=error.localizedDescription
            }
        }
        .sheet(isPresented:$alignmentSettings) { AlignmentSettings(client:scanner.matcher) }
        .sheet(isPresented:$showingAprilSurvey) { AprilTagSurveyScreen() }
        .padding().background(Color.black).preferredColorScheme(.dark)
        .confirmationDialog("Begin a separate new scan? Previous saved scans remain on disk.",isPresented:$confirmStart,titleVisibility:.visible) { Button("New scan") { scanner.start() } }
        .onReceive(NotificationCenter.default.publisher(for:UIApplication.didReceiveMemoryWarningNotification)) { _ in scanner.memoryPressure() }
        .onAppear { UIApplication.shared.isIdleTimerDisabled=true }
        .onDisappear { scanner.session.pause(); UIApplication.shared.isIdleTimerDisabled=false }
    }
}

struct AlignmentSettings: View {
    @ObservedObject var client:RescanClient
    var forSurvey=false
    @Environment(\.dismiss) private var dismiss
    var body:some View {
        NavigationStack { Form {
            Section("Mac scan site") { TextField("http://laika.local:5182",text:$client.server).textInputAutocapitalization(.never).autocorrectionDisabled();Text("On the Mac, open localhost:5182 and generate a pairing code.") }
            Section("Pair companion") { TextField("Six-digit code",text:$client.code).keyboardType(.numberPad);Button("Pair") { Task { await client.pair() } };Text(client.status) }
            if !forSurvey { Section { Text("Matching happens locally on your Mac. Scan a previously captured corner, floor and distinctive furniture. A single flat wall cannot establish a unique position. Inspect the proposed cyan/orange overlap before accepting.") } }
        }.navigationTitle(forSurvey ? "Mac connection" : "Surface alignment").toolbar { Button("Done") { dismiss() } } }
    }
}

struct AprilTagSurveyScreen: View {
    @StateObject private var scanner=HouseScanner(isSurvey:true)
    @Environment(\.dismiss) private var dismiss
    @State private var importing=false
    @State private var settings=false
    @State private var showOriginal=false

    var body: some View {
        NavigationStack {
            VStack(spacing:12) {
                if scanner.scanning {
                    SurveyCamera(view:scanner.surveyCameraView)
                        .accessibilityLabel("Live camera")
                        .task { await scanner.runSurveyCamera() }
                } else if let surface=scanner.texturedSurfaceURL {
                    if scanner.correctedHouseURL != nil {
                        Picker("House model",selection:$showOriginal) {
                            Text("Original").tag(true)
                            Text("Corrected").tag(false)
                        }.pickerStyle(.segmented)
                    }
                    let model=showOriginal ? scanner.originalSurveyURL : scanner.correctedHouseURL
                    TexturedSurveyPreview(url:model ?? surface,pose:scanner.surveyViewPose)
                } else {
                    ContentUnavailableView("AprilTag Survey",systemImage:"viewfinder",
                        description:Text("Load a saved house USDZ to scan the area around an AprilTag."))
                }
                Text(scanner.message)
                    .frame(maxWidth:.infinity,alignment:.leading)
                if scanner.busy { ProgressView() }
                else if scanner.scanning {
                    if scanner.waitingForSurveyPosition {
                        if !scanner.surveyPositionTimedOut { ProgressView("Finding house position…") }
                        Button("Capture without house position") { scanner.captureWithoutHousePosition() }
                            .buttonStyle(.bordered)
                    } else {
                        Button("Finish capture") { scanner.finish() }.buttonStyle(.borderedProminent)
                            .disabled(scanner.savedCount==0)
                    }
                } else if scanner.correctedHouseURL != nil {
                    if let model=scanner.correctedHouseURL { ShareLink("Share corrected house",item:model).buttonStyle(.borderedProminent) }
                    if let coordinates=scanner.tagCoordinatesURL { ShareLink("Share tag coordinates",item:coordinates) }
                } else {
                    if scanner.texturedSurfaceURL != nil,scanner.surveyLocated {
                        HStack {
                            Text("Printed width (mm)")
                            TextField("63",text:$scanner.tagPatternWidth).keyboardType(.decimalPad)
                                .textFieldStyle(.roundedBorder).frame(maxWidth:90)
                                .accessibilityLabel("Printed pattern width in millimeters")
                            Button("Update house & export tag") { showOriginal=false;scanner.exportTagSurvey() }
                                .buttonStyle(.borderedProminent)
                        }
                    }
                    HStack {
                        if scanner.hasLiveSession { Button("Continue capture") { scanner.resume() } }
                        else { Button("Load house USDZ") { importing=true }.buttonStyle(.borderedProminent) }
                        if let surface=scanner.texturedSurfaceURL { ShareLink("Share captured surface",item:surface) }
                    }
                }
            }
            .padding()
            .navigationTitle("AprilTag Survey")
            .toolbar {
                ToolbarItem(placement:.cancellationAction) { Button("Close") { dismiss() }.disabled(scanner.busy) }
                ToolbarItem(placement:.primaryAction) { Button("Mac connection") { settings=true }.disabled(scanner.busy) }
            }
        }
        .interactiveDismissDisabled(scanner.scanning || scanner.busy)
        .fileImporter(isPresented:$importing,allowedContentTypes:[UTType(filenameExtension:"usdz") ?? .data]) { result in
            switch result {
            case .success(let url):scanner.loadReference(url)
            case .failure(let error):scanner.message=error.localizedDescription
            }
        }
        .sheet(isPresented:$settings) { AlignmentSettings(client:scanner.matcher,forSurvey:true) }
        .onReceive(NotificationCenter.default.publisher(for:UIApplication.didReceiveMemoryWarningNotification)) { _ in scanner.memoryPressure() }
        .onDisappear { scanner.session.pause() }
    }
}

private struct SurveyCamera: UIViewRepresentable {
    let view: ARSCNView

    func makeUIView(context: Context) -> ARSCNView { view }

    func updateUIView(_ view: ARSCNView, context: Context) {}
}

private struct TexturedSurveyPreview: UIViewRepresentable {
    let url: URL
    let pose: simd_float4x4?

    class Coordinator {
        var url: URL?
    }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> SCNView {
        let view=SCNView()
        view.backgroundColor = .black
        view.autoenablesDefaultLighting=true
        view.allowsCameraControl=true
        return view
    }

    func updateUIView(_ view: SCNView, context: Context) {
        guard context.coordinator.url != url else { return }
        let cameraPose=view.pointOfView?.simdWorldTransform ?? pose
        do {
            let scene=try SCNScene(url:url)
            view.scene=scene
            if let cameraPose {
                let camera=SCNNode()
                camera.camera=SCNCamera()
                camera.camera?.zNear=0.025
                camera.simdTransform=cameraPose
                scene.rootNode.addChildNode(camera)
                view.pointOfView=camera
            }
        } catch {
            view.scene=nil
        }
        context.coordinator.url=url
    }
}
