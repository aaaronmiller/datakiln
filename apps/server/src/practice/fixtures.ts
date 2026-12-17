/** Original fixture videos for the practice video site. None of this text comes from a real video. */
export interface PracticeVideo {
  id: string;
  title: string;
  channel: string;
  description: string;
  /** Seconds from the start, and the words spoken. */
  segments: [number, string][];
  /** This video's page uses the newer transcript markup, so only a later selector alternative matches. */
  layout?: 'modern';
  /** This video's page opens with a cookie notice. */
  consent?: boolean;
}

const kiln: PracticeVideo = {
  id: 'kiln0000001',
  title: 'How a Kiln Reaches Temperature',
  channel: 'Practice Pottery',
  description: 'A walk through one firing, from a cold kiln to the peak and back down. Recorded for the DataKiln practice site.',
  segments: [
    [0, 'Welcome back to the studio. Today we follow a single firing from a cold kiln to the peak.'],
    [6, 'A kiln is an insulated box, and firing is the slow work of moving heat into clay.'],
    [12, 'Potters do not measure a firing by temperature alone. They measure heatwork.'],
    [18, 'Heatwork is temperature multiplied by time, and it decides how far the clay matures.'],
    [25, 'The first stage is water smoking. Below the boiling point the last free water leaves the clay.'],
    [32, 'Rush this stage and the water turns to steam inside the wall of the pot, and the pot cracks.'],
    [39, 'Around five hundred and seventy three degrees quartz changes its crystal form and expands.'],
    [46, 'We slow the kiln through quartz inversion so the pot expands evenly.'],
    [52, 'Above red heat the clay begins to sinter. Particles fuse where they touch.'],
    [58, 'Pyrometric cones sit on the shelf and bend when the heatwork is right.'],
    [64, 'A cone is a small pyramid of glaze material made to soften at a known point.'],
    [70, 'When cone six bends to touch the shelf, a stoneware glaze has melted and sealed.'],
    [77, 'The glaze is a thin layer of glass. Silica forms the glass, alumina stiffens it, and flux melts it.'],
    [85, 'At the peak we hold the temperature for ten minutes so the glaze can heal its bubbles.'],
    [92, 'Cooling matters as much as heating. A slow cool grows crystals and gives a matte surface.'],
    [99, 'A fast cool freezes the glass and leaves the glaze glossy.'],
    [105, 'We never open the kiln above two hundred degrees, because cold air shocks the ware.'],
    [112, 'Tomorrow we unload, and we will see whether the heatwork matched the plan.'],
  ],
};

const glaze: PracticeVideo = {
  id: 'glaze000002',
  title: 'Why Glazes Craze and How to Stop It',
  channel: 'Practice Pottery',
  description: 'Crazing is a fit problem between glaze and clay. This practice video explains the cause and three fixes.',
  segments: [
    [0, 'Crazing is the network of fine cracks you sometimes see in a fired glaze.'],
    [6, 'It happens when the glaze shrinks more than the clay body as the kiln cools.'],
    [12, 'The glaze is stretched over the pot like a skin that is too small, and it cracks.'],
    [19, 'The measure behind this is thermal expansion. Every material shrinks by its own amount.'],
    [26, 'Sodium and potassium raise the expansion of a glaze. They are the usual cause of crazing.'],
    [33, 'The first fix is to add silica to the glaze. Silica lowers expansion.'],
    [39, 'The second fix is to replace some sodium flux with boron or magnesium.'],
    [46, 'The third fix is on the clay side. More silica in the body raises its shrinkage to match.'],
    [53, 'Crazing can appear months later when the fired clay absorbs moisture and swells.'],
    [60, 'So a crazing test includes a soak in hot water followed by a plunge into ice water.'],
    [67, 'If the glaze survives three cycles without cracking, the fit is good.'],
    [73, 'On functional ware, crazing weakens the pot and gives bacteria a place to live.'],
    [80, 'On decorative ware it can be a choice, and potters call it crackle.'],
  ],
};

const wedge: PracticeVideo = {
  id: 'wedge000003',
  title: 'Wedging Clay Without Trapping Air',
  channel: 'Practice Pottery',
  description: 'Two ways to wedge clay, and how to tell when it is ready. This practice page uses the newer transcript markup and opens with a cookie notice.',
  layout: 'modern',
  consent: true,
  segments: [
    [0, 'Before clay goes on the wheel it has to be wedged.'],
    [5, 'Wedging evens out the moisture and lines up the clay particles.'],
    [11, 'It also pushes out pockets of air that would throw the pot off centre.'],
    [17, 'The first method is the ram\u2019s head. Push down and away, then roll the clay back toward you.'],
    [25, 'Keep the pressure even and let the clay fold onto itself without closing over a gap.'],
    [32, 'The second method is spiral wedging, which suits larger amounts.'],
    [38, 'One hand turns the clay a little with each push, so the fold travels around in a spiral.'],
    [45, 'Thirty to fifty turns is usually enough for a kilogram of clay.'],
    [51, 'Cut the lump with a wire to check. A smooth face with no holes means it is ready.'],
    [58, 'If you see holes, wedge again. Slamming the halves together only traps more air.'],
  ],
};

export const VIDEOS: Record<string, PracticeVideo> = { [kiln.id]: kiln, [glaze.id]: glaze, [wedge.id]: wedge };
export const DEFAULT_VIDEO = kiln;

export function videoFor(id: string | null): PracticeVideo {
  return (id && VIDEOS[id]) || DEFAULT_VIDEO;
}

export const stamp = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** The transcript as a reader would copy it: one line per segment, without time stamps. */
export const transcriptText = (video: PracticeVideo): string => video.segments.map(([, text]) => text).join('\n');
