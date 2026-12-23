# WalkTheWorld — Google 3D Maps First-Person Explorer

Walk around the real world in **Google Photorealistic 3D Maps** at true **180 cm human scale** — playable on both **computer** and **phone**.

## Features
- **Google Photorealistic 3D Tiles** powered by CesiumJS (`Map Tiles API` key or Cesium Ion token).
- **Instant 180 cm Demo Plaza** (no API key needed to test scale, stairs, doorways, cars, and controls immediately).
- **Authentic 180 cm Scale & Biomechanics**:
  - Standing height: **180 cm** (`168 cm` eye level)
  - Crouching eye level: **105 cm**
  - Walking (`10 km/h`), running (`20 km/h`), jump (`9.81 m/s²` gravity), subtle stride head-bob, and step counter
  - Toggle **1st-Person** and **3rd-Person** (`V` / `1P` button) with an animated 180 cm human avatar
  - Ground clamping & smooth wall-sliding on 3D buildings, plus optional **Fly / Drone** mode (`F`)
- **Desktop + Mobile Controls**:
  - **PC**: Click to lock mouse + `WASD` / Arrows, `Shift` run, `Space` jump, `C` crouch, `V` 1P/3P, `F` fly, `G` ground snap, `M` teleport map
  - **Phone**: Multi-touch virtual joystick (left), drag-to-look (right), Jump / Crouch / Run / Ground buttons, and optional **Gyroscope Look**
- **Global Teleport**: 10 curated street-level landmarks, address/city search, direct `lat, lng` coordinates, and GPS teleport.

## How to Run Locally (No Node.js Required)
1. Double-click **`start.bat`** (or run `powershell -ExecutionPolicy Bypass -File serve.ps1`).
2. Open **`http://localhost:8080`** on your computer.
3. **To play on your phone**:
   - **Same Wi-Fi**: Open the `http://<your-PC-IP>:8080` URL printed in the terminal on your phone's browser (if Windows Firewall prompts, allow Private network access).
   - **Anywhere (HTTPS, enables GPS & iOS Gyroscope)**: Drag this folder onto [Netlify Drop](https://app.netlify.com/drop) or host on GitHub Pages / Cloudflare Pages — it is 100% static with zero build step.

## Connecting Google 3D Maps
1. Go to [Google Cloud Console → Maps Platform](https://console.cloud.google.com/google/maps-apis/overview).
2. Enable the **Map Tiles API** (and optionally **Geocoding API** for address search).
3. Create an API key under **Credentials** and paste it into the app's welcome screen (or click ⚙️ anytime).
   - You can also connect via a free **Cesium Ion Access Token** in the second tab.
