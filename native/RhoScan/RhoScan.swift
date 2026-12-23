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
        material.diffuse.contents = lines ? UIColor.systemMint : UIColor(red: 0.78, green: 0.74, blue: 0.64, alpha: 1)
        material.lightingModel = lines ? .constant : .physicallyBased
        material.fillMode = lines ? .lines : .fill
        material.isDoubleSided = true
        material.roughness.contents = 0.9
        geometry.materials = [material]
        return geometry
    }
}
@MainActor final class HouseScanner: NSObject, ObservableObject, ARSCNViewDelegate, ARSessionDelegate {
    let view = ARSCNView(frame: .zero)
    @Published var message = "Start, then walk slowly. Lines show detected surfaces."
    @Published var scanning = false
    @Published var busy = false
    @Published var surfaceCount = 0
    @Published var exportURL: URL?
    private var pieces: [UUID: MeshPiece] = [:]
    private var acceptingMeshes = false
    static var supported: Bool { ARWorldTrackingConfiguration.supportsSceneReconstruction(.mesh) }
    override init() {
        super.init()
        view.delegate = self
        view.session.delegate = self
        view.scene = SCNScene()
        view.preferredFramesPerSecond = 30
        view.antialiasingMode = .none
    }
    func start() {
        guard Self.supported, !busy else { return }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { allowed in Task { @MainActor in if allowed { self.start() } else { self.message = "Camera access is required for LiDAR scanning." } } }; return
        case .authorized: break
        default: message = "Enable camera access for Rho Scan in iPad Settings."; return
        }
        pieces = [:]; surfaceCount = 0; exportURL = nil
        view.scene.rootNode.childNodes.forEach { $0.removeFromParentNode() }
        let config = ARWorldTrackingConfiguration()
        config.sceneReconstruction = .mesh
        config.planeDetection = [.horizontal, .vertical]
        config.environmentTexturing = .none
        acceptingMeshes = true; scanning = true
        view.session.run(config, options: [.resetTracking, .removeExistingAnchors])
        message = "Walk slowly. Green lines show the LiDAR mesh."
    }
    nonisolated static func copyMesh(_ anchor: ARMeshAnchor) -> MeshPiece {
        let g = anchor.geometry, v = g.vertices, f = g.faces
        return MeshPiece(vertices: Data(bytes: v.buffer.contents().advanced(by: v.offset), count: v.count * v.stride), stride: v.stride, count: v.count, indices: Data(bytes: f.buffer.contents(), count: f.count * f.indexCountPerPrimitive * f.bytesPerIndex), faceCount: f.count, indexSize: f.bytesPerIndex, transform: anchor.transform)
    }
    nonisolated func renderer(_ renderer: SCNSceneRenderer, nodeFor anchor: ARAnchor) -> SCNNode? {
        guard let anchor = anchor as? ARMeshAnchor else { return nil }
        let piece = Self.copyMesh(anchor)
        Task { @MainActor in if acceptingMeshes { pieces[anchor.identifier] = piece; surfaceCount = pieces.count } }
        return SCNNode(geometry: piece.geometry(lines: true))
    }
    nonisolated func renderer(_ renderer: SCNSceneRenderer, didUpdate node: SCNNode, for anchor: ARAnchor) {
        guard let anchor = anchor as? ARMeshAnchor else { return }
        let piece = Self.copyMesh(anchor)
        node.geometry = piece.geometry(lines: true)
        Task { @MainActor in if acceptingMeshes { pieces[anchor.identifier] = piece; surfaceCount = pieces.count } }
    }
    nonisolated func renderer(_ renderer: SCNSceneRenderer, didRemove node: SCNNode, for anchor: ARAnchor) {
        Task { @MainActor in if acceptingMeshes { pieces.removeValue(forKey: anchor.identifier); surfaceCount = pieces.count } }
    }
    func finish() {
        guard scanning, !busy else { return }
        // Snapshot current anchors before pausing; don't depend on queued render callbacks.
        if let anchors = view.session.currentFrame?.anchors {
            for case let anchor as ARMeshAnchor in anchors { pieces[anchor.identifier] = Self.copyMesh(anchor) }
        }
        acceptingMeshes = false; scanning = false; busy = true; view.session.pause()
        guard !pieces.isEmpty else { busy = false; message = "No mesh captured. Start again and point at nearby walls or furniture."; return }
        let scene = SCNScene()
        for (id, piece) in pieces {
            let node = SCNNode(geometry: piece.geometry(lines: false)); node.name = "mesh_" + id.uuidString.replacingOccurrences(of: "-", with: "_"); node.simdTransform = piece.transform; scene.rootNode.addChildNode(node)
        }
        message = "Exporting LiDAR mesh…"
        Task { @MainActor in
            await Task.yield()
            defer { busy = false }
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("Rho-house-\(UUID().uuidString.prefix(8)).usdz")
            if scene.write(to: url, options: nil, delegate: nil, progressHandler: nil), let bytes = try? Data(contentsOf: url), bytes.count > 30, bytes.starts(with: [0x50, 0x4b, 0x03, 0x04]) {
                exportURL = url; message = "USDZ ready. Save or share, then import it in the dashboard."
            } else { message = "USDZ export failed. The mesh is still here; tap Retry export." }
        }
    }
    func retryExport() { scanning = true; finish() }
    nonisolated func sessionWasInterrupted(_ session: ARSession) {
        Task { @MainActor in if scanning { message = "Scanning interrupted. Finish to export the captured mesh, or start again."; view.session.pause() } }
    }
    nonisolated func session(_ session: ARSession, didFailWithError error: Error) {
        Task { @MainActor in message = "Scanning stopped: \(error.localizedDescription). Finish to export captured surfaces."; view.session.pause() }
    }
}
struct CaptureSurface: UIViewRepresentable {
    let scanner: HouseScanner
    func makeUIView(context: Context) -> ARSCNView { scanner.view }
    func updateUIView(_ view: ARSCNView, context: Context) {}
}
struct ScanScreen: View {
    @StateObject private var scanner = HouseScanner()
    @State private var confirmStart = false
    var body: some View {
        VStack(spacing: 12) {
            if HouseScanner.supported { CaptureSurface(scanner: scanner).clipShape(RoundedRectangle(cornerRadius: 14)) }
            else { ContentUnavailableView("LiDAR device required", systemImage: "viewfinder", description: Text("Use a LiDAR-equipped physical iPad or iPhone. Simulator cannot scan.")) }
            Text(scanner.message).font(.callout).frame(maxWidth: .infinity, alignment: .leading)
            HStack {
                Text("\(scanner.surfaceCount) mesh sections").font(.caption).foregroundStyle(.secondary)
                Spacer()
                if scanner.busy { ProgressView() }
                else if scanner.scanning { Button("Finish & Export") { scanner.finish() }.buttonStyle(.borderedProminent) }
                else if let url = scanner.exportURL { ShareLink(item: url) { Label("Save USDZ", systemImage: "square.and.arrow.up") }.buttonStyle(.borderedProminent); Button("New scan") { confirmStart = true } }
                else { Button(scanner.surfaceCount > 0 ? "Retry export" : "Start scan") { if scanner.surfaceCount > 0 { scanner.retryExport() } else { scanner.start() } }.buttonStyle(.borderedProminent).disabled(!HouseScanner.supported) }
            }
        }
        .padding().background(Color(red: 0.97, green: 0.95, blue: 0.90))
        .confirmationDialog("Start a new scan? Save the current USDZ first to keep it.", isPresented: $confirmStart, titleVisibility: .visible) { Button("New scan", role: .destructive) { scanner.start() } }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear { scanner.view.session.pause(); UIApplication.shared.isIdleTimerDisabled = false }
    }
}
