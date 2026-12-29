# Photo and video editor: tech spec

Dec 24, 2026 · @amerta

## Summary

Photocutera is a personal photo and video collage editor for Windows, with LightCraft’s colour engine built in. Alpha 0.1.0 exists and covers the features below. Everything runs on the PC, and originals are never compressed.

- **Quality rule:** imported files are stored byte for byte. PNG export is lossless and keeps full photo resolution.
- **Colour:** light, white balance, colour balance wheels, colour mixer, curves and effects come from [LightCraft](https://github.com/storytold/lightcraft) (MIT or Apache 2.0).
- **AI tools:** background removal, object removal, subject splitting and speech captions run offline after a one-time download.
- **iPhone:** no Mac is available, so there is no native iPhone app. The editor is written so the same code can later open in Safari on the iPhone 17 Pro Max.

## Reference apps

SCRL supplies the canvas model, Canva the caption idea and LightCraft the colour engine. The layout and artwork of Photocutera are its own.

| Capability | SCRL | Canva | Photocutera alpha |
| --- | --- | --- | --- |
| Carousel canvas, frames, shapes, blending | Yes | Partly | Yes |
| Remove background | Yes, paid | [Paid plans](https://www.canva.cn/en/help/background-remover-cn/) | Photos |
| Remove object | Yes | [Magic Eraser](https://www.canva.com/sem/ai-content-creation/) | Photos |
| Split into layers | Yes, several layers | Not checked | Subject and background |
| AI Expand and AI Edit | Yes | Not checked | No |
| Video in a collage | [Yes, paid](https://apps.apple.com/ca/app/id1289057196?l=en-ca) | Yes | Yes |
| Captions from speech | Not seen | [Yes](https://www.canva.com/video-editor/) | Yes, offline |
| Colour balance wheels, mixer, curves | Not seen | Not checked | Yes, LightCraft |

SCRL entries come from screenshots of the app taken on 24 December 2026 and its store listing.

## Scope

| Area | In alpha 0.1.0 | Next |
| --- | --- | --- |
| Project | 4:5, 3:4, 9:16, 1:1, 1.91:1 and custom; up to 20 slides; add left or right, duplicate, delete | Done in 0.2: templates |
| Layers | Photo, video, text, shape, frame, grid, drawing, sticker; lock, hide, order, align, snap | Grouping |
| Style | Opacity, 16 blend modes, corners, border, shadow, depth of field | Gradient fills |
| Crop | Seven ratios, free crop, zoom, straighten, flip, panorama across slides | Perspective |
| Colour | Twenty-one looks, 83 Lightroom presets, white balance, light, balance wheels, 8-band mixer, curves, detail, effects | RAW (local masks: done in 0.3) |
| Retouch | Remove background, remove object, split, hand cut-out, erase and restore | Done in 0.3: video background removal |
| Video | Photo bursts as video, trim, mute, basic colour, captions, SRT, MP4 and scrolling video export | Transitions, fast motion (split and slow motion: done in 0.3) |

Photos open as JPEG, PNG, WebP or HEIC, including iPhone Display P3 colour. Videos open as MP4, MOV or WebM; HEVC playback depends on the PC’s graphics hardware.

Not planned: accounts, cloud storage, analytics, direct posting to social networks, and generative AI Expand or AI Edit.

## Architecture

The desktop app is a Go program made with [MyGo](https://github.com/egoist/mygo). It shows a web-based editor in WebView2, the browser engine that is part of Windows. Colour, vision and speech each run apart from the interface.

*Diagram: The editor stays responsive because heavy work runs in separate engines (Photocutera architecture: editor, three engines, local storage)*

Photocutera editor (one codebase for Windows and, later, iPhone) · Slides, layers, crop, text, shapes, blending, undo, video export · Stores edits as instructions, never as changed photos\
pixels and settings\
photo in, mask out\
audio in, text out\
Colour engine · LightCraft’s shaders through WebGPU · 32-bit float processing · Background worker\
Vision engine · ISNet: background removal · LaMa: object removal · GPU first, CPU as fallback\
Speech engine · Whisper base: captions · Silero: finds the speech · Separate process, CPU\
Storage on this PC · Original files byte for byte, named by SHA-256 · Projects, masks and stickers as separate files

If an AI engine runs out of memory, it stops on its own and the project stays open.

### Why this stack

The earlier plan used Flutter with a custom Rust renderer. It needed a hand-written graphics bridge on iPhone, which is impractical to debug without a Mac. A web-based editor runs on Windows now and can open on the iPhone later without Apple’s build tools.

The app itself is a 16 MB program plus about 70 MB of AI libraries, and the installer is 28 MB. Photo colour needs a graphics card that supports WebGPU.

### iPhone without a Mac

The planned route is a web app saved to the Home Screen. It needs a touch layout, and the AI tools need testing within Safari’s memory limits. The colour engine is plain JavaScript and WebGPU shaders. Safari supports WebGPU from iOS 26, but nobody has run the engine there yet.

## Feature design

Every edit is stored as an instruction and applied when drawing. Photo files are never modified.

### No quality loss

1. **Import** copies the file byte for byte and names it by its SHA-256.
2. **Editing** shows a screen copy of up to 3,000 px, so large photos stay quick to move.
3. **Export** decodes the original again and raises the slide resolution until no photo is reduced.
4. **PNG** is lossless. JPEG at quality 100 is offered, but it is not exact.
5. **Limit:** one slide can hold about 100 megapixels. Above that the export window says so, and a photo can still be saved alone at full size.

Colour edits, rotation and resizing change pixels by design. Video is re-encoded once at a high bitrate. Instagram and similar services compress uploads again, which no editor can prevent.

### Colour with LightCraft

Photocutera runs LightCraft’s own develop shaders on the graphics card, with the same settings LightCraft uses. The work happens in 32-bit float and returns 8-bit Display P3. A photo without colour edits skips the engine entirely.

| Panel | Controls |
| --- | --- |
| White balance | Temperature, tint, automatic |
| Light | Exposure, contrast, highlights, shadows, whites, blacks |
| Colour balance | Wheels for shadows, midtones, highlights and everything; balance, blending |
| Colour | Vibrance, saturation, black and white, 8-band mixer |
| Curve | All, red, green, blue |
| Detail and effects | Texture, clarity, dehaze, sharpen, noise, vignette, grain |

Video uses three simple controls instead, because this engine is built for single pictures.

### Background and object removal

Background removal uses ISNet and stores a separate mask, which the eraser can refine. Object removal uses LaMa and replaces only the painted pixels. It works best when the whole object is painted and the area is small; painting half an object leaves a smear.

Both models have open licenses. The [LaMa file](https://github.com/opencv/opencv_zoo/tree/main/models/inpainting_lama) was trained on photos with non-commercial terms, which matters only if the app is ever sold.

### Captions

Silero finds the speech, Whisper base transcribes it, and lines are kept to 32 characters. Text and timing can be corrected, and captions export into the video or as SRT. Line timing is estimated from text length, so long sentences may need adjusting.

## Performance

The colour times are from a laptop with an Intel Core Ultra 7 265U and its built-in graphics. The other times were measured on a two-core cloud machine without a graphics card.

| Action | Measured |
| --- | --- |
| Open a 48 MP JPEG | 0.4 s |
| Colour preview while a slider moves | 0.03 s |
| Colour at full size, 24 MP | 4 s |
| Colour at full size, 48 MP | 9 s |
| Remove a background | 4 s |
| Remove an object | 15 to 18 s |
| Captions for 6.6 s of speech | 1.5 s |

Full-size colour only happens on export. Photos above 12 megapixels go through the graphics card in overlapping bands.

## Project files, privacy and security

Projects save automatically in the Windows user profile, under `%APPDATA%\Photocutera`. **Save as file** writes a `.photocutera` file: a ZIP with `project.json`, `thumb.png` and the originals under `media/`. Opening one checks every name, size and SHA-256 first.

```text
Photocutera/
  projects/       one JSON file and thumbnail per project
  media/          originals and masks, named by SHA-256
  models/         AI models, downloaded on first use
  stickers.json   saved stickers
```

- **Offline:** the only network use is the AI model download, which the user starts.
- **Models:** fixed addresses, each checked against a fixed SHA-256 before use.
- **Interface isolation:** the editor window is sandboxed and has no direct file access. File and AI requests are checked by the main process.
- **Not encrypted:** projects are plain files in this version.
- **Location data:** stored originals keep their GPS metadata. Rendered exports do not include it, but exporting an unedited photo returns the original file, metadata included.
- **Unused media:** deleting a project does not yet delete its photos from the media folder.

## Delivery plan

The alpha comes first, then fixes from daily use, then the iPhone.

| Stage | What it covers | Done when |
| --- | --- | --- |
| Alpha 0.1 | The features listed under Scope | Runs on the laptop with real photos and videos |
| Alpha 0.2 | Multi-core export, templates, media clean-up, fixes from use | One week of use without data loss |
| Beta | Video background removal, clip splitting, local colour masks | A 60 s clip exports without edge flicker |
| iPhone | Touch layout and Home Screen web app | A project can be edited in Safari on the iPhone 17 Pro Max |

### Main risks

| Risk | Effect | Response |
| --- | --- | --- |
| The Windows build has not been run on Windows yet | It may fail to start, or the AI tools may not load | First check on the laptop; the same code passed its tests on Linux |
| No graphics driver support for the vision models | Slower AI tools | Falls back to the processor automatically |
| iPhone HEVC video does not play on the PC | Clip cannot be added | Record in Most Compatible mode, or convert to H.264 |
| LightCraft changes quickly | An update may shift colours | The engine version is fixed inside the app |

### Open decisions

- [x] Personal use or public release? This decides whether the GPL video model is acceptable.
- [x] Which laptop GPU and memory, and which iPhone model? These set the real targets.
- [x] Is a Mac available, even occasionally, for debugging?
- [x] Is iOS 17 acceptable as the minimum version?

Settled on 24 December 2026: personal use only, iPhone 17 Pro Max, no Mac, and Windows as the first platform. The laptop’s graphics card and memory are still unknown.
