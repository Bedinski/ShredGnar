// Every resort is data: a slope profile, a meandering centre line, a feature
// list that gets baked into the height field, and a full lighting palette.
//
// slope: [distance, degrees] key points down the run
// waves: [amplitude, wavelength, phase] summed into the centre line
// features: baked into the snow surface (see terrain.js)

const jump = (s, off, H, len, w = 4.5, deck = 9, land = 26) => ({ t: 'kicker', s, off, H, len, w, deck, land });
const drop = (s, off, H, w = 20, ramp = 46) => ({ t: 'drop', s, off, H, w, ramp });
const roll = (s, H, len, w = 40) => ({ t: 'roller', s, off: 0, H, len, w });
const mogul = (s, len, amp, wave, off = 0, w = 14) => ({ t: 'mogul', s, off, len, H: amp, wave, w });
const dome = (s, off, r, H) => ({ t: 'dome', s, off, w: r, H });
const pipe = (s, len, depth, flat) => ({ t: 'pipe', s, off: 0, len, H: depth, w: flat });
const rail = (s, off, len, kind = 'rail') => ({ t: 'rail', s, off, len, kind });

export const RESORTS = [
  {
    id: 'bluebird',
    name: 'Bluebird Basin',
    place: 'Colorado Rockies',
    grade: 'blue',
    gradeName: 'Intermediate',
    blurb: 'Fresh corduroy under a cloudless sky. Long carves, friendly kickers.',
    seed: 11,
    length: 2450,
    slope: [[0, 15], [40, 19], [260, 19], [420, 14], [640, 20], [900, 23], [1080, 15], [1300, 20], [1560, 25], [1760, 17], [2050, 22], [2300, 15], [2450, 8]],
    waves: [[46, 620, 0.3], [20, 290, 1.4]],
    width: [24, 6, 340],
    snow: { powder: 0.12, groom: 1, bump: 1.0, shoulder: 0.45, wall: 0.42, ridge: 95, peaks: 900 },
    features: [
      roll(170, 1.1, 26), roll(215, 1.2, 26),
      jump(330, 0, 1.9, 13, 5.5, 7, 22), jump(455, -8, 2.5, 14), jump(455, 8, 2.0, 13),
      rail(560, 4, 13, 'log'), roll(640, 1.6, 34),
      jump(760, 2, 3.0, 16, 5, 11, 28), drop(905, 0, 3.6, 34, 40),
      rail(1050, -5, 14, 'log'), jump(1130, 6, 2.6, 14), jump(1130, -7, 2.6, 14),
      roll(1290, 1.4, 28), roll(1330, 1.5, 28), jump(1420, 0, 3.4, 17, 6, 13, 30),
      drop(1590, 0, 4.4, 40, 44), jump(1780, -6, 2.8, 15), rail(1790, 9, 14, 'log'),
      jump(1930, 5, 3.2, 16), roll(2060, 1.8, 34), jump(2190, 0, 4.2, 19, 7, 16, 34),
    ],
    trees: { kind: 'pine', density: 1, gladeFrom: 5, snowy: 0.42, birch: 0, tint: [0x17493d, 0x2a6650] },
    light: {
      az: -52, el: 31, sun: 0xfff3e0, sunI: 1.12, amb: 0x7ba4ec, bounce: 0xa3c2f2,
      zenith: 0x1a5fc0, sky: 0x5fa8ea, horizon: 0xcfe7f8, fog: 0xb5d3ee, fogSun: 0xfdf0dc, fogDen: 0.00021,
      cloud: 0xffffff, cloudShade: 0xb4cfec, cloudAmt: 0.34, rock: 0x5a5e70, rockLit: 0x9a938f, exposure: 1.0,
    },
    weather: { snow: 0.05, wind: 0.2, sea: 0 },
    outfit: { jacket: 0xf2542d, jacket2: 0xfbf3e4, pants: 0x1f3352, glove: 0x16202f, helmet: 0xfbf3e4, lens: 0x35d0c8, scarf: 0xffc53d, boot: 0x20242e, boardA: 0x0f8b8d, boardB: 0xffd166 },
    music: { root: 57, scale: [0, 3, 5, 7, 10], bpm: 104, mood: 0 },
  },
  {
    id: 'yukimori',
    name: 'Yukimori',
    place: 'Hokkaido',
    grade: 'black',
    gradeName: 'Advanced',
    blurb: 'Bottomless powder through silent birch. Slash the pillows, mind the trunks.',
    seed: 29,
    length: 2300,
    slope: [[0, 15], [40, 20], [300, 22], [520, 19], [760, 25], [1000, 21], [1250, 26], [1500, 20], [1750, 25], [2050, 20], [2300, 8]],
    waves: [[36, 520, 2.2], [24, 250, 0.4]],
    width: [21, 7, 260],
    snow: { powder: 1, groom: 0, bump: 1.7, shoulder: 0.1, wall: 0.46, ridge: 80, peaks: 980 },
    features: [
      dome(210, -6, 7, 1.7), dome(240, 7, 8, 1.9), dome(275, -2, 7, 1.7), dome(312, 8, 8, 2.1), dome(345, -8, 9, 2.1),
      drop(430, 0, 3.4, 30, 36), jump(560, 5, 2.6, 13, 5, 6, 24), rail(660, -6, 15, 'log'),
      dome(740, 5, 8, 2.1), dome(770, -7, 9, 2.4), dome(805, 3, 8, 2.1), dome(838, -5, 8, 2.1), dome(870, 7, 9, 2.4),
      drop(985, 0, 4.6, 34, 42), jump(1120, -6, 2.9, 14, 5, 6, 26), rail(1230, 6, 15, 'log'),
      dome(1310, -4, 9, 2.4), dome(1346, 7, 9, 2.4), dome(1384, -8, 9, 2.6), dome(1420, 2, 9, 2.3),
      drop(1540, 0, 5.4, 36, 46), jump(1700, 0, 3.6, 16, 6, 8, 30),
      dome(1830, 6, 9, 2.4), dome(1866, -6, 9, 2.6), dome(1902, 4, 9, 2.4), jump(2040, 0, 3.6, 16, 6, 8, 30),
    ],
    trees: { kind: 'pine', density: 0.8, gladeFrom: -6, snowy: 0.86, birch: 0.62, tint: [0x35505c, 0x54727a] },
    light: {
      az: 38, el: 23, sun: 0xffe0d4, sunI: 1.08, snowPale: 0.4, amb: 0x86a0e2, bounce: 0xb6c4f0,
      zenith: 0x6f8fd0, sky: 0xa8bbe8, horizon: 0xf4dfe4, fog: 0xb9c8ec, fogSun: 0xe6dcf0, fogDen: 0.00046,
      cloud: 0xfff1ee, cloudShade: 0xb0aedb, cloudAmt: 0.62, rock: 0x5d5a78, rockLit: 0x968ca6, exposure: 1.02,
    },
    weather: { snow: 1, wind: 0.35, sea: 0 },
    outfit: { jacket: 0x2b2f6b, jacket2: 0xff6f91, pants: 0xd9cfe8, glove: 0xff6f91, helmet: 0x23264f, lens: 0xffa24c, scarf: 0xff4f6d, boot: 0x2a2740, boardA: 0xff5d73, boardB: 0xfff0e0 },
    music: { root: 53, scale: [0, 2, 3, 7, 9], bpm: 86, mood: 1 },
  },
  {
    id: 'colduloup',
    name: 'Col du Loup',
    place: 'French Alps',
    grade: 'double',
    gradeName: 'Expert',
    blurb: 'Steep glacier at last light, above a sea of cloud. Cliffs come fast.',
    seed: 47,
    length: 2600,
    slope: [[0, 16], [40, 24], [300, 27], [560, 22], [820, 29], [1100, 24], [1400, 31], [1650, 24], [1950, 30], [2300, 23], [2500, 14], [2600, 8]],
    waves: [[52, 760, 4.0], [22, 330, 2.4]],
    width: [30, 8, 420],
    snow: { powder: 0.5, groom: 0.25, bump: 2.0, shoulder: 0.2, wall: 0.55, ridge: 170, peaks: 1500 },
    features: [
      roll(190, 1.8, 40), drop(330, 0, 4.6, 44, 44), jump(500, -9, 3.0, 15, 6), dome(520, 10, 10, 2.8),
      drop(690, 6, 6.4, 34, 52), mogul(840, 110, 0.42, 7.5, -8, 13), jump(860, 10, 3.2, 16, 6),
      drop(1080, 0, 6.8, 46, 54), roll(1230, 2.4, 44), jump(1330, 0, 3.8, 17, 7, 10, 32),
      drop(1500, -4, 8.2, 44, 60), dome(1660, 10, 10, 2.8), dome(1700, -8, 10, 2.8), jump(1790, 0, 4.0, 18, 7, 10, 34),
      drop(1980, 0, 7.4, 50, 56), mogul(2120, 100, 0.42, 7.5, 9, 13), jump(2140, -9, 3.6, 16, 6), jump(2320, 0, 4.8, 20, 8, 14, 38),
    ],
    trees: { kind: 'pine', density: 0.16, gladeFrom: 14, snowy: 0.35, birch: 0, tint: [0x2c3c4a, 0x44566a] },
    light: {
      az: -34, el: 16.5, sun: 0xffb584, sunI: 1.36, snowPale: 0.36, amb: 0x6a68c4, bounce: 0xa07fce,
      zenith: 0x2d3f92, sky: 0x8a74c0, horizon: 0xffb98a, fog: 0xd79bb6, fogSun: 0xffc48e, fogDen: 0.00034,
      cloud: 0xffd9b8, cloudShade: 0x9a7cc0, cloudAmt: 0.42, rock: 0x4a4068, rockLit: 0xb77f78, exposure: 1.0,
    },
    weather: { snow: 0.12, wind: 0.8, sea: 1 },
    outfit: { jacket: 0xf5c542, jacket2: 0x2a2145, pants: 0x3c3160, glove: 0x1f1833, helmet: 0x2a2145, lens: 0xff6b4a, scarf: 0xe9f1ff, boot: 0x1f1833, boardA: 0x2a2145, boardB: 0xff8552 },
    music: { root: 50, scale: [0, 2, 3, 7, 8], bpm: 112, mood: 2 },
  },
  {
    id: 'revontuli',
    name: 'Revontuli Park',
    place: 'Finnish Lapland',
    grade: 'park',
    gradeName: 'Terrain park',
    blurb: 'Floodlit park laps under the aurora. Rails, booters and a halfpipe.',
    seed: 83,
    length: 2150,
    slope: [[0, 15], [40, 17], [300, 17], [600, 16], [900, 18], [1050, 15], [1380, 15], [1500, 18], [1900, 19], [2050, 13], [2150, 7]],
    waves: [[26, 800, 1.0], [8, 380, 0.2]],
    width: [26, 4, 300],
    snow: { powder: 0.08, groom: 1, bump: 1.0, shoulder: 0.5, wall: 0.4, ridge: 60, peaks: 420 },
    features: [
      rail(150, -6, 12), rail(150, 6, 12, 'box'), jump(270, 0, 2.4, 14, 6, 8, 24),
      rail(385, -8, 15), rail(385, 0, 15, 'box'), rail(385, 8, 15),
      jump(500, -7, 2.7, 15, 5), jump(500, 7, 3.3, 16, 5, 11, 28), jump(630, 0, 3.6, 17, 7, 13, 30),
      rail(760, -6, 18, 'box'), rail(760, 6, 18), jump(880, 0, 4.0, 18, 7, 15, 32),
      pipe(1030, 330, 5.4, 5.5),
      rail(1470, -7, 16), rail(1470, 7, 16, 'box'), jump(1580, 0, 3.6, 17, 7, 13, 30),
      jump(1720, 0, 4.4, 19, 8, 17, 34), rail(1840, -5, 18), rail(1840, 5, 18, 'box'), jump(1950, 0, 5.0, 21, 9, 20, 38),
    ],
    trees: { kind: 'pine', density: 0.85, gladeFrom: 6, snowy: 0.7, birch: 0.1, tint: [0x17364a, 0x27506a] },
    light: {
      az: 30, el: 34, sun: 0x9fc4ff, sunI: 0.46, amb: 0x24407e, bounce: 0x2f5a92,
      zenith: 0x050b22, sky: 0x0d2147, horizon: 0x1f4a6d, fog: 0x15304f, fogSun: 0x234d72, fogDen: 0.0007,
      cloud: 0x2b4b72, cloudShade: 0x13294a, cloudAmt: 0.2, rock: 0x1c2740, rockLit: 0x3c5474, exposure: 1.06, night: 1,
      lamp: 0xffe2b0,
    },
    weather: { snow: 0.28, wind: 0.15, sea: 0 },
    outfit: { jacket: 0x23d6a5, jacket2: 0x11183a, pants: 0x222b52, glove: 0xf45bb0, helmet: 0xf45bb0, lens: 0xfff27a, scarf: 0xf45bb0, boot: 0x11162e, boardA: 0xf45bb0, boardB: 0x7bffd4 },
    music: { root: 52, scale: [0, 3, 5, 7, 10], bpm: 124, mood: 3 },
  },
];
