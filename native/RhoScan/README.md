# Rho Scan

Native LiDAR companion for iPadOS/iOS 17+. Requires a physical LiDAR-equipped device. Open `RhoScan.xcodeproj` in Xcode, choose your development team under Signing & Capabilities and select the connected iPad, then Run.

1. Tap Start scan, then walk slowly through the house. Green wireframe lines show the surfaces seen by LiDAR. There are no room boundaries or furniture recognition steps.
2. Tap Finish & Export. Save or share the exported USDZ through the iPad share sheet.
3. Save/AirDrop the file to the Mac, then choose Import model in http://localhost:5180/dash.

ARKit scene reconstruction collects mesh anchors in one continuous coordinate system. Capture freezes before exporting. Interruptions stop the session; export captured surfaces rather than combining unrelated origins. The viewer centers the horizontal bounds and places the floor at height zero. Camera textures are not included. Mesh quality and drift depend on physical coverage and tracking; no claim that an entire house has been scanned until a real scan is completed. Simulator cannot test LiDAR.

The previous crash was a Metal API validation assertion inside RoomPlan/RealityKit’s shadow renderer. This version uses ARKit + SceneKit wireframes, without that RoomPlan renderer. Mesh-to-USDZ export is checked separately with scripts/check-usdz-export.swift.

The optional website at port 5182 is a scan guide and local-file USDZ viewer. It exposes no robot API and does not upload files; Safari cannot directly run ARKit LiDAR capture. Open the Mac's Wi-Fi IP address (printed by `npm start`) from other devices on the same network.
