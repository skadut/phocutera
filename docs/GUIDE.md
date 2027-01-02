# Photocutera guide

Every feature, all shortcuts, and what to do when something goes wrong. For a quick look at the app, see the [README](../README.md).

- [Projects and slides](#projects-and-slides)
- [Layers](#layers)
- [Frames, crop and panorama](#frames-crop-and-panorama)
- [Colour](#colour)
- [Masks](#masks)
- [Depth of field](#depth-of-field)
- [Motion blur](#motion-blur)
- [Cut things out](#cut-things-out)
- [Video](#video)
- [Captions](#captions)
- [Export](#export)
- [Shortcuts](#shortcuts)
- [Where your files are](#where-your-files-are)
- [When something goes wrong](#when-something-goes-wrong)
- [Licences](#licences)

## Projects and slides

Pick a size, type your own, or start from a template: Full frame, Print, Pair and three more. You can also drop photos on the start screen, which opens a new 1080 × 1350 project.

| Size | Pixels |
|---|---|
| Portrait, 4:5 | 1080 × 1350 |
| Portrait, 3:4 | 1080 × 1440 |
| Story, 9:16 | 1080 × 1920 |
| Square, 1:1 | 1080 × 1080 |
| Landscape, 1.91:1 | 1080 × 566 |

- The two **+** buttons at the ends of the slide strip add a slide to the left or right. A project holds up to 20.
- Drag a slide in the strip to move it to another place. Its layers and background go with it, and the other slides make room. A photo that lies across two slides goes with the slide its centre is on.
- The outlined slide in the strip follows when you scroll or drag the view to another slide, and the strip scrolls to show it.
- Duplicate or delete a slide from the same strip.
- A small play mark at the bottom right of a slide in the strip means it has a video or photo burst on it. Exported as **Video where a slide has one**, that slide becomes an MP4 and the others become images.
- With nothing selected, the right panel holds the slide's background and the project size. Pick a colour, type a hex code or use one of the eight quick colours. **Use on all slides** copies the background to every slide.
- Drag the left edge of the right panel to make it wider or narrower. Double-click the edge to go back to the normal width. With the keyboard, reach it with `Tab` and press `Left` or `Right`. Photocutera remembers the width.
- The project saves itself. **All projects** takes you back to the start screen.

### Move a project to another PC

1. Click **Save as file** at the top right, or press `Ctrl+Shift+S`, and choose a folder. You get one `.photocutera` file with the project, its settings and every original photo and video in it, so it is about as large as those files together.
2. Copy that file to the other PC and install Photocutera 0.5 or newer there.
3. On the start screen, click **Open project file** and pick it.

The opened project is separate from the file: later changes do not go back into it, so save a new file when you want to move on. If the project is on that PC already, the opened one is added as a copy and nothing is overwritten.

Photocutera opens JPEG, PNG, WebP and HEIC photos, including iPhone photos in Display P3 colour, and MP4, MOV and WebM videos. It has no RAW support.

## Layers

Add things with the buttons on the left: media, text, shapes, frames, drawing, stickers and layers. Drop files on the canvas, or paste a picture from the clipboard.

- Drag to move. A layer snaps to page borders, the slide's centre and the edges of other layers. Resizing snaps to page borders and the edges of other layers. Hold `Alt` to turn snapping off.
- Layers also snap to equal gaps, while you move or resize them. Lines with a number show which gaps match, for example the space above one photo and below another. The number is the gap in slide pixels. The arrow keys fit too: a layer stops exactly on a page border, a centre, the edge of another layer or an equal gap when a step would pass it, and the next press moves it on. For a moment after each step, the lines show every gap around the layer: the matching ones in orange, the others in grey.
- Two things do not snap: several layers moved at once, and resizing or cropping a turned layer.
- Drag a corner to resize and the handle with the arrow to turn. The angle snaps every 15 degrees; hold `Shift` to always snap.
- Hold `Shift` and click to select more than one layer.
- **Arrange** holds the exact position, size, angle, order and alignment. You can also drag the layer in the small slide there. Numbers take a comma or a point, and the up and down keys change them by 1, or by 10 with `Shift`.
- The lock at the top of the panel keeps a layer as it is until you unlock it.
- **Style** holds opacity, 16 blend modes, corners, border and shadow. Pick a border colour and the border switches on. The strip below the border choices shows how its line looks. For photos and videos, a preview at the top of the tab shows every change.
- The **Layers** panel lists everything on the canvas. Hide, lock or reorder from there.

## Frames, crop and panorama

A frame is an empty place for a photo or video. **Frames and grids** fills a slide with a grid, with sliders for the gap and margin. Select a frame, then add or drop a file into it.

Double-click a photo, or press **Crop**, to move and zoom it inside its frame. Drag the edges to crop: they snap to the other photos, the page borders and equal gaps, like resizing does. Hold `Alt` to turn that off. **Straighten** turns it by a few degrees and keeps the frame filled.

The grid button in the top bar, or the `G` key, shows the rule of thirds: two lines each way that divide the picture into nine equal tiles. Put the subject on a line, or on one of the four points where the lines cross. The grid lies over the selected photo or video, also while you crop, and over the slide when nothing is selected. It is never in the export.

**Panorama** spreads one photo across several slides.

## Colour

Select a photo and open the **Colour** tab. The controls come from LightCraft.

| Group | What is in it |
|---|---|
| Looks | Fifteen starting points, seven of them for football (Night match, Cup night, Matte mono, Derby day, Riviera, Vivid night, Warm matte), then nine cinematic ones: Blockbuster, Night city, Desert, Thriller, Film print, Romance, Deep space, Noir, Dusty sky. Below them are 83 Lightroom presets |
| White balance | Temperature and tint, or **Automatic** |
| Light | Exposure, contrast, highlights, shadows, whites, blacks |
| Colour balance | One wheel each for shadows, midtones and highlights, and one for everything |
| Colour mixer | Colour, saturation and brightness of eight colours, one by one |
| Curve | One curve for all colours, one each for red, green and blue. Click to add a point, double-click to remove one |
| Detail and effects | Texture, clarity, dehaze, sharpen, reduce noise, vignette, grain, blur |

A look sets the sliders, so you can change any of them afterwards. **Before** shows the photo without colour changes until you click it again or change something. **Copy** and **Paste** move the colour from one photo to another.

### Lightroom presets

83 presets come with the app, in alphabetical order. They are from Adobe's free preset packs and from LightroomLook ([sources](../README.md#presets)).

**My presets**, below them, holds your own presets for all your projects.

- **Import .xmp files** reads Lightroom presets, several at once. You can also drop them on the canvas. Light, colour, mixer, colour grading, curves, detail and effects come along, and black and white too. Camera profiles, camera calibration and masks do not, and neither does a white balance that was set for one camera file. After the import, a list shows which presets this concerns.
- **Save as preset** keeps the colours of the selected photo. With **Also save a Lightroom file** you get an `.xmp` that Lightroom can import. Masks and blur are not part of it.
- The cross on a preset removes it. Photos that use it keep their colours.

For videos the tab has the basic controls only.

## Masks

A mask changes the colour of one part of a photo. Open the **Masks** tab and add one:

| Mask | How it works |
|---|---|
| Brush | Paint on the photo. Set size and feather, and switch to **Erase** to correct it |
| Linear gradient | Full effect at the solid line, none at the dashed one. Drag either line, or drag the photo to move both |
| Radial gradient | An oval. Drag the edge to resize, drag inside to move. Sliders set angle and feather |
| Brightness range | Selects by brightness. Set the darkest and brightest value, and how soft the change is |
| Colour range | Click a colour in the photo, up to five of them, and set the range |

The mask shows in red until you change a slider. Tick **Show the mask in red** to see it again. **Follow edges** pulls it onto the outlines in the photo, **Invert** swaps inside and outside, and **Amount** weakens the whole effect.

A photo can have several masks. Turn one off to compare. Masks work on photos, not on videos.

## Depth of field

Select a photo, open the **Style** tab and turn on **Depth of field**. The app finds the subject and blurs what is behind it. The first time, it downloads the background and object tools (about 260 MB), unless you already have them.

**Choose what stays sharp** lets you pick the subject yourself. Click a person or thing in the photo. Click another one to keep both sharp, or click a sharp one again to blur it. Then press **Done**. This needs its own download of about 45 MB, once.

| Slider | What it does |
|---|---|
| Blur | How soft the background gets |
| Sharp ground | How far the ground stays sharp around the subject. At 0 everything behind the subject is equally soft |
| Ground line | How far down the photo the sharp ground is. It starts at the subject's feet. Move it when the photo has two subjects at different distances |

- The whole background gets the same blur. The app cannot tell a near wall from a far one.
- It works on photos, not on videos, and not on a photo whose background is removed.
- To blur the whole photo instead, use **Blur** in the **Colour** tab.

## Motion blur

Select a photo or video, open the **Style** tab and turn on **Motion blur**. It looks as if the camera moved while taking the shot.

| Control | What it does |
|---|---|
| Spin | Streaks run in circles, as if the camera turned |
| Zoom | Streaks run away from the centre, as if the camera moved forward |
| Amount | How long the streaks are |
| Sharp centre | How large the area around the centre is that stays sharp |
| Centre across, Centre down | Where the centre is. You can also drag the circle on the canvas |

Together with **Depth of field**, the motion blur covers the sharp subject too. Put the centre on the subject to keep it clear.

## Cut things out

Open the **Retouch** tab for a photo.

- **Remove background** finds the subject. **Bring back the full photo** undoes it at any time.
- **Remove object**: paint over it and press **Remove**. Small areas give the best result.
- **Split into subject and background** makes two layers, so text can go between them.
- **Cut out by hand**: draw around what you want to keep.
- **Erase and restore** corrects the edge with a brush.
- **Save as sticker** keeps a cut-out for other projects. Find it under **Stickers**.

The photo file itself never changes. Cut-outs are stored as a separate mask.

## Video

Select a video and open the **Video** tab.

- Click the round button on a paused video to play it. While it plays, move the mouse over the video and the button comes back to pause it. You can also use the small picture of the video at the top of the right panel, or press `Space`. Each video plays and pauses on its own. `Space` works on the selected video, or on all videos when none is selected. The play button next to the slides starts or pauses all videos and bursts together. The slider beside it moves through the selected video, or the videos of the slide you are on. Exported slides always start all their videos together. The app remembers your choice: if you left it playing, videos also play when you open a project. Bursts play by themselves until you pause.
- **Split at the playhead** cuts a part in two where playback stands.
- Each part has a start, an end and a speed. **Earlier** and **Later** change the order. **Delete** removes a part; the file stays whole.
- **Speed** plays a part at 75, 50 or 25 percent. The sound slows down with it. Slow motion repeats the frames that are there, so video filmed at 60 or 120 frames per second looks smoothest.
- **Mute** turns the sound off.
- **Remove background** keeps people and removes the rest, for the parts of the clip you use. If you later move a part's start or end outside what was processed, the tab says so and offers **Process again**.

Processing goes through the clip frame by frame and can take longer than the clip lasts. You can cancel it; the video stays as it was.

### Turn a photo burst into a video

1. Put one photo of the burst on a slide and click it.
2. In the **Arrange** tab, press **Make burst into video** and pick the other photos.
3. Set how many photos play per second and how often the burst repeats. The preview shows it at that speed.
4. Press **Make video**.

The video takes the photo's place, with the same crop, frame and colours. From there it is a normal clip: trim it, put text over it, and export the slide as video. In the **Video** tab, **Photos per second** makes the burst faster or slower at any time, from 2 to 30. A burst also has the **Colour** tab, with the same looks and sliders as a photo. Every photo in it gets the same change.

Photos play in the order of their file names, which is how cameras number a burst. If the photo on the slide does not belong to the burst, untick **Include the photo already on the slide**. `Ctrl+Z` brings the photo back.

## Captions

Under **Captions** in the Video tab, choose the spoken language or leave it on **Detect**, then press **Create from speech**. The first use downloads the speech model.

Correct the text and the times of each line, or add lines yourself. Captions follow their part when you move, trim or slow it. **Save SRT** writes a subtitle file. Always read the result before you publish it.

## Export

Press **Export** or `Ctrl+E`.

| Where it goes | What you get |
|---|---|
| Any use | The slide size you choose. **Full quality** raises it until no photo is reduced |
| Instagram post | 1080 pixels wide, at the slide's own shape when Instagram accepts it, otherwise 1080 × 1350 |
| Instagram story | 1080 × 1920 |

When the slide has a different shape than the target, **Around the slide** decides what fills the rest: a blurred copy of the slide, the slide's colour, or nothing because the slide is cropped to fill. **Previous** and **Next** show each slide as it will be posted.

- **Images** saves one PNG or JPEG per slide. PNG can keep a transparent background.
- **Video where a slide has one** saves MP4 for slides with video and images for the others.
- **Scrolling video** films the whole carousel as one moving shot.

Photocutera does not post for you, and Instagram may compress the files again.

## Shortcuts

| Key | What it does |
|---|---|
| `Space` | Play or pause the selected video, or all videos. Hold it and drag to move around |
| `Ctrl` + wheel | Zoom. The top bar has buttons for it too; click the percentage to go back to 60% |
| Pinch on the touchpad | Zoom all slides in or out, around the pointer. Two fingers move the canvas |
| Scroll on the zoom buttons | Zoom with two fingers or the wheel |
| `Ctrl+0` | Fit to window |
| `G` | Show or hide the rule of thirds grid |
| `Left`, `Right` | Previous or next slide when nothing is selected |
| `Ctrl+Left`, `Ctrl+Right` | Move the slide you reached with `Tab` in the slide strip |
| Arrow keys | Move the selected layer by 1 pixel, or 10 with `Shift`. It stops on edges, centres and equal gaps |
| `Ctrl+Z` | Undo |
| `Ctrl+Y` or `Ctrl+Shift+Z` | Redo |
| `Ctrl+C`, `Ctrl+V` | Copy and paste layers |
| `Ctrl+D` | Duplicate |
| `Ctrl+A` | Select all unlocked layers |
| `[` and `]` | Move a layer down or up |
| `Delete` | Delete the layer, or the mask you are editing |
| `Enter` | Finish cropping, erasing or drawing |
| `Esc` | Leave the current tool, or clear the selection |
| `Ctrl+S` | Save now |
| `Ctrl+Shift+S` | Save the project as a file |
| `Ctrl+E` | Export |

## Where your files are

Imported files are copied byte for byte into Photocutera's data folder, `%APPDATA%\Photocutera`. Your own files are never touched. When no project uses a copy any more, Photocutera deletes it the next time you are on the start screen.

AI models go into the same place after the first download, so everything works offline from then on. Errors are written to `logs\errors.log` there.

## When something goes wrong

### Report a problem

1. Go to the start screen and click **Report a problem**. It shows every error Photocutera wrote down, with the version, your graphics card and what was open at the time.
2. Read it through, then click **Report on GitHub**. It copies the log and opens a new issue in your browser. You need a GitHub account, and everyone can read the issue.
3. Write what you were doing when it went wrong, press `Ctrl+V` under the last line to add the log, and submit the issue.

Without a GitHub account, click **Save as file** and send that file to whoever gave you Photocutera.

Photocutera sends nothing itself. The log holds no pictures, and the names of your projects, layers, files and folders are replaced with words such as `[name]`. An unusual name can slip through, so read the log before you share it.

If the app does not start, send `%APPDATA%\Photocutera\logs\errors.log`. The file next to it, `crash.log`, is not cleaned and can hold folder names.

### Common questions

**A tool asks to download something.** That is the AI model for that tool. It happens once.

**The app says the colour tools need a graphics card that supports WebGPU.** Update the graphics driver and start Photocutera again. Everything except the colour tools and masks keeps working.

**A video does not open or stays black.** iPhone videos in HEVC need support from your graphics hardware. Convert the video to H.264 MP4 and import it again.

**The background of a video is patchy.** The model only knows people. A crowd far behind them, and things held at arm's length, are the usual trouble. A clip with the person closer to the camera works better.

**Slow motion looks jerky.** The video was probably filmed at 24 or 30 frames per second. Use 75 percent, or film at 60 or 120.

**The export window says photos will be reduced.** The size you chose is smaller than the photo. Choose **Full quality**, or export that photo alone from the Retouch tab.

**The colours look different on Instagram.** When a slide has a Display P3 photo, such as one from an iPhone, Photocutera keeps those colours in the export. Instagram converts and compresses what you upload.

## Licences

Every open-source part and AI model is listed in [licences/Read me.txt](../licences/Read%20me.txt). Two need attention before you share the app: the video background model is GPL 3.0, and the photos the object removal model learned from have non-commercial terms.
