import Foundation
import CryptoKit
import SwiftUI
import simd

@MainActor final class RescanClient: ObservableObject {
    @Published var server = UserDefaults.standard.string(forKey:"rescanServer") ?? "http://laika.local:5182"
    @Published var code = ""
    @Published var status = "Pair with the scan site on your Mac."
    private var token = UserDefaults.standard.string(forKey:"rescanToken") ?? ""
    private func endpoint(_ path:String) throws -> URL {
        guard let url=URL(string:server),let host=url.host,(url.scheme=="https" || (url.scheme=="http" && (host.hasSuffix(".local") || host=="localhost" || host.hasPrefix("192.168.") || host.hasPrefix("10.")))) else { throw ScanFailure(message:"Use the Mac’s local scan-site address, for example http://laika.local:5182.") }
        return url.appendingPathComponent(path)
    }
    private func json(_ path:String,method:String="GET",body:[String:Any]?=nil,timeout:TimeInterval=30) async throws -> [String:Any] {
        var request=URLRequest(url:try endpoint(path));request.httpMethod=method;request.timeoutInterval=timeout
        request.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")
        if let body { request.setValue("application/json",forHTTPHeaderField:"Content-Type");request.httpBody=try JSONSerialization.data(withJSONObject:body) }
        let (data,response)=try await URLSession.shared.data(for:request)
        let result=(try? JSONSerialization.jsonObject(with:data)) as? [String:Any] ?? [:]
        guard let http=response as? HTTPURLResponse,(200..<300).contains(http.statusCode) else { throw ScanFailure(message:result["error"] as? String ?? "Mac connection rejected. Pair the companion again.") }
        return result
    }
    func pair() async {
        do { let result=try await json("api/registration/pair",method:"POST",body:["code":code]);guard let key=result["token"] as? String else { throw ScanFailure(message:"Pairing did not return a credential.") };token=key;UserDefaults.standard.set(key,forKey:"rescanToken");UserDefaults.standard.set(server,forKey:"rescanServer");status="Paired for local surface alignment.";code="" }
        catch { status=error.localizedDescription }
    }
    private func upload(_ file:URL,path:String) async throws {
        var request=URLRequest(url:try endpoint(path));request.httpMethod="POST";request.timeoutInterval=90
        request.setValue("application/octet-stream",forHTTPHeaderField:"Content-Type");request.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")
        let (data,response)=try await URLSession.shared.upload(for:request,fromFile:file)
        guard let http=response as? HTTPURLResponse,(200..<300).contains(http.statusCode) else { let result=(try? JSONSerialization.jsonObject(with:data)) as? [String:Any];throw ScanFailure(message:result?["error"] as? String ?? "Point-cloud upload failed.") }
    }
    func match(reference:MeshArchive,patch:MeshArchive) async throws -> (simd_float4x4,String) {
        guard !token.isEmpty else { throw ScanFailure(message:"Open Alignment settings and pair with your Mac first.") }
        status="Preparing surface samples…"
        let ref=try await Self.samples(reference),src=try await Self.samples(patch)
        let job=try await json("api/registration/jobs",method:"POST",body:[:]);guard let id=job["id"] as? String else { throw ScanFailure(message:"No alignment job was created.") }
        try await upload(ref,path:"api/registration/jobs/\(id)/reference");try await upload(src,path:"api/registration/jobs/\(id)/patch")
        _=try await json("api/registration/jobs/\(id)/start",method:"POST",body:[:]);status="Matching overlapping surfaces locally on the Mac…"
        for _ in 0..<150 {
            try await Task.sleep(nanoseconds:1_500_000_000)
            let job=try await json("api/registration/jobs/\(id)")
            if job["status"] as? String == "failed" { throw ScanFailure(message:job["error"] as? String ?? "Alignment failed; saved scans remain separate.") }
            if job["status"] as? String == "complete" {
                guard let result=job["result"] as? [String:Any],result["usable"] as? Bool == true,let candidates=result["candidates"] as? [[String:Any]],let best=candidates.first,let values=best["transform"] as? [Double],values.count==16 else { let result=job["result"] as? [String:Any];throw ScanFailure(message:result?["reason"] as? String ?? "No reliable overlap. Scan more distinctive surfaces.") }
                var matrix=matrix_identity_float4x4;for c in 0..<4 { for r in 0..<4 { matrix[c][r]=Float(values[c*4+r]) } }
                let fitness=(best["fitness"] as? Double ?? 0)*100,rmse=(best["rmse_m"] as? Double ?? 0)*100
                return (matrix,String(format:"Proposed match: %.0f%% overlap, %.1f cm residual. Inspect the model before accepting.",fitness,rmse))
            }
        }
        throw ScanFailure(message:"Matching timed out. Both scans remain saved separately.")
    }
    func exportTagCoordinates(reference:MeshArchive,patch:MeshArchive,transform:simd_float4x4,patternWidth:Double,frames:[SurveyFrame]) async throws -> URL {
        let original=reference.directory.appendingPathComponent("Original.usdz")
        guard FileManager.default.fileExists(atPath:original.path) else {
            throw ScanFailure(message:"Load the original reference USDZ, such as House 2.usdz, for this tag survey.")
        }
        let fingerprint=try await Task.detached(priority:.utility) {
            let handle=try FileHandle(forReadingFrom:original)
            defer { try? handle.close() }
            var hash=SHA256()
            while let chunk=try handle.read(upToCount:1024*1024),!chunk.isEmpty { hash.update(data:chunk) }
            return hash.finalize().map { String(format:"%02x",$0) }.joined()
        }.value
        let transformValues=(0..<4).flatMap { c in (0..<4).map { r in transform[c][r] } }
        for frame in frames.reversed() {
            var survey=frame.metadata
            survey["version"]=1
            survey["reference_sha256"]=fingerprint
            survey["patch_to_reference"]=transformValues
            survey["jpeg"]=try Data(contentsOf:frame.image(in:patch.directory)).base64EncodedString()
            do {
                let coordinates=try await json("api/registration/tag-survey",method:"POST",
                    body:["survey":survey,"pattern_mm":patternWidth],timeout:20)
                let url=patch.directory.appendingPathComponent("AprilTag-Coordinates.json")
                try JSONSerialization.data(withJSONObject:coordinates,options:[.prettyPrinted,.sortedKeys]).write(to:url,options:.atomic)
                return url
            } catch let error as ScanFailure where error.message.hasPrefix("No AprilTag could be located") {
                continue
            }
        }
        throw ScanFailure(message:"No AprilTag was detected in the camera views. Continue capture with the whole tag visible and well lit.")
    }
    nonisolated static func samples(_ store:MeshArchive) async throws -> URL {
        try await store.flush()
        return try await Task.detached(priority:.utility) {
            let files=try store.files(),budget=max(1,100000/max(1,files.count)),url=store.directory.appendingPathComponent("alignment-points.f32")
            FileManager.default.createFile(atPath:url.path,contents:nil);let handle=try FileHandle(forWritingTo:url);defer { try? handle.close() }
            for file in files {
                try autoreleasepool {
                    let mesh=try PropertyListDecoder().decode(SavedMesh.self,from:Data(contentsOf:file))
                    guard mesh.transform.count==16,mesh.stride>=12,mesh.count>0,mesh.vertices.count >= (mesh.count-1)*mesh.stride+12 else { throw ScanFailure(message:"Invalid saved surface.") }
                    var matrix=matrix_identity_float4x4;for c in 0..<4 { for r in 0..<4 { matrix[c][r]=mesh.transform[c*4+r] } }
                    var chunk=Data();let step=max(1,mesh.count/budget)
                    for i in stride(from:0,to:mesh.count,by:step).prefix(budget) {
                        let p:SIMD4<Float>=mesh.vertices.withUnsafeBytes { raw in SIMD4(raw.loadUnaligned(fromByteOffset:i*mesh.stride,as:Float.self),raw.loadUnaligned(fromByteOffset:i*mesh.stride+4,as:Float.self),raw.loadUnaligned(fromByteOffset:i*mesh.stride+8,as:Float.self),1) }
                        let world=matrix*p;for value in [world.x,world.y,world.z] { var value=value;withUnsafeBytes(of:&value) { chunk.append(contentsOf:$0) } }
                    }
                    try handle.write(contentsOf:chunk)
                }
            }
            try handle.synchronize();return url
        }.value
    }
    nonisolated static func merge(reference:MeshArchive,patch:MeshArchive,transform:simd_float4x4) async throws -> MeshArchive {
        try await reference.flush();try await patch.flush()
        return try await Task.detached(priority:.utility) {
            let root=reference.directory.deletingLastPathComponent(),name=String(format:"%020.0f",Date().timeIntervalSince1970*1000)+"-merged-"+UUID().uuidString
            let combined=try MeshArchive(directory:root.appendingPathComponent(name))
            let marker=combined.directory.appendingPathComponent(".incomplete-merge")
            try Data("Merge in progress; originals remain separate.".utf8).write(to:marker,options:.atomic)
            for file in try reference.files() { try FileManager.default.copyItem(at:file,to:combined.directory.appendingPathComponent(file.lastPathComponent)) }
            let tracking=reference.directory.appendingPathComponent("tracking.worldmap")
            if FileManager.default.fileExists(atPath:tracking.path) { try FileManager.default.copyItem(at:tracking,to:combined.directory.appendingPathComponent("tracking.worldmap")) }
            for file in try patch.files() {
                try autoreleasepool {
                    var mesh=try PropertyListDecoder().decode(SavedMesh.self,from:Data(contentsOf:file));guard mesh.transform.count==16 else { throw ScanFailure(message:"Invalid patch transform.") }
                    var matrix=matrix_identity_float4x4;for c in 0..<4 { for r in 0..<4 { matrix[c][r]=mesh.transform[c*4+r] } };let aligned=transform*matrix
                    mesh.transform=(0..<4).flatMap { c in (0..<4).map { r in aligned[c][r] } }
                    let encoder=PropertyListEncoder();encoder.outputFormat = .binary
                    try encoder.encode(mesh).write(to:combined.directory.appendingPathComponent(UUID().uuidString+".mesh"),options:.atomic)
                }
            }
            try FileManager.default.removeItem(at:marker)
            return combined
        }.value
    }
}
