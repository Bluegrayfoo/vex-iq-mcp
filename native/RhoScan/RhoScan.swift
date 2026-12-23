import SwiftUI
import ARKit
import SceneKit
import AVFoundation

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
        let source = SCNGeometrySource(data: vertices, semantic: .vertex, vectorCount: count, usesFloatComponents: true, componentsPerVector: 3, bytesPerComponent: 4, dataOffset: 0, dataStride: stride)
        let faces = SCNGeometryElement(data: indices, primitiveType: .triangles, primitiveCount: faceCount, bytesPerIndex: indexSize)
        let geometry = SCNGeometry(sources: [source], elements: [faces])
        let material = SCNMaterial()
        material.diffuse.contents = UIColor.systemGreen
        material.transparency = 0.55
        material.lightingModel = .constant
        material.fillMode = lines ? .lines : .fill
        material.isDoubleSided = true
        material.roughness.contents = 0.9
        geometry.materials = [material]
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
    private var root: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("RhoScans") }
    static var supported: Bool { ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh) }
    override init() {
        super.init()
        session.delegate = self
        view.scene = SCNScene(); view.backgroundColor = .black
        view.preferredFramesPerSecond = 30; view.antialiasingMode = .none
        cameraNode.camera = SCNCamera(); cameraNode.camera?.zNear = 0.03; cameraNode.camera?.zFar = 1000
        view.scene?.rootNode.addChildNode(cameraNode); view.pointOfView = cameraNode
        restore()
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
                let store = try MeshArchive(directory: folder), files = try store.files()
                if files.isEmpty { continue }
                archive = store; savedCount = files.count; surfaceCount = files.count; observeSaves(store)
                let output = folder.appendingPathComponent("House.usdz")
                if FileManager.default.fileExists(atPath: output.path) { exportURL = output }
                message = "Recovered \(files.count) saved mesh sections. Export recovery, or start a separate new scan."
                return
            }
        } catch { if FileManager.default.fileExists(atPath: root.path) { message = "Could not open saved scans: \(error.localizedDescription). Existing files were retained." } }
    }
    func start() {
        guard Self.supported, !busy else { return }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { allowed in Task { @MainActor in if allowed { self.start() } else { self.message = "Camera permission is required for ARKit tracking. Camera video is never displayed or saved." } } }; return
        case .authorized: break
        default: message = "Enable camera access in Settings for ARKit tracking."; return
        }
        do {
            let name = String(format: "%020.0f", Date().timeIntervalSince1970*1000) + "-" + UUID().uuidString
            let store = try MeshArchive(directory: root.appendingPathComponent(name))
            archive = store; observeSaves(store); gate.set(store)
            surfaceCount = 0; savedCount = 0; exportURL = nil
            nodes.values.forEach { $0.removeFromParentNode() }; nodes = [:]
            let config = ARWorldTrackingConfiguration(); config.sceneReconstruction = .mesh
            config.planeDetection = [.horizontal, .vertical]; config.environmentTexturing = .none
            scanning = true; session.run(config, options: [.resetTracking, .removeExistingAnchors])
            message = "Detecting surfaces… Captured sections save automatically."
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
        let transform = frame.camera.transform
        Task { @MainActor in if scanning { cameraNode.simdTransform = transform } }
    }
    func finish() {
        guard !busy, let store=archive else { return }
        if scanning, let frame=session.currentFrame { receive(frame.anchors) }
        gate.set(nil); scanning=false; session.delegate=nil;session.pause();session=ARSession();session.delegate=self;busy=true
        nodes.values.forEach { $0.removeFromParentNode() };nodes=[:]
        message = "Saving final sections, then exporting… Original scan files remain on disk."
        Task { @MainActor in
            defer { busy=false }
            do {
                try await store.flush(); savedCount=try store.files().count; surfaceCount=max(surfaceCount,savedCount)
                guard savedCount>0 else { message="No ARKit mesh sections were received. No export was attempted. The capture counter must increase before a scan can be exported."; return }
                exportURL=try await store.export(); message="USDZ saved. Your raw scan sections are also preserved for recovery."
            } catch { message="Export failed: \(error.localizedDescription). Saved mesh sections are retained. Tap Retry export." }
        }
    }
    func memoryPressure() {
        guard scanning else { return }
        gate.set(nil);session.delegate=nil;session.pause();session=ARSession();session.delegate=self;scanning=false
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
        Task { @MainActor in scanning=false; message="ARKit stopped: \(error.localizedDescription). Saved sections are retained." }
    }
    nonisolated func session(_ session: ARSession, cameraDidChangeTrackingState camera: ARCamera) {
        let status: String
        switch camera.trackingState {
        case .normal: return
        case .notAvailable: status="Tracking unavailable. Saved surfaces remain."
        case .limited(let reason): status="Tracking limited (\(reason)). Move slowly in good light; saved surfaces remain."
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
    var body: some View {
        VStack(spacing:12) {
            if HouseScanner.supported { CaptureSurface(scanner:scanner).clipShape(RoundedRectangle(cornerRadius:14)) }
            else { ContentUnavailableView("LiDAR device required",systemImage:"viewfinder",description:Text("Use a supported physical LiDAR iPad or iPhone.")) }
            Text(scanner.message).font(.callout).frame(maxWidth:.infinity,alignment:.leading)
            Text("\(scanner.surfaceCount) captured · \(scanner.savedCount) saved").font(.caption).foregroundStyle(.secondary)
            HStack {
                if scanner.busy { ProgressView("Exporting saved scan") }
                else if scanner.scanning { Button(scanner.savedCount>0 ? "Finish & Export" : "Stop scan") { scanner.finish() }.buttonStyle(.borderedProminent) }
                else {
                    if let url=scanner.exportURL { ShareLink(item:url) { Label("Save USDZ",systemImage:"square.and.arrow.up") }.buttonStyle(.borderedProminent) }
                    if scanner.savedCount>0 { Button(scanner.exportURL == nil ? "Retry export" : "Export again") { scanner.finish() }.buttonStyle(.bordered) }
                    Button(scanner.savedCount>0 ? "New scan" : "Start scan") { if scanner.savedCount>0 { confirmStart=true } else { scanner.start() } }.disabled(!HouseScanner.supported)
                }
            }
        }.padding().background(Color.black).preferredColorScheme(.dark)
        .confirmationDialog("Begin a separate new scan? Previous saved scans remain on disk.",isPresented:$confirmStart,titleVisibility:.visible) { Button("New scan") { scanner.start() } }
        .onReceive(NotificationCenter.default.publisher(for:UIApplication.didReceiveMemoryWarningNotification)) { _ in scanner.memoryPressure() }
        .onAppear { UIApplication.shared.isIdleTimerDisabled=true }
        .onDisappear { scanner.session.pause(); UIApplication.shared.isIdleTimerDisabled=false }
    }
}
