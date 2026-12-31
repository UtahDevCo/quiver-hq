from __future__ import annotations

from pathlib import Path

import cadquery as cq

from .fob import (
    BODY_BARREL_H,
    FEMALE_MAJOR_D,
    FEMALE_MINOR_D,
    MALE_MAJOR_D,
    MALE_MINOR_D,
    build_assembly,
    build_body,
    build_cap,
)

ROOT = Path(__file__).resolve().parents[2]
BUILD_DIR = ROOT / "build"


def main() -> None:
    BUILD_DIR.mkdir(parents=True, exist_ok=True)

    body = build_body()
    cap = build_cap()

    for name, part in [("body", body), ("cap", cap)]:
        solids = part.val().Solids()
        assert len(solids) == 1, f"{name}: expected 1 solid, got {len(solids)}"
        assert part.val().isValid(), f"{name}: invalid OCC solid"
        bb = part.val().BoundingBox()
        print(
            f"{name:6s}  size=({bb.xlen:5.2f} x {bb.ylen:5.2f} x {bb.zlen:5.2f}) mm  "
            f"z=[{bb.zmin:+.3f}, {bb.zmax:.2f}]  vol={part.val().Volume() / 1000:.2f} cm^3"
        )
        cq.exporters.export(part, str(BUILD_DIR / f"{name}.stl"))

    # Verify male threads physically exist on body neck and female threads exist in cap
    body_r = []
    for i in range(15):
        z = BODY_BARREL_H + 2.0 + i * 0.35
        slab = cq.Workplane("XY").workplane(offset=z).center(10, 0).box(20, 0.1, 0.1)
        inter = body.intersect(slab)
        if inter.val().Solids():
            body_r.append(inter.val().BoundingBox().xmax)
    print(f"body neck +X radius range: [{min(body_r):.2f}, {max(body_r):.2f}] mm "
          f"(expected ~[{MALE_MINOR_D/2:.2f}, {MALE_MAJOR_D/2:.2f}])")
    assert max(body_r) >= MALE_MAJOR_D / 2 - 0.08, "male thread crests missing on body!"
    assert min(body_r) <= MALE_MINOR_D / 2 + 0.08, "male thread roots missing on body!"

    cap_r = []
    for i in range(15):
        z = 2.0 + i * 0.35
        slab = cq.Workplane("XY").workplane(offset=z).center(10, 0).box(20, 0.1, 0.1)
        inter = cap.intersect(slab)
        if inter.val().Solids():
            cap_r.append(inter.val().BoundingBox().xmin)
    print(f"cap bore +X radius range:  [{min(cap_r):.2f}, {max(cap_r):.2f}] mm "
          f"(expected ~[{FEMALE_MINOR_D/2:.2f}, {FEMALE_MAJOR_D/2:.2f}])")
    assert max(cap_r) >= FEMALE_MAJOR_D / 2 - 0.15, "female thread roots missing on cap!"
    assert min(cap_r) <= FEMALE_MINOR_D / 2 + 0.08, "female thread crests missing on cap!"

    # Verify zero thread/shoulder interference when cap is seated on body
    cap_seated = cap.translate((0, 0, BODY_BARREL_H))
    overlap = body.intersect(cap_seated).val().Volume()
    print(f"assembled overlap volume: {overlap:.6f} mm^3")
    assert overlap < 1e-3, f"body and cap interfere by {overlap:.3f} mm^3!"

    assembly = build_assembly(body, cap)
    cq.exporters.export(assembly, str(BUILD_DIR / "assembly-preview.stl"))
    print(f"wrote STLs to {BUILD_DIR}")


if __name__ == "__main__":
    main()
