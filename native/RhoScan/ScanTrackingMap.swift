import ARKit
import CryptoKit
import Foundation

enum ScanTrackingMap {
    static func digest(of url: URL) throws -> SHA256.Digest {
        let file=try FileHandle(forReadingFrom:url)
        defer { try? file.close() }
        var hash=SHA256()
        while let chunk=try file.read(upToCount:1024*1024),!chunk.isEmpty { hash.update(data:chunk) }
        return hash.finalize()
    }

    static func matching(_ model: URL) async throws -> ARWorldMap? {
        let data=try await Task.detached(priority:.utility) { () throws -> Data? in
            let root=FileManager.default.urls(for:.documentDirectory,in:.userDomainMask)[0].appendingPathComponent("RhoScans")
            let folders=(try? FileManager.default.contentsOfDirectory(at:root,includingPropertiesForKeys:nil)) ?? []
            let size=try model.resourceValues(forKeys:[.fileSizeKey]).fileSize
            let hash=try digest(of:model)
            for folder in folders {
                let savedModel=folder.appendingPathComponent("House.usdz")
                let tracking=folder.appendingPathComponent("tracking.worldmap")
                guard FileManager.default.fileExists(atPath:tracking.path),
                    (try? savedModel.resourceValues(forKeys:[.fileSizeKey]).fileSize)==size,
                    (try? digest(of:savedModel))==hash else { continue }
                return try Data(contentsOf:tracking)
            }
            return nil
        }.value
        guard let data else { return nil }
        return try NSKeyedUnarchiver.unarchivedObject(ofClass:ARWorldMap.self,from:data)
    }
}
