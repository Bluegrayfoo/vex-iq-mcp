import Foundation
import SceneKit
let scene = SCNScene()
let geometry = SCNGeometry(sources: [SCNGeometrySource(vertices: [SCNVector3(0,0,0),SCNVector3(1,0,0),SCNVector3(0,1,0)])], elements: [SCNGeometryElement(indices: [Int32(0),1,2], primitiveType: .triangles)])
let material = SCNMaterial(); material.lightingModel = .physicallyBased; material.diffuse.contents = NSNumber(value: 0.8); geometry.materials = [material]
scene.rootNode.addChildNode(SCNNode(geometry: geometry))
let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard scene.write(to: url, options: nil, delegate: nil, progressHandler: nil), let bytes = try? Data(contentsOf: url), bytes.starts(with: [0x50,0x4b,0x03,0x04]) else { fatalError("USDZ export failed") }
print("USDZ triangle export verified: \(bytes.count) bytes")
