import Foundation
import CoreGraphics
import ImageIO
// Decode in memory; no camera images are written to disk.
while let line=readLine(){autoreleasepool {
 do {let object=try JSONSerialization.jsonObject(with:Data(line.utf8)) as! [String:Any]
 guard let encoded=object["data"] as? String,let bytes=Data(base64Encoded:encoded),let source=CGImageSourceCreateWithData(bytes as CFData,nil),let image=CGImageSourceCreateImageAtIndex(source,0,nil) else {throw NSError(domain:"FrameDecode",code:1)}
 let width=64,height=96;var pixels=[UInt8](repeating:0,count:width*height)
 let ok=pixels.withUnsafeMutableBytes { buffer -> Bool in
 guard let context=CGContext(data:buffer.baseAddress,width:width,height:height,bitsPerComponent:8,bytesPerRow:width,space:CGColorSpaceCreateDeviceGray(),bitmapInfo:CGImageAlphaInfo.none.rawValue) else{return false}
 context.interpolationQuality = .low;context.draw(image,in:CGRect(x:0,y:0,width:width,height:height));return true
 };if !ok {throw NSError(domain:"FrameDecode",code:2)}
 let result:[String:Any]=["gray":Data(pixels).base64EncodedString(),"width":width,"height":height,"at":object["at"] ?? 0];let output=try JSONSerialization.data(withJSONObject:result);print(String(decoding:output,as:UTF8.self));fflush(stdout)
 } catch {print("{\"error\":\"Camera frame could not be decoded\"}");fflush(stdout)}
}}
