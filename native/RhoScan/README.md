# Rho Scan

Native LiDAR companion for iPadOS/iOS 17+. Requires a physical LiDAR-equipped device. Open `RhoScan.xcodeproj` in Xcode, choose your development team under Signing & Capabilities and select the connected iPad, then Run.

1. Tap Start scan, then walk slowly through the house. A translucent green surface envelope shows the surfaces seen by LiDAR, without camera video. There are no room boundaries or furniture recognition steps.
2. Tap Finish & Export. Save or share the exported USDZ through the iPad share sheet.
3. Save/AirDrop the file to the Mac, then choose Import model in http://localhost:5180/dash.

ARKit scene reconstruction collects mesh anchors in one continuous coordinate system. Capture freezes before exporting. Interruptions stop the session; export captured surfaces rather than combining unrelated origins. The viewer centers the horizontal bounds and places the floor at height zero. Camera textures are not included. Mesh quality and drift depend on physical coverage and tracking; no claim that an entire house has been scanned until a real scan is completed. Simulator cannot test LiDAR.

The previous crash was a Metal API validation assertion inside RoomPlan/RealityKit’s shadow renderer. This version uses ARKit + a separate SceneKit surface preview, without that RoomPlan renderer. The current exporter streams durable mesh checkpoints directly to USDA and an aligned USDZ archive, rather than building another whole-house SceneKit scene.

The optional website at port 5182 is a scan guide and local-file USDZ viewer. It exposes no robot API and does not upload files; Safari cannot directly run ARKit LiDAR capture. Open the Mac's Wi-Fi IP address (printed by `npm start`) from other devices on the same network.

## Checkpoints and crash recovery

Mesh anchors are collected directly through ARSessionDelegate. Updates are checkpointed atomically under Documents/RhoScans, normally within about half a second. Captured and saved counts distinguish preview geometry from durable files. Previously scanned surfaces are retained after ARKit removes their live anchors. New scans create separate directories and never delete old scans. The Documents directory is accessible through Files. After restart, the most recent saved scan can be exported again.

Export releases the AR session and preview resources first, flushes pending checkpoints, then processes one saved section at a time off the main thread. Both archive-reading passes use a per-chunk autorelease pool. Errors leave checkpoints intact and offer Retry export. Files at or above the ZIP writer's 4 GB size boundary are rejected without deleting raw meshes or the intermediate USDA. The dashboard has a separate 250 MB import limit.

Verification: the shared exporter was tested with 10,000 synthetic mesh sections (481,960,000 bytes), producing a 730,329,124-byte USDZ. Measured peak resident memory on this Mac was 71,827,456 bytes. Reopening saved sections, retrying export and rejecting malformed mesh data passed. ZIP CRC integrity, uncompressed storage and 64-byte alignment passed. The dashboard's actual Three USDLoader loaded a smaller output with the expected three meshes and 9,000 vertices. These tests measure export; they do not establish whole-house tracking accuracy. The user subsequently confirmed a short physical iPad capture and export succeeded.

To repeat the exporter checks, compile MeshArchive.swift and ../RhoScanTests/ArchiveCheck.swift with swiftc -O -parse-as-library, then pass a disposable output directory and section count. A debug launch argument --capture-self-test performs a separate 15-second hardware capture/export diagnostic and writes Documents/CaptureSelfTest.json; it should only be used with the device pointed toward scannable surfaces.
