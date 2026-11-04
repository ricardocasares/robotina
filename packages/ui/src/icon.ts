import { type Html, inertHtml as ih } from 'foldkit/html'

/**
 * The glyphs the components need, inlined from Lucide (ISC licence,
 * https://lucide.dev). Every icon takes a class string for its size and colour
 * and renders a 24-unit stroked SVG hidden from assistive technology; a visible
 * label belongs on the element the icon decorates.
 *
 * Components size nested icons themselves through `[&_svg:not([class*='size-'])]`,
 * so pass `''` as the class name when a component should pick the size.
 */

const lucide = (className: string, children: ReadonlyArray<Html>): Html =>
  ih.svg(
    [
      ih.AriaHidden(true),
      ih.Class(className),
      ih.Xmlns('http://www.w3.org/2000/svg'),
      ih.ViewBox('0 0 24 24'),
      ih.Fill('none'),
      ih.Stroke('currentColor'),
      ih.StrokeWidth('2'),
      ih.StrokeLinecap('round'),
      ih.StrokeLinejoin('round'),
    ],
    children,
  )

const path = (d: string): Html => ih.path([ih.D(d)])

const circle = (cx: string, cy: string, r: string): Html =>
  ih.circle([ih.Cx(cx), ih.Cy(cy), ih.R(r)])

const rect = (
  x: string,
  y: string,
  width: string,
  height: string,
  rx: string,
): Html =>
  ih.rect([ih.Width(width), ih.Height(height), ih.X(x), ih.Y(y), ih.Rx(rx)])

const DEFAULT_CLASS_NAME = 'size-4'

export const check = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('M20 6 9 17l-5-5')])

export const minus = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('M5 12h14')])

export const x = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('M18 6 6 18'), path('m6 6 12 12')])

export const chevronDown = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('m6 9 6 6 6-6')])

export const chevronUp = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('m18 15-6-6-6 6')])

export const chevronLeft = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('m15 18-6-6 6-6')])

export const chevronRight = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('m9 18 6-6-6-6')])

export const chevronsUpDown = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('m7 15 5 5 5-5'), path('m7 9 5-5 5 5')])

export const circleDot = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [circle('12', '12', '10'), circle('12', '12', '1')])

export const ellipsis = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    circle('12', '12', '1'),
    circle('19', '12', '1'),
    circle('5', '12', '1'),
  ])

export const search = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [circle('11', '11', '8'), path('m21 21-4.3-4.3')])

export const loaderCircle = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('M21 12a9 9 0 1 1-6.219-8.56')])

export const calendar = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M8 2v4'),
    path('M16 2v4'),
    rect('3', '4', '18', '18', '2'),
    path('M3 10h18'),
  ])

export const info = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    circle('12', '12', '10'),
    path('M12 16v-4'),
    path('M12 8h.01'),
  ])

export const circleCheck = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [circle('12', '12', '10'), path('m9 12 2 2 4-4')])

export const triangleAlert = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3',
    ),
    path('M12 9v4'),
    path('M12 17h.01'),
  ])

export const upload = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M12 3v12'),
    path('m17 8-5-5-5 5'),
    path('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'),
  ])

export const gripVertical = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    circle('9', '5', '1'),
    circle('9', '12', '1'),
    circle('9', '19', '1'),
    circle('15', '5', '1'),
    circle('15', '12', '1'),
    circle('15', '19', '1'),
  ])

export const sun = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    circle('12', '12', '4'),
    path('M12 2v2'),
    path('M12 20v2'),
    path('m4.93 4.93 1.41 1.41'),
    path('m17.66 17.66 1.41 1.41'),
    path('M2 12h2'),
    path('M20 12h2'),
    path('m6.34 17.66-1.41 1.41'),
    path('m19.07 4.93-1.41 1.41'),
  ])

export const moon = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z')])

export const monitor = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    rect('2', '3', '20', '14', '2'),
    path('M8 21h8'),
    path('M12 17v4'),
  ])

export const messageCircle = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719',
    ),
  ])

export const messageSquare = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z',
    ),
  ])

export const phone = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384',
    ),
  ])

export const paperclip = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'm16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551',
    ),
  ])

export const checkCheck = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('M18 6 7 17l-5-5'), path('m22 10-7.5 7.5L13 16')])

export const image = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    rect('3', '3', '18', '18', '2'),
    circle('9', '9', '2'),
    path('m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'),
  ])

export const fileText = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z',
    ),
    path('M14 2v5a1 1 0 0 0 1 1h5'),
    path('M10 9H8'),
    path('M16 13H8'),
    path('M16 17H8'),
  ])

export const eye = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0',
    ),
    circle('12', '12', '3'),
  ])

export const eyeOff = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49',
    ),
    path('M14.084 14.158a3 3 0 0 1-4.242-4.242'),
    path(
      'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143',
    ),
    path('m2 2 20 20'),
  ])

export const refreshCw = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8'),
    path('M21 3v5h-5'),
    path('M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16'),
    path('M8 16H3v5'),
  ])

export const trash = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M10 11v6'),
    path('M14 11v6'),
    path('M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6'),
    path('M3 6h18'),
    path('M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'),
  ])

export const bell = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M10.268 21a2 2 0 0 0 3.464 0'),
    path(
      'M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326',
    ),
  ])

export const bellOff = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M10.268 21a2 2 0 0 0 3.464 0'),
    path(
      'M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742',
    ),
    path('m2 2 20 20'),
    path('M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05'),
  ])

export const user = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2'),
    circle('12', '7', '4'),
  ])

export const users = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'),
    path('M16 3.128a4 4 0 0 1 0 7.744'),
    path('M22 21v-2a4 4 0 0 0-3-3.87'),
    circle('9', '7', '4'),
  ])

export const bot = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M12 8V4H8'),
    rect('4', '8', '16', '12', '2'),
    path('M2 14h2'),
    path('M20 14h2'),
    path('M15 13v2'),
    path('M9 13v2'),
  ])

export const cpu = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M12 20v2'),
    path('M12 2v2'),
    path('M17 20v2'),
    path('M17 2v2'),
    path('M2 12h2'),
    path('M2 17h2'),
    path('M2 7h2'),
    path('M20 12h2'),
    path('M20 17h2'),
    path('M20 7h2'),
    path('M7 20v2'),
    path('M7 2v2'),
    rect('4', '4', '16', '16', '2'),
    rect('8', '8', '8', '8', '1'),
  ])

export const settings = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915',
    ),
    circle('12', '12', '3'),
  ])

export const shield = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
    ),
  ])

export const smartphone = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [rect('5', '2', '14', '20', '2'), path('M12 18h.01')])

export const panelLeft = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [rect('3', '3', '18', '18', '2'), path('M9 3v18')])

export const menu = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('M4 5h16'), path('M4 12h16'), path('M4 19h16')])

export const logOut = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('m16 17 5-5-5-5'),
    path('M21 12H9'),
    path('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4'),
  ])

export const logIn = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('m10 17 5-5-5-5'),
    path('M15 12H3'),
    path('M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4'),
  ])

export const house = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8'),
    path(
      'M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    ),
  ])

export const layoutDashboard = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    rect('3', '3', '7', '9', '1'),
    rect('14', '3', '7', '5', '1'),
    rect('14', '12', '7', '9', '1'),
    rect('3', '16', '7', '5', '1'),
  ])

export const download = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M12 15V3'),
    path('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'),
    path('m7 10 5 5 5-5'),
  ])

export const hardDrive = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M22 12H2'),
    path(
      'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
    ),
    path('M6 16h.01'),
    path('M10 16h.01'),
  ])

export const wifi = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M12 20h.01'),
    path('M2 8.82a15 15 0 0 1 20 0'),
    path('M5 12.859a10 10 0 0 1 14 0'),
    path('M8.5 16.429a5 5 0 0 1 7 0'),
  ])

export const wifiOff = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M12 20h.01'),
    path('M8.5 16.429a5 5 0 0 1 7 0'),
    path('M5 12.859a10 10 0 0 1 5.17-2.69'),
    path('M19 12.859a10 10 0 0 0-2.007-1.523'),
    path('M2 8.82a15 15 0 0 1 4.177-2.643'),
    path('M22 8.82a15 15 0 0 0-11.288-3.764'),
    path('m2 2 20 20'),
  ])

export const scale = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z'),
    path('m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z'),
    path('M7 21h10'),
    path('M12 3v18'),
    path('M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2'),
  ])

export const circleX = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    circle('12', '12', '10'),
    path('m15 9-6 6'),
    path('m9 9 6 6'),
  ])

export const pin = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M12 17v5'),
    path(
      'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z',
    ),
  ])

export const archive = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    rect('2', '3', '20', '5', '1'),
    path('M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8'),
    path('M10 12h4'),
  ])

export const send = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z',
    ),
    path('m21.854 2.147-10.94 10.939'),
  ])

export const video = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'm16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5',
    ),
    rect('2', '6', '14', '12', '2'),
  ])

export const mic = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z'),
    path('M19 10v2a7 7 0 0 1-14 0v-2'),
    path('M12 19v3'),
  ])

export const play = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z',
    ),
  ])

export const pause = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    rect('14', '3', '5', '18', '1'),
    rect('5', '3', '5', '18', '1'),
  ])

export const sticker = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M15.5 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z',
    ),
    path('M14 3v4a2 2 0 0 0 2 2h4'),
    path('M8 13h.01'),
    path('M16 13h.01'),
    path('M10 16s.8 1 2 1c1.3 0 2-1 2-1'),
  ])

export const qrCode = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    rect('3', '3', '5', '5', '1'),
    rect('16', '3', '5', '5', '1'),
    rect('3', '16', '5', '5', '1'),
    path('M21 16h-3a2 2 0 0 0-2 2v3'),
    path('M21 21v.01'),
    path('M12 7v3a2 2 0 0 1-2 2H7'),
    path('M3 12h.01'),
    path('M12 3h.01'),
    path('M12 16v.01'),
    path('M16 12h1'),
    path('M21 12v.01'),
    path('M12 21v-1'),
  ])

export const link = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71'),
    path('M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'),
  ])

export const arrowLeft = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('m12 19-7-7 7-7'), path('M19 12H5')])

export const arrowUp = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('m5 12 7-7 7 7'), path('M12 19V5')])

export const arrowDown = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('M12 5v14'), path('m19 12-7 7-7-7')])

export const plus = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [path('M5 12h14'), path('M12 5v14')])

export const tags = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path('m15 5 6.3 6.3a2.4 2.4 0 0 1 0 3.4L17 19'),
    path(
      'M9.586 5.586A2 2 0 0 0 8.172 5H3a1 1 0 0 0-1 1v5.172a2 2 0 0 0 .586 1.414L8.29 18.29a2.426 2.426 0 0 0 3.42 0l3.58-3.58a2.426 2.426 0 0 0 0-3.42z',
    ),
    ih.circle([
      ih.Cx('6.5'),
      ih.Cy('9.5'),
      ih.R('.5'),
      ih.Fill('currentColor'),
    ]),
  ])

export const filter = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z',
    ),
  ])

export const flaskConical = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2',
    ),
    path('M6.453 15h11.094'),
    path('M8.5 2h7'),
  ])

export const clock = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [circle('12', '12', '10'), path('M12 6v6l4 2')])

export const sparkles = (className: string = DEFAULT_CLASS_NAME): Html =>
  lucide(className, [
    path(
      'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z',
    ),
    path('M20 3v4'),
    path('M22 5h-4'),
    path('M4 17v2'),
    path('M5 18H3'),
  ])
