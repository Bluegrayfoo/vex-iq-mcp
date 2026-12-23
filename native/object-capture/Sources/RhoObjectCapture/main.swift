import Foundation
import RealityKit

func emit(_ object: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: object), let line = String(data: data, encoding: .utf8) { print(line); fflush(stdout) }
}
func fail(_ error: Swift.Error) {
    let detail = error as NSError
    emit(["error": error.localizedDescription, "domain": detail.domain, "code": detail.code, "debug": String(reflecting: error)])
}
@main struct RhoObjectCapture {
    static func main() async {
        if CommandLine.arguments.contains("--check") {
            emit(["supported": PhotogrammetrySession.isSupported]); return
        }
        guard PhotogrammetrySession.isSupported else { emit(["error": "Object Capture is not supported on this Mac."]); exit(1) }
        guard CommandLine.arguments.count == 3 else { emit(["error": "Provide an input photos directory and output USDZ path."]); exit(1) }
        do {
            var configuration = PhotogrammetrySession.Configuration()
            configuration.sampleOrdering = .unordered
            configuration.featureSensitivity = .high
            configuration.isObjectMaskingEnabled = false
            let session = try PhotogrammetrySession(input: URL(fileURLWithPath: CommandLine.arguments[1]), configuration: configuration)
            let output = URL(fileURLWithPath: CommandLine.arguments[2])
            let request = PhotogrammetrySession.Request.modelFile(url: output, detail: .reduced)
            try session.process(requests: [request])
            for try await update in session.outputs {
                switch update {
                case .requestProgress(_, let fraction): emit(["progress": fraction])
                case .requestComplete(_, _): emit(["complete": true])
                case .requestError(_, let error): fail(error); exit(1)
                case .processingComplete: return
                case .processingCancelled: emit(["error": "Reconstruction cancelled."]); exit(1)
                case .invalidSample(let id, let reason): emit(["warning": "Invalid photo \(id): \(reason)"])
                case .skippedSample(let id): emit(["warning": "Skipped photo \(id)"])
                default: break
                }
            }
        } catch { fail(error); exit(1) }
    }
}
