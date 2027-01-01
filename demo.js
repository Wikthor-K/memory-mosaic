/* The example mosaic: 24 drawn pictures, no real photos. The pictures are loaded only when someone
   looks at the example; the colours are known from the start. */
'use strict';
/* global Pipeline */

const DemoSet = (() => {
  // date, what it shows, shape, and the tile colours as pipeline.js works them out: main, vivid, average
  const PICTURES = [
    ['2019-06-14', 'Calm sea', 'wide', '#8aa0ad', '#4a636d', '#909ea2'],
    ['2019-08-02', 'Sunset over the sea', 'wide', '#7e6874', '#eda87c', '#907271'],
    ['2020-05-30', 'White blossoms in a garden', 'tall', '#334125', '#7b8d4f', '#505d3a'],
    ['2020-07-19', 'Evening light on a wall', 'tall', '#bc9d81', '#f8e0b9', '#b89a7e'],
    ['2020-12-12', 'City lights at night', 'wide', '#101422', '#9a4e34', '#312c32'],
    ['2021-04-10', 'Misty mountains', 'wide', '#cdd3ce', '#3b4b48', '#a0a9a6'],
    ['2021-06-26', 'Red flowers', 'wide', '#7c261d', '#c34734', '#873424'],
    ['2021-09-18', 'White cloth', 'tall', '#d5cec3', '#c4bdb2', '#d5cec3'],
    ['2022-07-15', 'Light in a swimming pool', 'wide', '#4ea1a6', '#5cb1b2', '#56a5a9'],
    ['2022-10-05', 'Mountains at dawn', 'wide', '#e6c6af', '#dfb49d', '#c4a494'],
    ['2022-10-23', 'Autumn leaves', 'wide', '#b28838', '#cea752', '#ac8942'],
    ['2022-12-31', 'Candlelight', 'tall', '#371b0f', '#b37a41', '#5b3923'],
    ['2023-05-27', 'Blue sea', 'wide', '#3f758d', '#6590af', '#60899e'],
    ['2023-07-08', 'Window light on a green wall', 'wide', '#869684', '#e9e3c5', '#899582'],
    ['2024-04-12', 'Pink blossom', 'tall', '#c58a95', '#c58a95', '#c99fa2'],
    ['2024-06-01', 'Mountains at night', 'wide', '#2c364b', '#42516c', '#303b52'],
    ['2024-08-17', 'Red cloth', 'wide', '#a04530', '#aa4a33', '#9e442f'],
    ['2024-09-21', 'Leaves', 'wide', '#314d2d', '#6f9357', '#3f5e37'],
    ['2025-06-21', 'Pink evening by the sea', 'wide', '#f6ccb3', '#c6919b', '#c09796'],
    ['2025-07-04', 'Lights on the water', 'wide', '#28424c', '#28424c', '#2f454d'],
    ['2025-07-26', 'Morning light', 'tall', '#f9f3e1', '#f9f3e1', '#cbc4b7'],
    ['2025-08-30', 'Golden hills', 'wide', '#eddebb', '#6b5b38', '#cec09d'],
    ['2025-09-06', 'Deep water', 'tall', '#417091', '#417091', '#477292'],
    ['2025-11-30', 'Moon over the sea', 'wide', '#1a2336', '#4b5d7d', '#323e54'],
  ];

  const colour = (hex) => {
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return { hex, rgb, lab: Pipeline.srgbToLab(...rgb) };
  };

  const photos = PICTURES.map(([date, alt, shape, main, vivid, average], i) => {
    const id = String(i + 1).padStart(2, '0'), file = `example/${id}.jpg`, [w, h] = shape === 'wide' ? [800, 600] : [600, 800];
    return { id, date, alt, caption: '', w, h, full: file, thumb: file, mem: {}, palette: { kmeans: colour(main), saturated: colour(vivid), average: colour(average) } };
  });

  return { photos };
})();
