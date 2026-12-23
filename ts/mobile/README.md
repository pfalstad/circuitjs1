# Mobile UI (mobile.html)

A touch UI for CircuitJS1, for phones and tablets, iOS Safari in particular. It is a
separate page next to `circuitjs.html`, sharing the simulator. Outside `mobile/` it needs
the second entry (and the icon copy) in `vite.config.ts`, and a few hooks:
`MouseManager.noSwitchToggle` and `UIManager.scopeInfoWidth()`.

```
ts/
  mobile.html            viewport-fit=cover, manifest, icons; loads mobile-main.ts
  mobile-main.ts         starts the app (startup.ts, shared with main.ts) with MobileUIManager
  mobile/
    MobileUIManager.ts   extends UIManager: hides the desktop chrome, sizes the canvas
                         from its wrapper (between the bars), recenters on rotation
    MobileShell.ts       the bars, the modes (view / edit / place / wire), the sheets,
                         the ⋯ menu, pausing while the page is hidden
    TouchController.ts   gestures; editing goes through synthetic mouse events
    HitTest.ts           "fat finger" hit testing (22 px), grab points, nearest posts
    BottomSheet.ts       the one bottom sheet (peek / half / full, drag to resize/close)
    CircuitBrowser.ts    setuplist.txt as folders, search, recent circuits
    ElementSheet.ts      live readings, sliders, E12 -/+, text fields, actions
    Palette.ts           common elements as tiles (toolbar icons) + search of all of them
    capitalize.ts        for element names, which are lower case in the string catalogs
    mobile.css           everything visual, including desktop dialogs as bottom sheets
  ui-tests/mobile.spec.ts  Playwright tests on an emulated iPhone (npm run test:ui)
```

## How it works

* `MobileUIManager.init()` builds the whole desktop UI and then hides the menu bar,
  toolbar and side panel. They still exist because a lot of code reads them (e.g.
  `CirSim.getIterCount()` reads `speedBar`); the ⋯ menu's sliders set them.
* `TouchController` listens on the canvas wrapper in the capture phase and stops the
  events there, so `MouseManager`'s own touch handlers never run. Panning and pinching
  change `app.transform` directly (zoom is anchored between the fingers). Moving
  elements and drawing wires send `MouseManager` synthetic mouse events, so it does the
  real work (snapping, splitting wires on drop, undo). Placing elements uses the toolbar
  drag-and-drop API (`beginToolbarDrag` / `toolbarDragMove` / `toolbarDragEnd`).
* Fat fingers: a touch selects the element under it, or else the nearest one within
  22 px. To move an element the synthetic press goes to a point on it that
  `mouseSelect()` resolves to the same element and that isn't on a handle; the finger's
  offset from that point is kept while dragging. A wire grabbed near an end is stretched.
  Wire ends snap to a post within 22 px.
* `ElementSheet` edits values like `Adjustable`/`EditDialog` do: a fresh
  `getEditInfo(i)`, the new value, `setEditValue(i, ei)`, `needAnalyze()`. Undo is pushed
  once per slider drag and before every other change. "All properties" opens the desktop
  `EditDialog`, which `mobile.css` turns into a bottom sheet.

## Implementation notes

* Switches are toggled the way `MouseManager.doSwitch()` does it (`toggle()`,
  `needAnalyze()`, the JS switch hook), not with a synthetic click inside
  `getSwitchRect()`: the rectangle is small, and another element can win the
  `mouseSelect()` at its center. Push buttons are held while the finger is down.
* "Flip" in the element sheet is "Swap terminals" (`flipPosts`, the context menu's item
  of that name). Rotation works on `menuElm` (`setMenuSelection()` selects it), so the
  sheet sets `menuElm`, runs `rotateCW`, and clears the selection again.
* Undo while the simulation runs: edits push the state after the change too, which by
  then differs from the current one in simulation state (capacitor voltages and such).
  `UndoManager` skips states that differ only in that (`UndoItem.key`). After
  an undo the element sheet reopens for the same element.
* Potentiometers, variable rails, photoresistors and thermistors are set with a slider in
  the desktop side panel; the element sheet shows a copy that drives the hidden one.
* Dragging a switch in edit mode sets `MouseManager.noSwitchToggle` during the synthetic
  press, or the press would toggle it.
* The sheet sits on top of the bottom bar instead of covering it, so Undo and Done stay
  reachable while an element's sheet is open. Opening a sheet pans the circuit so the
  element isn't hidden behind it, and closing it pans back (unless you moved the view).
* On a phone held sideways, a media query moves the bars to the left and right edges and
  makes the sheet a panel at the side (`BottomSheet.SIDE_QUERY` is the same query).
* "Save file" uses the system's share sheet, which on iOS has "Save to Files". That needs
  https; otherwise it opens the desktop "Export as Local File" dialog, which downloads.
* The canvas recenters whenever its width changes (rotation), not only within a second
  of a `resize` event: the frame that notices the new size can come before the event.
  Height-only changes (address bar, keyboard) don't recenter.
* The manifest is processed by Vite (copied with a hash next to the bundle), so its icon
  paths are relative to that location (`../mobile/icon-*.png`), and `vite.config.ts`
  copies the icons to `dist/mobile/`.
* With two entries, Vite also moves its tiny modulepreload polyfill into a shared chunk,
  so `circuitjs.html` loads one more 1 kB file. `startupChunk()` needed no change: the
  mobile-only modules end up in the mobile entry chunk.

## Design decisions

* Device pixel ratio is capped at 2 (`?fullDpr` turns that off): a DPR 3 iPhone draws
  2.25× fewer pixels per frame that way. `UIManager.devicePixelRatio` is replaced on the
  class in `mobile-main.ts`, so it only affects this page.
* No service worker on this page for now (`dist.sh` generates the desktop one).

## Not done yet / ideas

* Opening files (there's import from text).
* A list of the circuit's custom sliders; for now, change the value in the element's sheet.
* Rubber-band selection and moving several elements at once.
* Editing subcircuits, KiCad/SPICE export, Dropbox, the model manager: use "Open full
  version" in the ⋯ menu.
* Tested in Chromium's iPhone emulation (`npm run test:ui`), not yet on a real iPhone.
