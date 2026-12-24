# Rho Scan

Native LiDAR companion for iPadOS/iOS 17+. Requires a physical LiDAR-equipped device. Open `RhoScan.xcodeproj` in Xcode, choose your development team under Signing & Capabilities and select the connected iPad, then Run.

1. Tap Start scan, then walk slowly through the house. An opaque cyan-green surface envelope shows the surfaces seen by LiDAR, without camera video. There are no room boundaries or furniture recognition steps.
2. Tap Pause & Export. Save or share the exported USDZ through the iPad share sheet.
3. Save/AirDrop the file to the Mac, then choose Import model in http://localhost:5180/dash.

ARKit scene reconstruction collects mesh anchors in one continuous coordinate system. Capture freezes before exporting. Interruptions stop the session; export captured surfaces rather than combining unrelated origins. The viewer centers the horizontal bounds and places the floor at height zero. Camera textures are not included. Mesh quality and drift depend on physical coverage and tracking; no claim that an entire house has been scanned until a real scan is completed. Simulator cannot test LiDAR.

The previous crash was a Metal API validation assertion inside RoomPlan/RealityKit’s shadow renderer. This version uses ARKit + a separate SceneKit surface preview, without that RoomPlan renderer. The current exporter streams durable mesh checkpoints directly to USDA and an aligned USDZ archive, rather than building another whole-house SceneKit scene.

The optional website at port 5182 is a scan guide and local-file USDZ viewer. It exposes no robot API and does not upload files; Safari cannot directly run ARKit LiDAR capture. Open the Mac's Wi-Fi IP address (printed by `npm start`) from other devices on the same network.

## Checkpoints and crash recovery

Mesh anchors are collected directly through ARSessionDelegate. Updates are checkpointed atomically under Documents/RhoScans, normally within about half a second. Captured and saved counts distinguish preview geometry from durable files. Previously scanned surfaces are retained after ARKit removes their live anchors. New scans create separate directories and never delete old scans. The Documents directory is accessible through Files. After restart, the most recent saved scan can be exported again.

Export releases the AR session and preview resources first, flushes pending checkpoints, then processes one saved section at a time off the main thread. Both archive-reading passes use a per-chunk autorelease pool. Errors leave checkpoints intact and offer Retry export. Files at or above the ZIP writer's 4 GB size boundary are rejected without deleting raw meshes or the intermediate USDA. The dashboard has a separate 250 MB import limit.

Verification: the shared exporter was tested with 10,000 synthetic mesh sections (481,960,000 bytes), producing a 730,329,124-byte USDZ. Measured peak resident memory on this Mac was 71,827,456 bytes. Reopening saved sections, retrying export and rejecting malformed mesh data passed. ZIP CRC integrity, uncompressed storage and 64-byte alignment passed. The dashboard's actual Three USDLoader loaded a smaller output with the expected three meshes and 9,000 vertices. These tests measure export; they do not establish whole-house tracking accuracy. The user subsequently confirmed a short physical iPad capture and export succeeded.

To repeat the exporter checks, compile MeshArchive.swift and ../RhoScanTests/ArchiveCheck.swift with swiftc -O -parse-as-library, then pass a disposable output directory and section count. A debug launch argument --capture-self-test performs a separate 15-second hardware capture/export diagnostic and writes Documents/CaptureSelfTest.json; it should only be used with the device pointed toward scannable surfaces.

## Pause and continue

Pause & Export retains the live AR session while exporting saved geometry. Continue scan loads the saved geometry into the surface preview and runs the same session without reset, so additional coverage can stay in the original coordinate frame. The preview is opaque cyan-green with a device-oriented ARCamera view/projection matrix, rather than a translucent overlay. Camera video remains hidden.

Tracking maps are checkpointed periodically when ARKit reports a usable mapping state, and before pausing/exporting when possible. Mesh anchors are excluded from the serialized map to avoid duplicating raw geometry. After app restart, Continue is available only when such a map exists. It waits for ARKit's normal tracking state before accepting new geometry; the user may need to return to a previously scanned location for relocalization. Limited tracking pauses mesh intake. Map acquisition has a timeout so export is not indefinitely blocked.

Older scans made before tracking-map persistence do not gain a recoverable AR session retroactively. Their mesh can be exported/viewed, but attaching a separately started scan needs explicit alignment. A USDZ alone does not provide ARKit's visual tracking map. Preserve old exports and checkpoints. Live continuation and relocalization need device validation; build success alone is not proof of whole-house alignment.

## Overlapping rescan without the original starting position

For an older scan without an AR tracking map, use Load previous scan to select its USDZ, then choose Rescan missing areas. If a saved patch is already selected, loading the reference attaches it to that patch for Match saved patch. A separate patch scan starts with its own coordinates; the reference scan is never overwritten. First capture a distinctive part of the previously scanned area, including several surface directions such as a corner, floor and furniture. Pause & Match saves and exports the patch, samples both surface clouds, and sends those samples over the local network to the paired Mac. The Mac uses Open3D FPFH global registration, multiple RANSAC trials and point-to-plane ICP refinement. A lone flat wall is rejected; low-overlap, high-residual, gravity-inconsistent or competing matches are rejected as unreliable.

Before starting, on the Mac open http://localhost:5182 and generate a pairing code. In the iPad app's Alignment settings, use http://laika.local:5182 (or your Mac's .local hostname) and enter that code. Allow local-network access when iPadOS asks. No external cloud is used. Run npm run setup:alignment in the checkout to install the isolated Python dependency. On macOS, Open3D 0.20 also requires brew install libusb; the server searches default and this workspace's Homebrew library locations.

A successful match is proposed rather than automatically merged. Inspect the cyan reference and orange patch overlap. Accept alignment creates a separate combined scan, applies the rigid transform to patch sections, and preserves both originals. More overlap rejects the proposal and lets you continue capturing the patch. A match can still be wrong in repetitive rooms, so visual review is required. File-size, disk-space and tracking constraints still apply.

The matcher passed a known-transform synthetic fixture and flat-wall ambiguity rejection. It also recovered the imposed transform of a cropped, rotated sample of the user's House.usdz when matched against the full file. These derived-data tests do not prove a fresh physical rescan will align correctly; that workflow needs a short user device test.

The normal preview uses darker opaque cyan-green, one level of adaptive surface subdivision, vertex-normal smoothing, physically based material, ambient/directional light and a camera-mounted fill with fixed exposure. ARCamera's orientation-aware view and projection matrices place the viewer at the device's current pose. Preview subdivision rounds the displayed geometry; saved measurements and exports retain their original geometry. It cannot recover unscanned surfaces or close missing coverage.

Incomplete merge directories are marked and skipped during recovery until the combined dataset has been fully written. Original reference and patch directories are unchanged. Updates should not be installed during an active scan; finish or pause first.

### Export tag coordinates from a reference scan

1. Pair the iPad with the Mac scan site in Alignment settings. Install the Mac's detector with `npm run setup:apriltag` if needed.
2. Choose **Scan tags against USDZ** and load the original reference, such as `House 2.usdz`. Capture the tag surface and a nearby corner or other distinctive surfaces already in the reference.
3. With good tracking and the tag fully visible, tap **Capture tag photo**. Review the color image and retake it if needed. The capture stores one color image, camera intrinsics, and camera pose in the patch. A new shot replaces the pending shot.
4. Tap **Pause & Match**, inspect the overlap, enter the full printed nine-cell pattern width, and choose **Use alignment & export tag coordinates**. Share the resulting JSON. It contains tag centers in meters and front normals in the frame of the original USDZ, its fingerprint, and the color photo with detection corners.

After export, the alignment preview places a small camera-textured plane at each detected tag. The rest of the LiDAR mesh keeps its original surface representation. Coordinate export does not require you to merge the patch into the house model.
