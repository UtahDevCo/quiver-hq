# Spice drawer

Locator rings for the kitchen spice drawer's 60 x 71.4 mm jars.

```sh
nix develop -c uv run --project projects/3d-printing/spice-drawer spice-build [--only <part>]
```

STLs land in `build/`.

## Layout

Eight staggered columns run front to back across the 482.6 mm (19 in) drawer, alternating five
and four jars: 36 rings, one per jar in the photo. The rack is 456.6 x 322 mm, so about 13 mm
of play at each side wall.

Each ring is 61.6 mm inside (0.8 mm around a jar), 12 mm tall with a 1 mm lead-in at the top,
and open at the bottom; jars stand on the drawer floor. The jar's recessed base is the bottom
5 mm, so the ring holds the 7 mm above it. Rings sit 64.5 mm apart, 2.9 mm of wall between jars.

Too big for one plate, the rack prints as four tiles: two `spice-tile-front` (10 rings) and two
`spice-tile-back` (8 rings). The same tile serves the left and right halves. Each ring belongs
to one tile and the faces between tiles stand 0.5 mm apart.

| Job | Time | Filament | Print |
|-|-|-|-|
| `build/print/S1 front tile (brim)` | 1.6 h | 49 g | twice |
| `build/print/S2 back tile (brim)` | 1.3 h | 40 g | twice |
