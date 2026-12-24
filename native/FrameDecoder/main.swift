import Foundation
import CoreGraphics
import ImageIO
import Darwin

typealias DetectTags = @convention(c) (UnsafeMutablePointer<UInt8>, Int32, Int32) -> UnsafePointer<CChar>?
let detectorPath = URL(fileURLWithPath: CommandLine.arguments[0])
    .deletingLastPathComponent().appendingPathComponent("tag-detector.dylib").path
let detector = dlopen(detectorPath, RTLD_NOW)
let detectTags: DetectTags? = detector.flatMap { dlsym($0, "rho_detect_tags") }.map {
    unsafeBitCast($0, to: DetectTags.self)
}

func grayscale(_ image: CGImage, width: Int, height: Int) -> [UInt8]? {
    var pixels = [UInt8](repeating: 0, count: width * height)
    let ok = pixels.withUnsafeMutableBytes { buffer -> Bool in
        guard let context = CGContext(data: buffer.baseAddress, width: width, height: height,
            bitsPerComponent: 8, bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(),
            bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
        context.interpolationQuality = .low
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return true
    }
    return ok ? pixels : nil
}
// Decode in memory; no camera images are written to disk.
while let line=readLine(){autoreleasepool {
 do {let object=try JSONSerialization.jsonObject(with:Data(line.utf8)) as! [String:Any]
 guard let encoded=object["data"] as? String,let bytes=Data(base64Encoded:encoded),let source=CGImageSourceCreateWithData(bytes as CFData,nil),let image=CGImageSourceCreateImageAtIndex(source,0,nil) else {throw NSError(domain:"FrameDecode",code:1)}
 let width = 64, height = 96
 guard let pixels = grayscale(image, width: width, height: height) else { throw NSError(domain:"FrameDecode",code:2) }
 var result: [String:Any] = ["gray":Data(pixels).base64EncodedString(),"width":width,"height":height,
   "at":object["at"] ?? 0, "facing":object["facing"] ?? NSNull(), "tag_detector":detectTags != nil]
 if let detect = detectTags, image.width <= 1920, image.height <= 1920,
    var tagPixels = grayscale(image, width:image.width, height:image.height) {
    let json = tagPixels.withUnsafeMutableBufferPointer {
        detect($0.baseAddress!, Int32(image.width), Int32(image.height)).map { String(cString:$0) } ?? "[]"
    }
    result["tags"] = try JSONSerialization.jsonObject(with:Data(json.utf8))
    result["tag_width"] = image.width
    result["tag_height"] = image.height
 }
 let output=try JSONSerialization.data(withJSONObject:result);print(String(decoding:output,as:UTF8.self));fflush(stdout)
 } catch {print("{\"error\":\"Camera frame could not be decoded\"}");fflush(stdout)}
}}
