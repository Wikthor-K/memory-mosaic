/* The example mosaic: 24 photos in the public domain, chosen for their joyful colours. Who took them is in
   example/CREDITS.md. The colours are known from the start; a photo is loaded when someone wants to see it. */
'use strict';
/* global Pipeline */

const DemoSet = (() => {
  // What it shows, width and height, the colour of its tile, which is one of the main colours of the
  // photo, and the part to show in the small square of a tile.
  // In this order neighbouring tiles contrast, in a mosaic 4 tiles wide (phone) as well as 6 (laptop).
  const PICTURES = [
    ['pink car', 1200, 801, '#e68177'],
    ['jellyfish', 1200, 800, '#887dfa'],
    ['tangerines', 1200, 846, '#f39824'],
    ['giraffe', 1200, 800, '#7a9fcc', '50% 30%'],
    ['polka dot balloons', 1031, 1200, '#c5cc41', '52% 26%'],
    ['pink balloon', 800, 1200, '#f182ac', '60% 20%'],
    ['lake', 1200, 800, '#3bb9bd', '50% 100%'],
    ['strawberry', 1200, 800, '#d43c3d'],
    ['pineapples in the pool', 1200, 800, '#88d7e2', '44% 80%'],
    ['flamingo', 928, 1200, '#ca3912', '80% 14%'],
    ['peacock', 1200, 800, '#1338a4', '46% 40%'],
    ['ducklings', 1200, 800, '#d4a34a', '78% 50%'],
    ['beetle', 1200, 675, '#6d2a92', '54% 50%'],
    ['sunflower', 1200, 797, '#f8cf36', '22% 50%'],
    ['dahlias', 1200, 800, '#db52b2'],
    ['ice cream', 1200, 801, '#317744', '52% 50%'],
    ['raspberries', 1200, 800, '#de4861'],
    ['Ferris wheel', 1200, 800, '#36a4d1', '88% 50%'],
    ['pumpkins', 1200, 800, '#d65609'],
    ['iguana', 1200, 800, '#0275bd', '62% 40%'],
    ['guinea pigs', 1200, 800, '#faa973', '50% 90%'],
    ['hummingbird', 1200, 799, '#7d66bd', '66% 60%'],
    ['chameleon', 1200, 800, '#5fc33b', '54% 40%'],
    ['silver pineapple', 828, 1200, '#e0a4b5', '60% 40%'],
  ];

  // The order in which the app asks for them ("Find the sunflower"): first an easy one, then surprises.
  const ASK = ['sunflower', 'jellyfish', 'flamingo', 'guinea pigs', 'chameleon', 'giraffe', 'ducklings', 'strawberry', 'ice cream', 'iguana', 'pink balloon', 'peacock'];

  const photos = PICTURES.map(([name, w, h, hex, focus], i) => {
    const id = String(i + 1).padStart(2, '0'), rgb = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
    const colour = { hex, rgb, lab: Pipeline.srgbToLab(...rgb) };
    return {
      id, name, w, h, focus, date: '', caption: name[0].toUpperCase() + name.slice(1),
      full: `example/${id}.webp`, thumb: `example/small/${id}.webp`, mem: {}, palette: { kmeans: colour, saturated: colour, average: colour },
    };
  });

  return { photos, ask: ASK.map((name) => photos.find((p) => p.name === name)) };
})();
