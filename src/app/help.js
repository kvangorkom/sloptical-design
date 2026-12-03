// help.js — help: the keys and mouse (H, File ▸ Keyboard shortcuts), or the features guide (File ▸ Features guide), one line
// per feature. One dialog, either view; a button switches to the other.
function helpDialog(view = 'keys') {
  const d = $('helpDlg');
  if (d.open && d.dataset.view === view) return d.close();
  d.dataset.view = view;
  const K = mac ? '⌘' : 'Ctrl+';
  const S = mac ? '⇧' : 'Shift+';
  const A = mac ? '⌥' : 'Alt+';
  const keys = [
    ['H', 'this help'],
    ['A', 'add a plane where the cursor is on the beam'],
    ['M', 'add a mirror there (Stigmatic: a flat; give it an R to curve it)'],
    ['B', 'add a caliball there, on the beam’s focus (last: a double pass)'],
    ['drag an optic', 'move it: its parent slides, nothing upstream changes'],
    [`${S.replace('+', '')} drag`, 'move it along the axis only'],
    [`${A.replace('+', '')} drag`, 'tilt it about its pivot (3D views: turn it about the line of sight)'],
    ['W', 'show or hide the watch window'],
    [`C / ${S}C`, 'next / previous configuration (also ] and [)'],
    ['T', 'auto-hide the surface table, or keep it shown'],
    ['D', 'measure: drag between two points (they snap to optics and foci)'],
    [`${K},`, 'options'],
    ['drag a square', 'move a mirror’s image (Stigmatic)'],
    ['drag a V', 'reshape a selected mirror by its vertex (Stigmatic)'],
    ['S', 'Stigmatic: foci follow their mirrors, or hold foci'],
    ['drag empty space', 'pan'],
    ['wheel', 'zoom'],
    ['double-click', 'fit the view'],
    ['1 / 2 / 3', 'x / y / z view: looking along that axis (press again: from the other side)'],
    ['4 / 5', '3D view / perspective on or off'],
    ['0', 'back to the x view, fitted'],
    ['right-, middle- or Space-drag', 'orbit the view'],
    ['← → ↑ ↓', `orbit 15° (${S.replace('+', '')}: 5°; ${A.replace('+', '')}: pan)`],
    ['+ / −', 'zoom'],
    ['F', 'frame the selected optic (or everything)'],
    ['click', 'pin a popup; drag its title to keep it open'],
    ['Esc', 'close a popup, cancel drawing, deselect'],
    ['Delete', 'delete the selected shape'],
    [`${S.replace('+', '')} (drawing)`, 'square, or 15° steps'],
    [`${K}Z / ${K}${S}Z`, 'undo / redo'],
    [`${K}S / ${K}${S}S`, 'save / save as'],
    [`${K}O`, 'open'],
    [`${K}E`, 'export a figure (PDF)'],
    ['Enter / Esc', 'table: commit / revert a value'],
    ['↑ ↓', 'table: nudge (Shift ×10)'],
    ['Tab', 'table: next value'],
    [`# / ${S}#`, 'table: select a surface / add or take one out (Esc: none)'],
    ['drag #', 'table: move the selected surfaces to another gap (downstream stays put)'],
    [`${A}↑ ↓`, 'table, on a #: move the selected surfaces one row'],
  ];
  const feats = [
    [
      'Surface list',
      'conic surfaces placed along the traced axis ray; tilts steer it, with no coordinate breaks. Select rows by their # (Shift: several) and drag them to another gap to reorder: the gaps they leave close and the block is centred in the new one, so what follows stays put (in every configuration).',
    ],
    [
      'Double pass',
      'tick 2× beside the last surface’s type (a mirror): the light comes back off it through every optic before it, in reverse, to the pupil, without copying the system; drawn dashed. A popup’s ⇄ switches between the way out and the way back at the same place, and hovering the return where it runs apart from the way out probes it directly: footprint, spot, WFE and fringes anywhere on the way back.',
    ],
    [
      'Caliball',
      'Type caliball (or B on the beam): a precision sphere, a convex mirror of radius R, centred on the focus of the beam arriving (a solve on the distance before it: take it off to decentre or defocus the ball), so it sends the light straight back. Put last, it makes the system a double pass, to test it against itself.',
    ],
    [
      'Fringes',
      'the popup’s Fringes tab: an interferogram of the wavefront. On the way out, its departure from the best-fit sphere (as WFE); on a double pass’s way back, against the light going out at the same place: at the pupil, what an interferometer would see, tilt and focus included.',
    ],
    [
      'Sag',
      'the popup’s Sag tab, for an aspheric surface (a conic, asphere terms, a toroid or a freeform), as OpticStudio’s Surface Sag and CODE V’s aspheric departure: over its clear aperture (without one, the beam’s footprint there), a map and the cross-sections along x and y of its sag (along its parent’s axis, from the aperture’s centre) or of its departure, normal to a reference: the best-fit sphere (least RMS, free in radius and placement: an off-axis segment’s own), the sphere tangent at the centre through the rim (on axis, through vertex and edge), the best-fit paraboloid (least RMS, any pose: an off-axis parabola, with its off-axis distance and tilt), the best-fit off-axis conic (its conic constant free too), the base conic without its terms (what they add), or a freeform’s polynomial alone. With the reference’s radius, and the departure’s PV, RMS and steepest slope.',
    ],
    [
      'Reverse system',
      'File ▸ Reverse system opens the design run backwards in a new tab: the same optics, the light starting from the image (or collimated, if it left collimated) at the exit pupil, ending where it came in.',
    ],
    [
      'Paraxial lens',
      'Type paraxial: an ideal thin lens, flat, of focal length f (in the R column; ∞ = no power). It focuses a collimated beam at any angle perfectly, wavefront and all, as OpticStudio’s Paraxial surface does: a stand-in for a telescope or a lens you don’t want to design yet. Drawn with arrowheads (out: converging; in: diverging).',
    ],
    ['Solves', 'a value can focus the beam on the next surface or collimate it (click the value).'],
    [
      'Focus locks',
      'the Foci column pins a conic’s F1 or F2 to a point and chooses what may vary to hold it.',
    ],
    [
      'Aspheres',
      'the Asph column adds terms to a surface’s conic: even ones, A4 r⁴ + A6 r⁶ + …, or with Odd orders every power from A3 r³ (an extended asphere; foci and locks act on the conic). Zemax Even and Odd Asphere surfaces are read and written, A1 and A2 included. Toroid makes it Zemax’s Toroidal surface: R, k and the terms (in y) are the y–z curve, swept about an axis parallel to the surface’s y at Rx, the radius of rotation (0: a cylinder); Optimize can vary Rx too (T in the column). Freeform adds a polynomial in x and y over a normalisation radius (about the segment’s centre): XY monomials or Zernike Standard terms (Zemax’s Extended Polynomial and Zernike Standard Sag, read and written), each term with its own Vary (FF in the column); switching between the two rewrites the same surface. With “keep the focal plane” (on unless unticked) the terms may not tilt a surface where the axis ray meets it, so what follows it and the focal plane stay where they are; off an axis, a rotationally symmetric surface then keeps its power across the beam too, which a toroid’s Rx can change. Mark surfaces Vary and press Optimize: their terms (and, if asked, the focus) are solved for the smallest RMS spot on the last surface over every field and wavelength (each about its own centre, so a grating’s spectrum or lateral colour is left as it is). Terms that duplicate others varied on the same surface aren’t varied, and Optimize says which: a surface’s asphere terms while its freeform varies (the polynomial spans them), and, for a toroid’s R or Rx varied with it, the freeform’s second-order term that curvature moves most. With Stigmatic on, a mirror that images perfectly stays a pure conic.',
    ],
    [
      'Off-axis ∠°',
      'in the off-axis cell’s popover, give it as the parent’s normal angle instead of a height: 90° puts the beam on an ellipsoid’s equator, and past 90° on its far half; any tilt works. Back to a height, a far-half segment is described from the ellipsoid’s other vertex (the same R and k, its tilt turned round).',
    ],
    [
      'Stigmatic',
      'curved mirrors image perfectly: each keeps a focus on the beam coming in, and its image is where its other focus is. Beside it, choose what moving an optic does. Foci follow (the default): each image moves with its mirror (it keeps its place relative to where the beam hits it), so moving or tilting a mirror carries its image along, and a paraboloid in a collimated beam can slide across it; the shape adjusts as needed. Everything after the optic you move follows its image and the beam into it (moved, and turned as the beam turned): a fold, a flat or a lens moved likewise takes the rest with the image it now makes, so the system after it stays in focus. Holds foci: images stay where they are in the room and mirrors reshape (R, k, off-axis, tilt) to keep them; every optic after the one you edit stays put in the room too, the beam sliding across them (a flat or a lens moved then defocuses what follows, as it would on a bench). A perfect mirror without a lock (a design opened as saved) takes one as you move it. Drag a square to move an image. An edit that would spoil perfect imaging is refused. Select a curved mirror (click it) to show its vertex, V: drag it to change its R and k, as the mode says. Holding foci, both foci stay and the vertex slides along the axis through them, the mirror moving along its incoming beam onto the new conic (nothing after it moves). Foci following, the mirror stays where the beam hits it and the vertex goes anywhere: its image moves, and everything after it with the image (a paraboloid stays one: collimating, the vertex turns its axis and the beam out).',
    ],
    [
      '3D',
      'look from any side (x, y, z, 3D; orbit with a right-drag or the arrow keys). In a 3D view an optic drags in the plane facing you and Alt-drag turns it about your line of sight; Tilt y and Clock in the table turn it out of the plane, and fields can be (x, y) pairs. The side view is the planar layout, unchanged.',
    ],
    [
      'Watch',
      'a small movable window of values you pick (+ adds, × removes): system values, an optic’s values, the beam leaving it, WFE maps, spots, footprints, extension values.',
    ],
    [
      'Popups',
      'Values, footprint, spot, WFE and extension tabs for any surface or any point on the beam; click an optic to pin its popup on its Values tab and edit them there. A pinned popup’s chips show or hide each field (and, on Spot and WFE, each wavelength), and with configurations each one that has the surface (the active one alone at first): footprints and spots of several on the same plot, each in its colour and in the active one’s frame (to compare where each one’s light lands), WFE and fringes side by side; with several wavelengths, the WFE tab has a row per wavelength (in its own waves) and the spot’s Airy disks are each wavelength’s, on its own spot. A pinned popup’s Spot tab also plots spot size against wavelength, beside the spots: each field’s (and each configuration’s shown), traced at wavelengths across a range you set (blank: the design’s), by its RMS or by its FWHM, measured from the spot’s own profile (optionally with diffraction, for the beam’s NA): its radius (the round spot’s FWHM), its spread in x, y or both, or along the dispersion, where the image walks with wavelength (the line width of a spectrograph: the Resolving power extension plots R = λ/Δλ or Δλ from it).',
    ],
    [
      'Options',
      'File ▸ Options… sets how overlapping cones mix (screen, plain transparency, multiply, additive, lighten, darken, exclusion or solid) and their opacity, in 3D and optionally in the planar view; and the units of the readouts in popups and the watch window: lateral lengths (mm, µm, m), wavefront errors (waves, mm, µm, m), and spot sizes, as lengths or as angles on the sky (degrees, arcminutes, arcseconds, radians, through the plate scale where the spot is), optionally in x and y separately (x × y: the RMS spread along each, or its FWHM). Remembered in this browser.',
    ],
    [
      'Field key',
      'bottom left: each field’s colour (and a warning when rays are lost or locks can’t hold). Values such as EFL, WFE and spot size go in the watch window (W).',
    ],
    ['Rays, Cones', 'show the beam as rays or filled cones.'],
    [
      'Show',
      'off-axis optics’ whole parents; AOI labels (the chief ray’s angle of incidence on each optic); the watch window; and Draw from … to: only part of the system, from one surface (or the pupil) to another (each configuration its own; the PDF figure starts from it too). A dot on Show marks a part drawn.',
    ],
    [
      'Trace',
      'the button showing the fields and wavelengths: fields, wavelengths, the Airy disk, and how many rays are traced.',
    ],
    [
      'Wavelengths',
      'list several (µm, the reference first) and give glasses an Abbe number (V column; catalogue glasses and crystals from a Zemax file disperse by their Sellmeier terms until you type one): the layout and spot diagrams show each wavelength in its colour, and the watch window has axial and lateral colour. The reference wavelength’s ray is the optical axis: with a grating, changing it moves the optics after the grating (it asks first).',
    ],
    ['Examples', 'the Examples menu loads an example design into this tab.'],
    [
      'Desktop app',
      'python3 optic_app.py runs this page in a native window where Save writes back to the file on disk (pip install pywebview).',
    ],
    [
      'Tabs',
      'several designs open at once: + adds one, click to switch, × closes; each keeps its own view and undo, and all come back after a reload.',
    ],
    [
      'Versions',
      'each Save keeps the design as a version in its file, after the design itself (File ▸ Options can turn this off). * beside its name (top bar, tab) means changes not yet saved. File ▸ Versions…, or a click on the name, lists them newest first: what changed from one to now or from the version before, a note to label it, Open in a tab, Revert to this (undo brings your changes back), Forget older. Where the file itself can be read (the desktop app; Chrome or Edge, saving to the file), Save reads it first: changes made to it elsewhere (another tab, a script, an editor) are kept as a version, not overwritten. Links and read-only pages carry the design only.',
    ],
    [
      'Images',
      'the Images box on a row marks where that plane (or the entrance pupil) is re-imaged through the system, in 3D too (folds out of the plane, compound-angle OAPs). Through tilted or off-axis optics an image is astigmatic: the bar sits midway between its two line images, with the stretch between them marked along the axis (its tooltip gives both). Dashed: virtual, or past the last surface, where the light never gets (an exit pupil behind the image, say).',
    ],
    [
      'Selection',
      'a selected optic (pinned popup, or its row being edited) shows its whole parent, vertex (V) and foci (F1, F2; C for a sphere).',
    ],
    [
      'Shapes',
      'sketch dimensioned rectangles, circles and lines under the layout; drag a selected one’s round knob to rotate it. Its bar’s 3D button extends it along x (a box, a cylinder, a panel) with a depth, an x and turns out of the plane, drawn as a solid from any side. Scripts can add 3D envelopes, boxes and cylinders placed in the world or riding on a surface’s beam, per configuration (sys.shapes; see src/engine/shapes.js): drawn from any side, not edited here.',
    ],
    [
      'Configurations',
      'several versions of one design (+ Configuration in the surface table’s bar). A value can differ in each configuration (a cell’s popover: marked with a bar), and the Configs column says which configurations have each surface, so one can have optics another lacks (they fork there). Fixed hardware (in the configurations’ strip) makes an optic they share one piece of hardware: it stays where the first configuration in the strip that has it puts it (drag the chips, or Alt+←/→ on a name, to reorder), and the others meet it there along their own light; an edit to its pose in any configuration moves it for all. A surface the Configs column marks Follows beam (↝) is placed along each configuration’s own light instead, as is one a configuration gives a pose or distance in of its own (a flip mirror, a refocused detector); ⚓ marks fixed hardware, red where a configuration’s light misses it. The eye draws other configurations faded; the Zemax export writes one .zmx with every configuration in its multi-configuration editor, batoid and optiland the active one.',
    ],
    [
      'Surface table',
      'auto-hides into the bottom or right edge (T, or File ▸ Options) and opens while the mouse is over it.',
    ],
    ['Live', 'File ▸ Watch file redraws whenever a script rewrites the system file.'],
    [
      'Import and export',
      'Zemax .zmx in and out, batoid and optiland scripts, and vector PDF figures. An import places every surface absolutely, so coordinate breaks vanish, along with the dummy surfaces that only anchor them (unnamed or hidden in OpticStudio; keep them with a box in the import dialog); it reads every configuration of the multi-configuration editor as this tool’s configurations (each leaving out the surfaces it ignores; the values that differ, its own; as fixed hardware when the surfaces they share coincide), rectangular apertures with their decenters, paraxial lenses, and systems used off-axis (field 1 becomes the axis when there is no on-axis field). It picks the plane the system lies in (y–z, as OpticStudio draws it, or x–z), else 3D; the drawing can be mirrored. File ▸ Export Zemax into the original writes the design back into the .zmx it came from, keeping the file’s own surfaces, coordinate breaks, solves, pickups and multi-configuration editor: only what you changed is written (a moved optic by the thicknesses and coordinate breaks before it), so the file’s designer can compare the two; it says what changed and checks that the file traces as the design does. File ▸ Copy link puts the whole design in a link that opens it in Sloptical Design. File ▸ Export read-only page saves the design as it is now (view, docked popups, watch window) in one self-contained .html file, and File ▸ Copy read-only link puts the same in a link: anyone can hover, pin popups (values, spots, WFE, fringes, the way back) and pan, zoom and orbit, but nothing in it can change the system.',
    ],
    [
      'Extensions',
      'Python scripts in the extensions folder (or loaded from anywhere) that add popup tabs or File ▸ Export formats, such as poppy_utils .toml (File ▸ Extensions…).',
    ],
  ];
  const esc = t => t.replace(/[&<]/g, c => (c === '&' ? '&amp;' : '&lt;'));
  const keysView = view === 'keys';
  $('helpH').textContent = keysView ? 'Keys and mouse' : 'Sloptical Design: features';
  $('helpKeys').hidden = !keysView;
  $('helpFeatBox').hidden = keysView;
  $('helpOther').textContent = keysView ? 'Features guide' : 'Keys and mouse';
  $('helpKeys').innerHTML = keys.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
  $('helpFeat').innerHTML = feats.map(([k, v]) => `<li><b>${esc(k)}:</b> ${esc(v)}</li>`).join('');
  if (!d.open) d.showModal();
}
$('helpOther').onclick = () => helpDialog($('helpDlg').dataset.view === 'keys' ? 'guide' : 'keys');
onDoc('keydown', e => {
  if (
    e.key.toLowerCase() !== 'h' ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.repeat ||
    e.target.closest?.('input, textarea, select')
  )
    return;
  if (e.target.closest?.('dialog') && !$('helpDlg').open) return;
  e.preventDefault();
  helpDialog();
});
