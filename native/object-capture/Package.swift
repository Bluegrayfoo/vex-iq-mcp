// swift-tools-version: 5.9
import PackageDescription
let package = Package(name: "RhoObjectCapture", platforms: [.macOS(.v13)], products: [.executable(name: "rho-object-capture", targets: ["RhoObjectCapture"])], targets: [.executableTarget(name: "RhoObjectCapture")])
