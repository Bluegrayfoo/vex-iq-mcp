# VEX IQ Bluetooth MCP

A local control site and MCP server for an **IQ 2nd-generation brain**, using Web Bluetooth in Chrome or Edge. The browser is the Bluetooth gateway, so keep it open and your computer awake. No OpenAI API key is needed.

## Requirements

- Node.js 22 or later (Node 24 recommended) and npm.
- Chrome or Edge with Web Bluetooth, on the same computer as the server.
- VEX IQ **2nd-generation** brain with current VEXos. This is not an IQ1 bridge.
- VEX Robotics VS Code extension, an installed IQ2 C++ SDK, and its C++ toolchain/project template. Create an IQ2 C++ project and download the toolchain in the extension before building.
- `cloudflared` for ChatGPT web access; no Cloudflare account or OpenAI API key is required by this local bridge. Custom MCP access in ChatGPT depends on your account/workspace policies.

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
4. Select a program slot (default 8), then **Build & install via Bluetooth**. This overwrites that slot and runs the control program. Compilation uses the installed VEX VS Code C++ SDK/toolchain; there is no USB transfer or Python VM requirement.
5. Wait for verification. If reconnecting to an already-installed program, run its slot on the brain and click **Verify running bridge**.
6. Enable robot control locally. Motor, pneumatic and brain display/sound tools now work. Sensor reads work while disarmed.

If the VEX toolchain is missing, install VEX's VS Code extension, create an IQ2 C++ project and use its Download Toolchain command. The generated source can also be opened from the site for inspection.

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

The brain firmware has its own watchdog: loss of browser/server heartbeat for 1.2 seconds disarms and stops motors/pumps, checked every 20 ms when the firmware scheduler runs. Each motor command is also independently bounded to 50–3000 ms at -50% to +50%; pump operation is bounded to 3000 ms. A suspended browser, connection loss or computer sleep may trigger this stop. These are software controls, not a certified safety system. Keep the robot in view and provide a physical means to stop it.

Heartbeats are forwarded on incoming WebSocket tick messages rather than a browser interval, so switching to ChatGPT does not rely on background timer frequency. A suspended browser, computer sleep, actual BLE failure, or server disconnection still triggers the watchdog. Normal duration completion leaves control enabled. `stop_all` is an emergency disarm and should not be called as cleanup after a timed command. `robot_status.recent_events` records recent command/disarm events to help distinguish an explicit emergency stop from a brain-reported watchdog/physical stop.

## Tools and readings

`robot_status`, `read_sensors`, `stop_all`, `run_motor`, `run_motors`, `set_cylinder`, `run_pump`, `brain_screen`, `brain_sound`.

Supported port types: motor, pneumatic, distance, optical, bumper, touch LED, ultrasonic sonar, legacy color, and gyro. Brain battery percentage/voltage and built-in inertial heading are included in fresh sensor reads. External gyro/inertial heading calibration is not exposed by this version. Disconnected devices are marked `installed: false`; ignore their numeric values. `pump_requested` reports the commanded pump state, not a pressure reading. AI vision and camera streams are not implemented. Motion acknowledgement means the command was accepted, not that motion completed.

The port map is stored in `robot-config.json`. Firmware embeds its configuration hash; the site refuses to arm until the running program matches. No tool exposes arbitrary code execution, program downloads, remote arming, or unbounded movement. Only one browser can own the BLE bridge.

## Development and verification

```sh
npm test
npm run build:firmware
```

The firmware check compiles all supported device classes against the installed VEX SDK and writes ignored `firmware.cpp` / `firmware.bin` artifacts for inspection. Tests exercise command bounds, local arming, port matching, stop priority, disconnect handling and acknowledgement semantics. Live robot behavior and BLE pairing require a powered IQ2 and have not been validated automatically.

Bluetooth protocol and local compiler discovery were adapted from the existing local `../iq-raw` project. The runtime source is self-contained in this directory but uses the separately installed VEX toolchain and project template. VEX SDK archives/libraries, compiler binaries and Cloudflare binaries are not redistributed in this repository. Protocol references: [VEX wireless connection guide](https://kb.vex.com/hc/en-us/articles/40017043048852-Wirelessly-Connecting-an-IQ-2nd-gen-Brain-to-VEXcode-IQ), [VEX API reference](https://api.vex.com/iq2/home/index.html).

## Start motors together

Use `run_motors` with `motors: [{port: 1, speed: 20}, {port: 12, speed: -20}]` and `duration_ms: 1000`. All motors are validated before the firmware starts any of them, in the same command handler, with one shared stop deadline. Starts occur close together; this does not provide hardware-synchronized starts or closed-loop drivetrain control. The manual control panel also has an optional second motor and speed. Reinstall the bridge after this protocol 2 update; a configuration hash prevents old firmware being armed with the new server.

Example chat request: “Use run_motors to run ports 1 and 12 together at 20 percent for 1000 milliseconds.” Negative speed reverses direction; mirrored drivetrain motors may need opposite signs.

## Temporary tunnel lifecycle

`npm start` and `npm run tunnel` are separate long-running processes. Keep both running and keep the Bluetooth page open. The tunnel launcher writes the current HTTPS origin to ignored `.tunnel-url`, which the site uses to build the private MCP endpoint. Restarting a Quick Tunnel creates a different URL; update the ChatGPT plugin connection with the new full private endpoint. Expired tunnels and computer sleep may require restarting the tunnel. Refresh the plugin after changing MCP tool definitions.

To verify the current HTTPS MCP connection without moving the robot, run `node check-remote.mjs` from this checkout while the tunnel is running. It lists tools and reads bridge status. It does not print the private endpoint key.

## Files kept local

`.bridge-secret`, `.tunnel-url`, `robot-config.json`, `node_modules/`, `tools/`, generated firmware artifacts and log files are ignored. Each checkout generates a fresh 256-bit access key at first startup. Use the site to enter your port map; `robot-config.example.json` is only an example and is never loaded automatically.
