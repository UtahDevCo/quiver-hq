# Pill fob

Screw-top keychain pill container designed for support-free 0.20 mm FDM printing on the QIDI Plus 4.

```sh
uv run --project projects/3d-printing/pill-fob pill-fob-build
```

STLs land in `build/`, already oriented upright for the bed (`body.stl`, `cap.stl`). `assembly-preview.stl` is for inspecting fit, not printing.

## Dimensions

All constants live at the top of `src/pill_fob/fob.py`:

- **Outer diameter:** 24.0 mm (25.1 mm across the 12 raised grip ribs)
- **Inner cavity:** 19.6 mm barrel diameter (2.2 mm wall) tapering at 45° to a 15.8 mm mouth inside the threaded neck (1.2 mm solid wall behind thread root), 1.8 mm floor
- **Assembled height:** 67.2 mm including the keyring tab (~2.65 in)
- **Threads:** 45° trapezoidal helix, 2.8 mm pitch, 1.0 mm depth, 0.30 mm radial clearance (1-turn `auxSpine` sweeps; prints support-free at 0.20 mm layer height and threads smoothly off the bed)
- **Keyring tab:** 14.0 × 5.6 mm integrated arch with a 5.5 mm teardrop through-hole (prints support-free)

## Printing

Prints upright, no supports, no brim needed (or automatic brim). Sized to tuck into an empty bed corner alongside larger QIDI Plus 4 plates (e.g., `centering-tool` `C1` or `C2`).
