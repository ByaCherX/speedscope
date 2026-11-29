import {Color} from '../../lib/color'
import {triangle} from '../../lib/utils'
import {Theme} from './theme'

// These colors are intentionally not exported from this file, because these
// colors are theme specific, and we want all color values to come from the
// active theme.
enum Colors {
  LIGHTER_GRAY = '#E6ECEE',
  ALT_FG = '#F3F6F7',
  ALT_FG_MUTED = '#949FA6',
  GRAY = '#8D979D',
  SLATE_HOVER = '#383F43',
  SLATE_PRIMARY = '#303538',
  SLATE_SECONDARY = '#292F32',
  SLATE_ELEVATED = '#252A2D',
  SLATE_TAB = '#32393D',
  BLUE = '#5DB3FF',
  PALE_BLUE = '#2E4D66',
  GREEN = '#7ED321',
  RED = '#FF4159',
  YELLOW = '#D8CB2A',
  LIGHT_YELLOW = '#F2E56B',
  DARK_TEXT = '#1E2326',
  APP_BLUE = '#60C3FF',
  LIB_GRAY = '#8A949A',
}

const C_0 = 0.22
const C_d = 0.08
const L_0 = 0.28
const L_d = 0.08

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

export const darkTheme: Theme = {
  fgPrimaryColor: Colors.LIGHTER_GRAY,
  fgSecondaryColor: Colors.GRAY,

  bgPrimaryColor: Colors.SLATE_PRIMARY,
  bgSecondaryColor: Colors.SLATE_SECONDARY,

  altFgPrimaryColor: Colors.ALT_FG,
  altFgSecondaryColor: Colors.ALT_FG_MUTED,

  altBgPrimaryColor: Colors.SLATE_ELEVATED,
  altBgSecondaryColor: Colors.SLATE_TAB,

  selectionPrimaryColor: Colors.BLUE,
  selectionSecondaryColor: Colors.PALE_BLUE,

  weightColor: Colors.GREEN,

  searchMatchTextColor: Colors.DARK_TEXT,
  searchMatchPrimaryColor: Colors.YELLOW,
  searchMatchSecondaryColor: Colors.LIGHT_YELLOW,

  bgHoverColor: Colors.SLATE_HOVER,
  bgElevatedColor: Colors.SLATE_ELEVATED,
  borderColor: 'rgba(255, 255, 255, 0.09)',
  guideLineColor: 'rgba(255, 255, 255, 0.11)',
  heatHighColor: Colors.RED,
  heatMediumColor: Colors.YELLOW,
  heatLowColor: Colors.GREEN,
  heatMutedColor: Colors.GRAY,
  appCodeColor: Colors.APP_BLUE,
  libraryCodeColor: Colors.LIB_GRAY,

  colorForBucket,
  colorForBucketGLSL,
}
