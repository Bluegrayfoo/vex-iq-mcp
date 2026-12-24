# VEX IQ Bluetooth MCP

A local control site and MCP server for an **IQ 2nd-generation brain**, using Web Bluetooth in Chrome or Edge. The browser is the Bluetooth gateway, so keep it open and your computer awake. No OpenAI API key is needed.

## Requirements

- Node.js 22 or later (Node 24 recommended) and npm.
- Chrome or Edge with Web Bluetooth, on the same computer as the server.
- VEX IQ **2nd-generation** brain with current VEXos. This is not an IQ1 bridge.
- For immediate Python: VEX Python VM installed on the brain (the app checks this before writing the resident bridge). No local compiler is needed.
- For optional native C++: VEX Robotics VS Code extension with the IQ2 C++ SDK/toolchain and project template.
- For a fixed ChatGPT endpoint: a free ngrok account/domain and locally saved authtoken. The included official Node SDK is used; no standalone ngrok executable is needed. Temporary Cloudflare Quick Tunnels are also available. Custom MCP access depends on ChatGPT account/workspace policies.

The hardware path was built on macOS. Compiler discovery also supports VEX installations on Windows/Linux, but those platforms have not had live hardware verification.

## Start

```sh
git clone https://github.com/Bluegrayfoo/vex-iq-mcp.git
cd vex-iq-mcp
npm install
npm start
```

Open http://localhost:5180 in Chrome or Edge. The site listens on loopback only. It starts disarmed and has no assigned ports.

1. Power on your IQ2 brain. Close VEXcode or other apps using its Bluetooth connection.
2. Click **Pair Bluetooth**, select the brain, and enter the four-digit code on its display.
3. Set each smart port to the attached device and click **Save port map**.
4. In **Immediate · Resident Python**, select a bridge slot (default 6) and click **Install Python bridge once** while disarmed. This replaces that slot. If the Python VM is missing, set up Python support with VEXcode first; the installer refuses to overwrite the program when it cannot verify the VM.
5. Wait for verification, then enable robot control locally.
6. Enter a snippet and click **Run snippet now**, or use MCP `run_python_code`. Snippets go over the existing stdin connection without rebuilding, downloading or restarting a program. Variables and objects persist.

If reconnecting after the Python program stopped, use **Resume Python bridge**. This runs the installed slot again and clears variables; it does not download a program. After emergency stop, error or lost connection, resume and locally enable control again.

For the optional C++ resident bridge, select its slot (default 8) and use **Build & install via Bluetooth**. That mode uses the VEX toolchain and does not require the Python VM. Native C++ edits still compile/download/restart; they are not the immediate execution path.

If the VEX toolchain is missing, install VEX's VS Code extension, create an IQ2 C++ project and use its Download Toolchain command. The generated source can also be opened from the site for inspection.

## Rho dashboard

Open **http://localhost:5180/dash** for the compact beige dashboard: camera, live telemetry, 2D/3D house map, and two concentric beige drive rings with pointer feedback. Driving uses 50% maximum motor power; distance from the ring center varies the input. Hold/drag or focus the ring and use WASD/arrow keys. Release, switching tabs, or losing focus brakes. Emergency stop remains separate and latches control off. No movement or arming happens merely by opening the dashboard.

The center house saves the stationary robot's inertial heading on its first press. Press again to retrace recorded dashboard motor commands in reverse order for their measured durations, then align to the saved heading. This works with the existing C++ bridge: Python, encoders and drivetrain geometry are not required. Calibrate inertial and assign left/right motors first. This is approximate: acceleration, timing and wheel slip cause error. Keep the return route clear. Movement outside the dashboard invalidates the recorded route; set home again after moving the robot by hand. Home is not absolute localization or obstacle planning.

`say_help` speaks “Help help help help.” through the paired phone with no parameters; enable the phone speaker first. It is also available as a `run_sequence` action.

Settings, individual devices, face/voice controls and detailed telemetry are in panels behind the small settings button. The Bluetooth gateway may stay in an existing setup tab; do not close that owning tab during control. To pair directly from the dashboard, close the old setup tab first. Notifications slide down from the top; faults remain until dismissed, while ordinary updates disappear after a few seconds.

### Real photogrammetry

In **Photos & scans**, create a photo set, upload overlapping JPEG/PNG/HEIC images from multiple viewpoints, then choose **Reconstruct in 3D**. This uses Apple Object Capture on a supported macOS 13+ Mac with the Swift command-line tools. The helper builds on first use, or build it beforehand with `npm run build:scan`. Photos and generated USDZ models stay in the local ignored `house-map-data/` directory. Reconstruction can take minutes and may fail with blurry, reflective, featureless or insufficiently overlapping images. At least three images are required; twenty or more are recommended. A single image is not a 3D scan.

Completed models appear in **3D view**. Select a model and drag its handles; **Objects** offers Move/Rotate/Scale modes and numeric transforms. In 2D, drag a model marker to reposition it. Draw wall lines with two clicks. Position coordinates use millimeters internally; the dashboard shows meters. Verify reconstructed scale against a measured dimension. Maps are visual references and do not automatically provide robot localization or obstacle avoidance.

MCP tools: `add_house_map_photos` (upload or capture a fresh phone frame), `reconstruct_house_map` (start a background job), `get_house_map` (progress and results), `move_house_map_object` (position/rotation/scale), and `add_house_map_line` (wall endpoints and height). Dashboard uploads accept images up to 25 MB; MCP base64 uploads accept up to 512 KiB per photo. Capture from different viewpoints before reconstructing.

## Connect ChatGPT on the web

ChatGPT needs a remotely reachable HTTPS MCP endpoint; a localhost URL alone does not connect it to this computer. See [OpenAI's connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt).

The local UI is on port **5180**. The separate MCP-only listener is on **5181**. Install the official [cloudflared client](https://developers.cloudflare.com/tunnel/downloads/), for example `brew install cloudflared` on macOS. The tunnel launcher uses the `cloudflared` command on PATH, a local `tools/cloudflared` binary, or the `CLOUDFLARED` environment variable. In a **second terminal**, from this checkout, tunnel only 5181:

```sh
npm run tunnel
```

Paste the tunnel's HTTPS address into the local site's ChatGPT panel. Copy the resulting **private MCP endpoint**, including its secret path. Open ChatGPT Plugins, choose + → Add custom MCP server, and use that URL with No authentication. Create the plugin, then type @ in a new chat to select it. The unguessable endpoint path is the access credential. Account/workspace availability and settings may vary. Add the app to the chat; ask it to read the sensors first.

The endpoint grants access to robot tools while locally armed. Do not share it, commit `.bridge-secret`, or tunnel the UI port. The tunnel provider can see endpoint URLs. Stop the tunnel to revoke remote access; to rotate the key, stop the server, remove `.bridge-secret`, restart, and update ChatGPT's app URL. The server generates a 256-bit key in a file with mode 0600. For managed enterprise environments, [OpenAI Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) may be an alternative to public tunneling; this project does not provision that service or OAuth.

## Emergency stop

- Persistent red **EMERGENCY STOP** button.
- **Space** outside text/number/select inputs.
- **Brain check button** monitored by the firmware every 20 ms.
- MCP `stop_all` tool.
- Brain power button as a separate physical fallback.

Stop disarms control, brakes all configured motors and switches pumps off. It does **not** retract cylinders or release compressed air. Re-enable control on the local site before operating again. A confirmed stop is shown only after a brain acknowledgement; if disconnected, use the physical controls.

The brain firmware has its own watchdog: loss of browser/server heartbeat for 1.2 seconds disarms and stops motors/pumps, checked every 20 ms when the firmware scheduler runs. Each motor command supports a requested finite duration at -100% to +100%, or explicit continuous operation. A suspended browser, connection loss or computer sleep may trigger this stop. These are software controls, not a certified safety system. Keep the robot in view and provide a physical means to stop it.

Heartbeats are forwarded on incoming WebSocket tick messages rather than a browser interval, so switching to ChatGPT does not rely on background timer frequency. A suspended browser, computer sleep, actual BLE failure, or server disconnection still triggers the watchdog. Normal duration completion leaves control enabled. `stop_all` is an emergency disarm and should not be called as cleanup after a timed command. `robot_status.recent_events` records recent command/disarm events to help distinguish an explicit emergency stop from a brain-reported watchdog/physical stop.

## Tools and readings

`run_python_code`, `python_status`, `resume_python_bridge`, `robot_status`, `read_sensors`, `stop_all`, `run_motor`, `run_motors`, `run_sequence`, `sequence_status`, `cancel_sequence`, `set_cylinder`, `run_pump`, `brain_screen`, `brain_sound`, `calibrate_inertial`, `turn_by`, `turn_to_heading`, `run_vex_code`, `native_code_status`, `read_robot_console`, `return_to_bridge`.

Supported port types: motor, pneumatic, distance, optical, bumper, touch LED, ultrasonic sonar, legacy color, and gyro. Brain battery percentage/voltage and built-in inertial heading are included in fresh sensor reads. The built-in inertial supports calibration and closed-loop turns. External gyro calibration is not exposed by this version. Disconnected devices are marked `installed: false`; ignore their numeric values. `pump_requested` reports the commanded pump state, not a pressure reading. AI vision and camera streams are not implemented. Motion acknowledgement means the command was accepted, not that motion completed.

The port map is stored in `robot-config.json`. Firmware embeds its configuration hash; the site refuses to arm until the running program matches. Native live-code intentionally compiles and runs full VEX IQ C++ on the brain; it does not expose host shell execution or remote arming. Only one browser can own the BLE bridge.

## Development and verification

```sh
npm test
npm run build:firmware
```

The firmware check compiles all supported device classes against the installed VEX SDK and writes ignored `firmware.cpp` / `firmware.bin` artifacts for inspection. Tests exercise command bounds, local arming, port matching, stop priority, disconnect handling and acknowledgement semantics. Live robot behavior and BLE pairing require a powered IQ2 and have not been validated automatically.

Bluetooth protocol and local compiler discovery were adapted from the existing local `../iq-raw` project. The runtime source is self-contained in this directory but uses the separately installed VEX toolchain and project template. VEX SDK archives/libraries, compiler binaries and Cloudflare binaries are not redistributed in this repository. Protocol references: [VEX wireless connection guide](https://kb.vex.com/hc/en-us/articles/40017043048852-Wirelessly-Connecting-an-IQ-2nd-gen-Brain-to-VEXcode-IQ), [VEX API reference](https://api.vex.com/iq2/home/index.html).

## Start motors together

Use `run_motors` with `motors: [{port: 1, speed: 20}, {port: 12, speed: -20}]` and `duration_ms: 1000`. All motors are validated before the firmware starts any of them, in the same command handler, with one shared stop deadline. Starts occur close together; this does not provide hardware-synchronized starts or closed-loop drivetrain control. The manual control panel also has an optional second motor and speed. Reinstall the bridge after this protocol 5 update; a configuration hash prevents old firmware being armed with the new server.

Example chat request: “Use run_motors to run ports 1 and 12 together at 20 percent for 1000 milliseconds.” Negative speed reverses direction; mirrored drivetrain motors may need opposite signs.

## Temporary tunnel lifecycle

`npm start` and `npm run tunnel` are separate long-running processes. Keep both running and keep the Bluetooth page open. The tunnel launcher writes the current HTTPS origin to ignored `.tunnel-url`, which the site uses to build the private MCP endpoint. Restarting a Quick Tunnel creates a different URL; update the ChatGPT plugin connection with the new full private endpoint. Expired tunnels and computer sleep may require restarting the tunnel. Refresh the plugin after changing MCP tool definitions.

To verify the current HTTPS MCP connection without moving the robot, run `node check-remote.mjs` from this checkout while the tunnel is running. It lists tools and reads bridge status. It does not print the private endpoint key.

## Files kept local

`.bridge-secret`, `.tunnel-url`, `.tunnel-config.json`, `.ngrok-authtoken`, `robot-config.json`, `python-settings.json`, `node_modules/`, `tools/`, generated firmware artifacts and log files are ignored. Each checkout generates a fresh 256-bit access key at first startup. Use the site to enter your port map; `robot-config.example.json` is only an example and is never loaded automatically.

## Ordered actions and full motor range

The former 50% speed and three-second application caps are removed. Speeds use the hardware range of -100 to +100 percent. A positive `duration_ms` runs for that duration; omit it or use `null` for continuous operation. Set motor speed to 0 to brake that motor without disarming. Pump duration 0 switches that pump off. Continuous commands still stop on emergency stop, connection loss, or the brain check button. Physical port counts, valid hardware ranges, protocol/string sizes, and local arming remain enforced. Finite durations use a signed 32-bit millisecond field (up to about 24.8 days); use continuous operation for longer runs.

`run_sequence` takes ordered steps and returns a job ID immediately. `sequence_status` reports progress and results. A timed motor/pump step waits its duration, then explicitly stops that actuator and receives acknowledgement before the next step. A continuous step starts and immediately advances; it keeps operating until a later stop/replacement or emergency stop, even if the sequence finishes. `wait` delays the next action. Screen/sound/cylinder steps advance after acknowledgement. The entire plan and configured ports are validated before starting.

```json
{
  "steps": [
    {"action":"motors","motors":[{"port":1,"speed":70},{"port":12,"speed":-70}],"duration_ms":5000},
    {"action":"wait","duration_ms":1000},
    {"action":"screen","text":"Sequence finished"}
  ]
}
```

`cancel_sequence` cancels remaining steps, emergency-stops actuators and disarms. Any fault/disconnection cancels remaining steps; sequences are never automatically retried or resumed. Other movement commands are refused while a sequence runs; sensor reads and emergency stop remain available. Hardware responses report acceptance, not proof that a mechanical task succeeded.

## One fixed URL

A temporary Quick Tunnel cannot provide this. Configure an account-backed hostname once in ignored `.tunnel-config.json`, then `npm run tunnel` always requests that hostname and never falls back to a random one. Keep `.bridge-secret` to preserve the full MCP endpoint path across server restarts.

**ngrok:** open the permanent URL setup section on the local site. Enter the assigned fixed domain from [ngrok Domains](https://dashboard.ngrok.com/domains) and the authtoken from your ngrok dashboard. The token is saved only in ignored `.ngrok-authtoken` with file mode 0600. Run `npm run tunnel` in a terminal to start the official Node SDK. No standalone ngrok executable is needed. Advanced users can configure `.tunnel-config.json` directly (see `tunnel-config.example.json`) and supply the token through `NGROK_AUTHTOKEN`. Every ngrok account includes a fixed assigned dev domain; see [ngrok domains](https://ngrok.com/docs/gateway/domains/index). Your account token and domain must be supplied locally before the fixed endpoint can be connected. Never commit your authtoken.

**Cloudflare:** create a named tunnel and a DNS hostname on a domain in your Cloudflare account. Use a local credentials/config file pointing only to `http://127.0.0.1:5181`, then save:

```json
{"provider":"cloudflare","url":"https://robot.example.com","tunnel":"your-tunnel-name","config_file":"/absolute/path/to/cloudflared-config.yml"}
```

A fixed address does not guarantee continuous availability. The local server, tunnel, browser/Bluetooth connection, and brain must be online and the computer awake. The watchdog still stops the robot if any part fails. Changing the MCP tool list requires refreshing its metadata in ChatGPT; protocol 5 requires reinstalling the brain program.

## Built-in inertial turns

1. Install the updated bridge program once (protocol 5).
2. Under **Turn with the brain**, assign each motor to the left side, right side, or neither. Mark a motor Reversed if it needs negative power to drive the robot forward. Save the drivetrain while disarmed. Multiple motors per side are supported; no ports are guessed. Settings stay in ignored `drivetrain-config.json`.
3. Click **Calibrate inertial** and keep the brain/robot stationary until it reports ready. This stops/disarms actuators and cancels pending sequences. Calibration is required after restarting the bridge program.
4. Enable control locally, then use the turn controls or MCP tools. Positive relative angles turn right; negative angles turn left. Absolute headings follow the shortest path and are relative to the sensor's calibration, not magnetic north.

`turn_by` accepts `degrees`; `turn_to_heading` accepts `heading_deg` in [0,360). Both support `max_speed` (default 35%), `tolerance_deg` (default 1°) and `timeout_ms` (default 10000). They return sequence jobs; monitor with `sequence_status`. A turn step in `run_sequence` uses `{action:"turn", mode:"by"|"heading", degrees:90, ...options}` and waits for sensor-confirmed controller completion before continuing.

The same C++ controller tested in native simulation runs on the brain every 20 ms. It slows near its target and requires 150 ms within tolerance before completing. Sensor/device faults, no angular progress for 1.5 seconds, timeout, the check button, emergency stop or connection loss stop the turn. Wrong direction configuration can cause initial movement before fault detection; test drivetrain signs at low speed in a clear area. This is feedback control, not a guarantee of mechanical accuracy on every build.

## Native VEX IQ C++ compile/reload (not immediate)

For the slower native C++ alternative, use **Native C++ · compile & reload** in the app or MCP `run_vex_code` with complete C++ source containing `int main()`. The program is compiled with the installed native IQ2 SDK: its supported device/API calls are not restricted to a small MCP command allowlist. Constructors, sensors, motors, pneumatics, timers, screen, sound, events and threads use their normal VEX SDK semantics. Hardware attachment and the installed SDK/VEXos version still determine what is supported. This is actual ARM code running on the brain, not JavaScript emulation.

```cpp
#include "vex.h"
using namespace vex;
brain Brain;
int main() {
  motor arm(PORT6);
  arm.spinFor(forward, 90, degrees);
  inertial imu;
  printf("heading: %.1f\n", imu.heading());
  Brain.Screen.print("Done");
  return 0;
}
```

The tool compiles locally, automatically downloads/runs the resulting binary over Bluetooth in a selectable **scratch slot** (default 7), and monitors the job. The original resident bridge slot (default 8) must differ. The selected scratch slot is overwritten; no separate project or manual file transfer is required. Compilation/transfer is an edit cycle, not instruction-by-instruction interactive C++ evaluation.

The resident control dispatcher runs alongside your program so mapped-device sensor reads and manual/MCP control remain available. Your program and the dispatcher can command the same devices; coordinate their ownership in your code. **stdin is reserved for control heartbeats**. Use `printf` for console output and `read_robot_console`/the app console to read it. Native code can instantiate any device the installed IQ2 SDK supports, including devices not in the port map; structured MCP sensor reads still use the mapped ports.

Enable control locally before starting live code. The edit cycle first stops/disarms prior activity, then resumes the same authorization after a successful transfer and verification. Emergency stop, cancellation, compilation failure or lost connection prevents a later transfer from silently starting. The wrapper checks the brain's stop state and requests VEXos program exit if the user program is still running after a stop. When user `main()` returns, actuator cleanup runs and control disarms while the embedded dispatcher remains. Arbitrary native code can also crash or alter its runtime; use the brain's physical stop if software control is unavailable.

`native_code_status` exposes compiler diagnostics, transfer/execution state and return code. `return_to_bridge` runs the resident bridge slot again, verifies it, and leaves control disarmed. This also recovers from a native program that exited the whole runtime.

Native compilation currently requires macOS `sandbox-exec`. The compiler is denied home-directory file contents except its SDK/toolchain and temporary build directory, cannot use the network, and receives a reduced environment. This prevents C++ preprocessor includes from reading normal home-directory credentials. Source/compiled scratch programs, account tokens and runtime configuration are not uploaded to GitHub.

## Immediate Python live-code

The **resident Python bridge** is the primary live-code implementation. It runs on the brain using its VEX MicroPython VM. Install its program once per port-map configuration. It is independent of the native C++ compiler. The kernel exposes every public name in the installed `vex` Python module to snippets; `from vex import *` and supported built-in modules are also available. The available API is the brain's VEX **Python** API, not C++ syntax or desktop CPython. See the [official Python reference](https://api.vex.com/iq2/home/python/index.html) and [MicroPython libraries](https://api.vex.com/iq2/home/python/Micropython_libraries.html).

Predefined globals are `brain`, `brain_inertial`, and `devices` (mapped devices indexed by smart port). Your own variables, functions and device objects persist between snippets:

```python
# First snippet
from vex import *
arm = Motor(Ports.PORT6)
counter = 0
```

```python
# Next snippet — no program download/restart
counter += 1
print(counter)
print(brain_inertial.heading())
```

`run_python_code({code: "...", mode: "exec"})` executes statements in that persistent environment. `mode: "eval"` evaluates an expression and puts its representation in the job result. `python_status` reports readiness and snippet status/result/error; `read_robot_console` provides `print` output. A short snippet is one framed stdin request; larger snippets use multiple source-data chunks. There is **no compile, program download, slot-run, restart, or fixed startup sleep in the snippet submission path**. Actual response time still depends on source size, Bluetooth, interpreter load and how long the user code runs; this is not a hard real-time latency guarantee.

Only one snippet executes at a time. A looping snippet should call VEX `wait` regularly so other work can run. Code runs on the robot, not on the Mac. The brain's VM memory/source limits still apply. Standard stdin is reserved for bridge messages. Successful snippet completion leaves actuators and arming as your code set them; use subsequent commands to stop them as needed.

Emergency stop, a snippet exception, or connection-loss watchdog ends the Python project when user code has run, including user-created threads. Resume the installed bridge afterward; globals are reset and local re-arming is required. This avoids detached user threads continuing after a stop. The brain check button and physical power control remain available. Read-only structured sensor requests work while a resident bridge is running and disarmed; a terminated project must be resumed first.

Use `run_python_code` for requests for immediate live execution. `run_vex_code` remains the slower C++ compile/reload alternative and explicitly refuses to pretend it is the immediate Python path. Return to the C++ resident bridge before using it.

Tests execute the actual kernel under a mocked VEX module to check persistent exec/eval, mapped commands, chunk loading, inertial turns and watchdog behavior. MCP integration tests check one-time Python installation followed by snippets with no further program downloads. A physical brain is still required to verify the installed VM, available modules and real Bluetooth latency.

## iPhone companion and navigation

Open your fixed tunnel origin followed by `/iphonex` in iPhone Safari (for example `https://your-fixed-domain.ngrok-free.dev/iphonex`). Refresh the Mac control page at `http://localhost:5180`, click **Generate pairing code**, and enter that code on the phone within five minutes. Pairing creates a separate temporary phone credential; the private MCP endpoint key never goes to the phone. The phone credential is saved privately on the Mac, and the tab retains its credential in session storage. Refreshes, server restarts, temporary disconnections, and generating another pairing code do not revoke pairing. Closing the phone tab clears its session credential; Safari tab restoration may preserve a restored session. Reconnection restores access automatically while that credential remains in the tab.

Tap **Enable camera** and **Enable speaker** on the phone, keep it upright in portrait orientation, and collapse the controls panel. The face uses a portrait layout with room for the notch and Safari toolbar. Keep Safari visible and the Mac Bluetooth page connected. Camera and microphone require HTTPS and Safari permission. Microphone recording additionally requires the explicit phone checkbox; **Stop camera & microphone** ends capture. No recording starts automatically. Safari may not provide battery or Wi-Fi details; those fields report unavailable rather than inventing values.

The MCP now includes fresh JPEG camera frames, camera status/configuration, expressions matching the supplied designs (neutral, happy, curious, surprised, thinking, sleepy, annoyed, sad, excited, scared, love, winking and low battery), eye movement, animations, face colors/modes, speech, sound effects, microphone audio and phone diagnostics. `get_camera_frame` returns an MCP image, not base64 text. `listen` returns an audio recording, not speech transcription. `detect_objects` reports unavailable because no local recognition model is installed; ChatGPT can use camera images directly. Automatic face mode reacts to sequence start, completion and failure events. Speech and animations return acceptance; add a wait step when coordinating their duration.

For encoder driving, install the **updated Python bridge once** into your selected Python slot, choose the left/right drive motor ports and reversals, and enter measured wheel circumference and track width. Gear ratio means motor revolutions per wheel revolution. Calibrate inertial while stationary, then enable control locally. The tools `drive_distance`, `drive_arc`, `drive_to_pose` and `navigate_step` return sequence jobs. They wait for encoder completion before advancing to the next sequence step. `run_sequence` accepts these movement actions and face/audio actions alongside the original robot commands. Emergency stop still cancels movement and disarms.

Odometry coordinates are x forward, y right, clockwise heading in degrees. Pose comes from wheel encoders, accumulates drift and is not absolute localization. `drive_to_pose` turns, drives straight, then turns to the final heading; it does not plan around obstacles. `drive_arc` uses signed radius and angle; positive radius/angle yields a clockwise arc.

Configure collision guard with explicitly selected forward-facing distance or sonar ports and a measured clearance. It runs on the brain in the 20ms control loop and stops/disarms on a near or invalid sensor reading, including during turns. It does not infer sensor orientation or detect cliffs. `navigate_step` requires an enabled guard and forward travel. The guard remains active until disabled or the Python program restarts; check it after Resume. Core emergency stop and watchdog continue to work. The new motion tools require Python and report an update-required error on older firmware.

Software verification covers MCP pairing, typed image responses, private admin-route isolation, and the actual Python encoder loop under mocked VEX hardware (straight, reverse, arc, reversal, odometry, collision stop). Physical iPhone/Safari media behavior and robot geometry still require testing on the actual devices.

### Python startup MemoryError

If the brain prints `MemoryError: memory allocation failed` and echoes numeric bridge commands without acknowledging them, refresh the Mac controls, reconnect Bluetooth, and choose **Install Python bridge once**. Resume alone cannot replace the old startup program.

The installed program now contains a small startup loader (about 1.7 KB). During Install or Resume, the Mac sends the resident functions as separate compile units, collecting garbage between them instead of compiling the full bridge at once. This initialization happens before control is enabled. Ordinary live snippets still use the running interpreter without a program download or restart. Sensor snapshots include available Python heap memory. Arbitrary user code can still exhaust the brain's finite memory.

Memory allocation failures invalidate readiness and pending commands immediately and display an installation/recovery message. Software tests exercise both full-source and staged startup, plus split console error notifications. Actual memory headroom must be checked on the connected brain with its configured devices.

### Mac link versus Bluetooth

The controls show the browser-to-Mac WebSocket separately from Bluetooth. A Mac-link interruption disarms remote control even if Bluetooth and the brain program remain running. Recovery clears the interruption notice; verify the running bridge and enable control locally before movement. Keep one Mac controls tab open. Additional tabs report that the bridge is owned by another tab and cannot detach that tab's connection. Genuine connection loss still uses the existing watchdog and requires local re-arming.

### Camera-only viewer and brain logo

Open `http://localhost:5180/cam` on the Mac for the phone's live camera view with one flip-camera button. For another device, use **Camera view on other devices** in the Mac controls: that link grants viewing access without sharing the robot MCP key. Camera footage is not exposed at an unauthenticated public endpoint. The phone must have its camera enabled and Safari visible. Frames stream at up to five per second while viewers are watching; no frames are stored on disk.

Phone pairing now survives Mac server restarts using the private `.phone-token` file. The camera viewer's private link also remains stable using `.camera-view-token`. Neither file is committed. For this first upgrade from in-memory credentials, refresh the phone and pair once more; subsequent restarts do not require pairing again.

The resident bridge starts with a large, centered OpenAI Blossom on the Brain display. Python uses about 1 KB of precomputed line data instead of a framebuffer or image decoder. Resume the updated Python bridge to load the display change; C++ users install the updated bridge once. Explicit screen-writing commands can replace the default display. Logo ownership and source attribution are in `assets/README.md`.

### ρ expression transitions

The portrait face morphs the actual contours of each eye, eyebrow and mouth over `transition_ms`, while blending color, brightness and eye direction. If another expression arrives mid-transition, motion continues from the displayed shape. Blinking, winking, laughter and celebration use the same renderer. Thinking dots and sleepy symbols animate independently. Reduced-motion preferences disable continuous decorative movement.

Camera capture keeps a small rendered video source for Safari rather than hiding it with `display:none`. If Safari does not deliver a compositor callback, capture may use a decoded frame only when its media time has advanced. Capture errors appear in phone/Mac diagnostics; the camera-only page keeps its minimal video-and-flip-button layout. After enabling once with this version, the open phone tab remembers camera settings across refreshes and attempts to restore capture. Safari may still require a permission tap after an OS interruption. Closed viewer streams are removed using the response lifetime, avoiding accumulated idle subscriptions.

### ρ speech

`speak` selects an available non-default English voice explicitly, preferring higher-quality named iOS voices when exposed by Safari. Defaults are rate 1.07 and pitch 1.12. The phone controls include **ρ’s voice** and **Try voice**; that preference persists on the phone. An explicit MCP `voice`, `rate`, or `pitch` overrides these defaults. Available voices depend on the phone's installed voices; `audio_status` reports the list and selected name. The bridge waits briefly for Safari's voice list to load before selecting, rather than silently leaving the utterance on the system default.

The ngrok launcher supervises its SDK worker and retries after exits. While running, it checks the public `/iphonex` endpoint every 15 seconds. Two failed public checks with a healthy local server restart the worker at the same saved domain. A local server outage alone does not restart the tunnel. `npm run tunnel` remains the start command; stopping that command intentionally stops its worker. This recovers a stuck SDK session without restarting the robot server or changing the MCP URL.

### Tone sequences on the brain

`play_tone_sequence` defaults to the VEX IQ brain speaker. It uses the already-running resident Python interpreter; no compile, download or restart occurs for a tune. Resume the updated Python bridge once to load sound cancellation, then enable control locally. C++ bridge users need to switch to the resident Python bridge for this tool.

Pass `tones`, an array with `note` (`C`, `D`, `E`, `F`, `G`, `A`, `B`, or `rest`), `octave` (3 or 4, default 4), `duration_ms`, and optional `gap_ms`. `repeat` defaults to 1. Frequencies matching the supported natural notes are also accepted using `frequency_hz` instead of `note`. The brain API does not expose waveform or volume adjustment through Python; omit those options for brain output. Long notes are retriggered in segments of at most 500 ms, respecting the VEX note API. Up to 64 entries and 100 repeats fit the compact brain representation; total duration is at most one hour.

```json
{"tones":[{"note":"C","octave":4,"duration_ms":180,"gap_ms":30},{"note":"E","octave":4,"duration_ms":180,"gap_ms":30},{"note":"G","octave":4,"duration_ms":350}]}
```

The tool returns acceptance and planned duration; `python_status` reports brain playback completion. `stop_audio` with `target: "brain"` cancels the melody without disarming or stopping motors. Its default target is `all`, which also stops iPhone audio. Emergency stop cancels everything as before. Brain tone steps inside `run_sequence` wait for completion before advancing.

Use `target: "phone"` for the optional iPhone synthesizer. That output supports arbitrary `frequency_hz` (0 is a rest), `waveform`, global/per-note `volume`, 512 entries, and repeat. Phone playback requires **Enable speaker** and returns acceptance immediately; add a wait step when coordinating it with movement. Source for the brain's supported notes and duration: https://api.vex.com/iq2/home/python/Sound.html.

### Phone MIDI files, individual notes and text

These tools target the paired iPhone and work without a brain connection:

- `play_note`: specify exactly one of `note` (such as `C4`, `F#4`, `Bb3`), `midi_note` (0–127), or `frequency_hz`, plus optional `duration_ms`, `volume`, and `waveform`.
- `play_midi_file`: in the Mac controls, expand **MIDI files for the phone**, upload a `.mid`/`.midi` file, and use the returned `file_id`. You can also pass `midi_base64` directly. Calling the tool with neither file argument lists uploaded IDs without playback. Uploaded files remain private in the ignored `midi-files/` directory and cannot be used to read arbitrary Mac files.
- `display_text`: show plain `text` with optional `duration_ms`, `font_size`, `color`, `background`, and `mode` (`replace` or `overlay`). A duration of 0 persists; empty text clears it. Text is treated literally, including HTML-like strings. `face_status` reports the active text.

Refresh `/iphonex` after upgrading, then tap **Enable speaker** for music. `stop_audio` stops MIDI and individual notes. All three tools can also be steps in `run_sequence`; phone music returns acceptance, so add a `wait` when following robot actions should wait for the music.

MIDI playback supports Standard MIDI types 0 and 1, and type 2 with an explicit `track`. It preserves note timing, simultaneous notes, tempo changes, velocity and sustain. Optional parameters select `track` (zero-based), `channel` (1–16), `speed`, `transpose`, `repeat`, `volume`, and `waveform`. Percussion is skipped by default, or treated as pitches with `include_percussion: true`. The synth does not reproduce General MIDI instrument patches or pitch-bend effects; playback results report those limitations. Files are limited to 512 KiB, 20,000 playable notes, 64 simultaneous notes and one hour including repeats. MIDI parsing uses the MIT-licensed `midi-file` package: https://github.com/carter-thaxton/midi-file.

Examples:

```json
{"note":"F#4","duration_ms":400,"waveform":"triangle"}
```

```json
{"text":"Hello! I'm ρ.","duration_ms":4000,"color":"#5be0f7","mode":"replace"}
```

## iPad LiDAR and imported house models

The scan site runs at `http://localhost:5182` and on this Mac's LAN address printed by `npm start`. On the iPad, use `http://<Mac-Wi-Fi-IP>:5182`; localhost on the iPad refers to the iPad itself. Port 5182 serves only the scan guide and local-file viewer, with no robot controls or private MCP endpoint. The control site remains loopback-only.

Apple's LiDAR room scanner is in the native companion at `native/RhoScan/RhoScan.xcodeproj`. See its README for Xcode installation and continuous ARKit mesh capture. Export a USDZ using the share sheet, then choose **Import model** at `/dash` on the Mac. ARKit exports detected surfaces as a single LiDAR mesh, without camera textures in this version. Uploaded USDZ files stay in the local ignored house-map directory.

Models now have their horizontal bounding-box center at `(0,0)` and their floor at height zero before map transforms apply. **Walk** in 3D switches to an eye-height virtual camera: drag to look, WASD/arrows or on-screen arrows to move. It is a free walkthrough without wall collision, and never moves the robot. **Orbit** restores the editor view.

The iPad scanner now shows a green surface envelope without camera video, checkpoints captured sections continuously to Documents/RhoScans, and streams USDZ export off the main thread. Saved sections remain available after export failure or restart. See the companion README for recovery and large-export validation details.

**Rescan missing areas** can align a new overlapping patch to an existing saved scan without knowing the original starting pose. Pair the companion with the Mac scan site first, capture distinctive overlap, then Pause & Match. Inspect the proposed alignment before accepting a separate combined scan. Both original datasets remain saved. Matching uses local Open3D (npm run setup:alignment; macOS also needs libusb). The native companion README covers setup, conservative rejection rules and validation limits.

The 2D house-map view can show a private PNG floor-plan reference independently of the original 3D model. `/dash?view=map` opens it directly. The local floor-plan API stores the image in ignored `house-map-data/references`, with room labels, approximate bounds in meters, coverage (`scanned`, `partial`, or `plan_reference`) and an optional image-to-meter scale. LiDAR scale does not establish robot-pose alignment: robot/home markers and metric wall editing are suppressed on an unregistered floor-plan image. Existing models and wall items remain unchanged. `get_house_map` includes this reference metadata and its coordinate limitations. Original published plans marked “not to scale” must remain unscaled unless an independent measured source supplies the mapping.

User annotations can also be persisted as `floorplan.no_go_zones` (polygons and optional holes in floor-plan meters), `map_corrections` (wall/door polylines), `removed_room_labels` and `detected_items_visible`. The map image and structured metadata are updated together through the local floor-plan endpoints. These restrictions guide map planning; `no_go_enforcement: map_only_unregistered` explicitly means they do not automatically stop motors while the floor plan is unregistered to robot coordinates. Importing or editing the reference does not modify any original USDZ model.

**You are here** on the house-map footer starts two-tap placement: tap the robot's **front-left corner**, then a point in front of it. The marker is drawn at the calculated center using a default footprint of **180 mm long × 178 mm wide**, adjustable under Settings → Map position estimate. The live server uses measured motor encoder deltas, the configured wheel circumference and gear ratio, IMU heading, and scene-motion checks from the paired camera. Motor commands never count as measured displacement. Measured encoder/IMU displacement updates immediately. Camera evidence corrects stationary-scene wheel spin asynchronously; missing camera evidence lowers confidence instead of blocking measured travel. It does not require the Python bridge. The result remains dead reckoning and can drift; extra taps are optional corrections. Tap the pin or its label to start repositioning. Current and invalidated estimates are also returned by `get_house_map` and `/api/dash/state`.

The rebuilt C++ bridge adds acceleration in g, a 20 ms handling detector and heading in command acknowledgements. Reinstall the bridge once from Hardware setup to enable manual-movement detection. The updated brain program samples acceleration and gyro rotation every 20 ms, compensates for gravity, and estimates short hand-carried displacement separately from commanded travel. This is dead reckoning and can drift; it is not absolute localization. Handling, normal disarming, Bluetooth reconnects and server restarts preserve the estimate rather than forcing re-placement. A brain system-timer reset identifies a new power cycle and requests initial placement once. The `read_position` MCP tool returns the current center, heading, initialization status and telemetry-availability flags. Install the latest brain bridge once to activate the new manual-displacement and power-cycle fields. No-go regions are checked against supported bounded movement paths by the server; they are not a brain-local motor interlock.

`set_position({x_m, z_m, heading_deg?})` corrects the estimated **center** in house-map meters without moving or arming Rho. Heading is clockwise from map +X (0 right, 90 down); omitted heading preserves its current direction. The dashboard receives estimates every 50 ms using a local event stream. Idle sensor requests run at most every 200 ms; drive acknowledgements and timed-sequence reads supply heading during movement. Encoder samples use the observed IMU heading change along each measured travel segment. A local in-memory image decoder and textured-patch matching classify scene motion to reject stationary-scene wheel spin. Display frequency does not imply new hardware measurements at that frequency.

With configured floor-plan no-go zones, the server checks bounded drivetrain motor commands, turns, distance/arc/navigation steps, and complete sequences before starting. It uses the oriented rectangular robot footprint, swept between samples, with a 0.5 mm numerical allowance. This depends on the current estimated position, measured speed and track width; it does not guarantee physical exclusion despite slip or drift. Stop/brake remains available. Continuous drive, unrestricted Python/C++ execution, and drive_to_pose in a separate odometry frame are rejected while zones exist. Use bounded map-checked commands instead.

The drive ring has four hidden sectors: forward, reverse, turn left and turn right. Each commands a single direction at 50%; there is no diagonal blending. Gesture expiry starts after the Bluetooth acknowledgement; the brain retains its separate bounded motor deadline.

`npm start` builds the local macOS frame decoder with Xcode command-line tools when needed. Camera images stay in memory. Position sensing keeps the existing paired camera stream active even without a viewer. Settings → Map position estimate saves measured wheel travel and gearing in ignored `position-sensing.json`; no distance-error offset is fitted. `read_position` reports wheel/camera/IMU availability, acceleration changes, configured range readings, stall evidence and translation status. Range directions are not inferred. Acceleration supports impact/handling evidence; it is not double-integrated into a claimed absolute position. Camera checks reject a stationary scene but do not measure metric visual odometry, so partial wheel slip and scene motion can still cause error. Unknown visual tracking keeps the wheel/IMU estimate and marks it unconfirmed; it cannot correct slip without usable visual evidence. Previously accumulated command-based position errors are not retroactively corrected.

Dashboard driving uses a 1000 ms bounded motor lease to cover Bluetooth acknowledgement and sensor-read latency. The gesture still expires 350 ms after its last completed response. Releasing sends a priority zero-speed motor command immediately, interrupting pending telemetry; it does not wait behind a sensor read and does not disarm normal control. E-stop and the independent brain watchdog remain active. Sensor reads are rate-limited and skipped for braking commands.

The updated C++ bridge includes compact measured encoder positions, heading and acceleration in motor acknowledgements (`encoder_deg`), eliminating the separate sensor-read round trip while driving. The server skips its legacy read fallback when these samples are present. Full sensor reads advertise `telemetry_protocol: 1`. Install the updated resident bridge in the existing bridge slot to activate this path.

Raw `manual_position_m` double integration is excluded from map translation: it can accumulate large stationary drift and is not a valid independent position observation. Accelerometer measurements still flag impacts/handling. Carrying the robot by hand cannot be reliably localized by this wheel-based tracker; it needs a position correction or a metric visual-inertial pose source.

On the dashboard’s House map tab, **Adjust position** provides one-time X/Y offsets in centimeters and a clockwise heading offset in degrees. Positive X is right and positive Y is down on the map. Apply while stopped. Corrections update the saved center used by the marker, `read_position`, and subsequent tracking; they are not repeatedly added to incoming sensor samples.

The dashboard’s **No-go On/Off** switch enables or disables map-based movement checks. It preserves all saved no-go zones and remembers the setting across refreshes and server restarts. The setting applies to subsequent movement validation and unrestricted-code checks.

For AprilTag landmarks, run `npm run setup:apriltag` once on the Mac, then restart the server. This uses the pinned AprilTag 3.4.5 source and Xcode's compiler. The decoder uses the existing iPhone stream locally.

Open **AprilTags** in the dashboard. Place a `tagStandard41h12` print upright on a fixed surface and check that its ID appears in the dialog. Enter the full nine-cell printed pattern width (63 mm on the full-size Rho sheet) and use **Place on map** to mark the spot below its center and the direction its printed face points. Repeat for each unique ID. If a landmark moves, update or remove it.

To calibrate, stop and face a registered tag squarely with the lens at the tag's height. Measure straight from the lens to the tag, enter the distance in millimeters, and select **Calibrate this camera**. One-point calibration assumes the principal point is centered and does not model lens distortion. Enter the lens offsets and direction relative to Rho's body in the camera mount settings. Recalibrate after changing lenses. Use the proposed fix to check the setup before applying it. Automatic corrections are off by default and require consistent fresh detections while stopped. Rho continues using its existing tracker between fixes. MCP `get_apriltag_status` shows detections, setup and the latest fix.

If you know where Rho is but cannot pinpoint the tag on the map, use **Teach from Rho’s position**. Enter the visible tag's ID and full pattern width. Calibrate the camera first using a measured lens-to-tag distance. Calibration can use an unregistered tag. Keep Rho stationary with the tag visible, tap Rho’s actual center on the map, then tap a point straight ahead of it. This saves the tag’s calculated location and facing direction. Any error in the robot reference or camera calibration carries into the landmark.

Rho Scan can export tag coordinates from a patch aligned to an original USDZ. The dashboard’s **AprilTags → Review scan tag coordinates** shows the captured color frame, tag outlines, and proposed map positions for individual approval. Map import requires a local `floorplan-scan-alignment.json` containing the original USDZ SHA-256, current floor-plan ID, and the scan-to-map rotation and translation. A mismatch blocks import rather than using another model's coordinate frame.
