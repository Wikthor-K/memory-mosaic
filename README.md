# Memory Mosaic (prototype)

Turns personal photos into a mosaic of colours. Point a phone at the mosaic, move closer to a tile, and its photo comes back.

**Try it: https://wikthor-k.github.io/memory-mosaic/**

1. Open the link on a computer and choose **See an example**.
2. Open the same link on your phone, choose **See an example**, then tap **Scan** and point the camera at the computer screen.
3. Move closer to a tile until its photo opens. Move back to return to the mosaic.

With your own photos:

1. On the phone, tap **Create mosaic**, then **Add photos**. A mosaic holds up to 40 photos; scanning needs at least 9.
2. Tap **Edit**, then **Save as picture**. Print the picture or show it on another screen.
3. Tap **Scan**.

You can make several mosaics. Scan recognises each of them.

On an iPhone, use Share → Add to Home Screen to get it as an app. Create your mosaics there, because Safari and the Home Screen app keep separate photos.

Photos stay on the device. Nothing is uploaded.

## Code

Plain HTML, CSS and JavaScript, no dependencies, no build step.

- `app.js`: start screen, creating and editing mosaics, the game in the example
- `wall.js`: the tiles, floating on the start screen or joined as a mosaic
- `library.js`: reads and stores the photos
- `pipeline.js`: tile colours, order and shape of a mosaic
- `vision.js`: finds a mosaic in the camera picture and follows it
- `scan.js`, `viewer.js`: camera view and photo view
- `demo.js`, `example/`: the example

The photos of the example are in the public domain (CC0). `example/CREDITS.md` says who took them.

The fonts are Avara and Absans, both under the SIL Open Font License; the licence texts are in `fonts/`.

The root of this repository is the deployed app. It is developed in `mem-mosaic/web/` on the dev machine.
