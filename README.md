# Memory Mosaic (prototype)

Turns personal photos into a mosaic of colours. Point a phone at the mosaic, move closer to a tile, and its photo comes back.

**Try it: https://wikthor-k.github.io/memory-mosaic/**

1. Open the link on a computer. It shows an example mosaic.
2. Open the same link on your phone, tap **Scan** and point the camera at the computer screen.
3. Move closer to a tile until its photo opens. Move back to return to the mosaic.

With your own photos:

1. Tap **Add photos** on the phone. A mosaic holds up to 40 photos; scanning needs at least 9.
2. Tap **Edit**, then **Save the mosaic as a picture**. Print the picture or show it on another screen.
3. Tap **Scan**.

On an iPhone, use Share → Add to Home Screen to get it as an app. Add your photos there, because Safari and the Home Screen app keep separate photos.

Photos stay on the device. Nothing is uploaded.

## Code

Plain HTML, CSS and JavaScript, no dependencies, no build step.

- `app.js`: main screen, adding photos, settings
- `library.js`: reads and stores the photos
- `pipeline.js`: tile colours, order and shape of the mosaic
- `vision.js`: finds the mosaic in the camera picture and follows it
- `scan.js`, `viewer.js`: camera view and photo view
- `demo.js`: draws the example photos

The root of this repository is the deployed app. It is developed in `mem-mosaic/web/` on the dev machine.
