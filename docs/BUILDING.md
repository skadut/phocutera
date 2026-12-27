# Building Photocutera

For developers. For what the app does, see the [README](../README.md).

## Run and test

You need Windows 10 or 11, [Go](https://go.dev/dl/) 1.21 or newer and Node.js 22 or newer. Go fetches the exact version the project asks for. There is no C code to compile.

```bat
npm install
npm start
npm test
npm run pack
```

`npm start` builds the app without an installer and opens it. `npm test` covers storage, clip parts, bursts, mask maths and white balance. `npm run pack` writes the app and `photocutera-setup-<version>-amd64.exe` to `dist/windows-amd64/`. The first time, it downloads NSIS, the tool that makes the installer.

Node.js is only needed for building: npm brings the AI libraries and the browser modules. The finished app does not contain it.

Four environment variables keep test runs away from your own projects: `PHOTOCUTERA_DATA` (projects and media), `PHOTOCUTERA_MODELS` (AI models), `PHOTOCUTERA_EXPORT` (a folder that receives exports without a save dialog) and `PHOTOCUTERA_OPEN` (the project file that **Open project file** takes, without a dialog). To inspect the page, set `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` and open `edge://inspect`.

## Where things are

| Path | What it does |
|---|---|
| `main.go` | The window, made with MyGo. It shows `ui/` in WebView2, the browser engine that comes with Windows |
| `bridge.go`, `ui/native.js` | The two ends of the connection between the interface and Go |
| `store/` | Projects, media, project files, model downloads. Deletes stored originals that no project, sticker or copied layer uses |
| `mygo.json` | Name, version, icon and installer settings |
| `ui/app.js` | The interface |
| `ui/core.js` | Project model, drawing, export |
| `ui/masks.js` | Local colour masks, and how they become LightCraft masks |
| `ui/clips.js` | Parts of a split video: timing, captions, sound |
| `ui/burst.js` | Turns a photo burst into a video |
| `ui/videomatte.js` | Video background removal: making, previewing and applying the mask |
| `ui/shapes.js`, `ui/templates.js` | Shapes and templates |
| `ai.go`, `ai/vision/`, `ai/speech/` | AI models. They call `onnxruntime.dll` and `sherpa-onnx-c-api.dll` directly, each in a second copy of the program |
| `scripts/libs.mjs` | Copies those libraries from `node_modules` to `resources/` |
| `packs.json` | Model addresses, sizes and SHA-256 values |
| `ui/engine/` | The colour engine: LightCraft's pipeline on the graphics card |
| `licences/` | Third-party licences. They ship with every build |

## How video background removal stays steady

Robust Video Matting carries what it saw in earlier frames into the next one, so an edge does not jump between frames. Frames therefore go through in order, one at a time. The result is a grey video with one key frame per source frame. Export looks up the mask by the exact time of each source frame, which keeps mask and picture together at any frame rate.

## How the colour engine works

`ui/engine/` holds LightCraft's develop pipeline at commit `c383cfd`, moved into the app. It uses LightCraft's own shaders through WebGPU, and there is nothing to compile.

| File | What it does |
|---|---|
| `shaders/` | LightCraft's WGSL shaders and constants, unchanged. Only `load.wgsl` is Photocutera's own |
| `engine.js` | Starts the graphics card and runs the stages in order. Large photos go through in overlapping bands |
| `stages.js` | Noise reduction, blurs, clarity, texture, sharpening, dehaze |
| `masks.js` | Turns brushes, gradients and ranges into mask planes |
| `tone.js`, `colour.js` | Tables for tone, curves, white balance, mixer and grading |
| `grain.js` | The film grain pattern |
| `worker.js` | Keeps the engine apart from the interface and one photo loaded |

The engine was compared with LightCraft itself on the same graphics card: 74 combinations of sliders, looks and masks. No colour value was off by more than 1 of 255. Automatic white balance is worked out in the app and has its own test in `ui/edits.test.mjs`.

LightCraft's later improvements do not arrive by themselves. To take one over, compare `crates/gpu/src` and `crates/pipeline/src` with commit `c383cfd`, copy the changed shaders, and make the same change in the JavaScript files. `constants.wgsl` is what `constants()` in `crates/gpu/src/ctx.rs` generates.
