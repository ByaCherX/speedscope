import {Color} from '../../lib/color'
import {triangle} from '../../lib/utils'
import {Theme} from './theme'

// These colors are intentionally not exported from this file, because these
// colors are theme specific, and we want all color values to come from the
// active theme.
enum Colors {
  WHITE = '#FFFFFF',
  OFF_WHITE = '#F4F6F8',
  HOVER_GRAY = '#EDF1F5',
  TAB_GRAY = '#E6EAEE',
  GRAY = '#6A737D',
  ALT_FG_MUTED = '#586069',
  CHARCOAL = '#24292E',
  DARK_BLUE = '#0366D6',
  PALE_DARK_BLUE = '#C8E1FF',
  GREEN = '#28A745',
  LOW_HEAT_GREEN = '#22863A',
  RED = '#D73A49',
  AMBER = '#B08800',
  YELLOW = '#FEDC62',
  ORANGE = '#FFAC02',
}

const C_0 = 0.25
const C_d = 0.2
const L_0 = 0.8
const L_d = 0.15

const colorForBucket = (t: number) => {
  const x = triangle(30.0 * t)
  const H = 360.0 * (0.9 * t)
  const C = C_0 + C_d * x
  const L = L_0 - L_d * x
  return Color.fromLumaChromaHue(L, C, H)
}
const colorForBucketGLSL = `
  vec3 colorForBucket(float t) {
    float x = triangle(30.0 * t);
    float H = 360.0 * (0.9 * t);
    float C = ${C_0.toFixed(2)} + ${C_d.toFixed(2)} * x;
    float L = ${L_0.toFixed(2)} - ${L_d.toFixed(2)} * x;
    return hcl2rgb(H, C, L);
  }
`

export const lightTheme: Theme = {
  fgPrimaryColor: Colors.CHARCOAL,
  fgSecondaryColor: Colors.GRAY,

  bgPrimaryColor: Colors.WHITE,
  bgSecondaryColor: Colors.OFF_WHITE,

  altFgPrimaryColor: Colors.CHARCOAL,
  altFgSecondaryColor: Colors.ALT_FG_MUTED,

  altBgPrimaryColor: Colors.OFF_WHITE,
  altBgSecondaryColor: Colors.TAB_GRAY,

  selectionPrimaryColor: Colors.DARK_BLUE,
  selectionSecondaryColor: Colors.PALE_DARK_BLUE,

  weightColor: Colors.GREEN,

  searchMatchTextColor: Colors.CHARCOAL,
  searchMatchPrimaryColor: Colors.ORANGE,
  searchMatchSecondaryColor: Colors.YELLOW,

  bgHoverColor: Colors.HOVER_GRAY,
  bgElevatedColor: Colors.WHITE,
  borderColor: 'rgba(27, 31, 35, 0.12)',
  guideLineColor: 'rgba(27, 31, 35, 0.12)',
  heatHighColor: Colors.RED,
  heatMediumColor: Colors.AMBER,
  heatLowColor: Colors.LOW_HEAT_GREEN,
  heatMutedColor: Colors.GRAY,
  appCodeColor: Colors.DARK_BLUE,
  libraryCodeColor: Colors.GRAY,

  colorForBucket,
  colorForBucketGLSL,
}
