from __future__ import annotations

import math

import cadquery as cq

# Keychain screw-top pill container, designed for support-free 0.20 mm FDM printing.
# Both parts print upright (flat on Z=0). 45-degree trapezoidal threads avoid steep overhangs
# and use 0.30 mm radial clearance so the cap threads smoothly right off the bed.

OUTER_D = 24.0             # flush outer diameter of body and cap
INNER_NECK_D = 15.8        # mouth bore inside threaded neck (1.20 mm solid wall behind thread root)
INNER_BARREL_D = 19.6      # wider lower cavity (2.20 mm barrel wall, tapered 45 deg into neck)
BODY_BARREL_H = 38.0       # lower barrel height below the cap shoulder
BODY_FLOOR_T = 1.8         # solid bottom thickness
NECK_H = 9.0               # threaded neck height above shoulder

THREAD_PITCH = 2.8         # coarse pitch for 0.20 mm layers
THREAD_DEPTH = 1.0         # 45-degree flanks -> 2.4 mm root width (< 2.8 mm pitch, zero self-intersection)
THREAD_CREST_W = 0.4
THREAD_CLEARANCE = 0.30    # radial clearance per side (0.60 mm diametral)

MALE_MINOR_D = 18.2        # 1.50 mm solid wall behind male thread root
MALE_MAJOR_D = MALE_MINOR_D + 2 * THREAD_DEPTH  # 20.2 mm
FEMALE_MINOR_D = MALE_MINOR_D + 2 * THREAD_CLEARANCE  # 18.8 mm
FEMALE_MAJOR_D = MALE_MAJOR_D + 2 * THREAD_CLEARANCE  # 20.8 mm (1.60 mm wall inside 24.0 mm OD)

CAP_THREAD_H = NECK_H + 0.6  # slight axial clearance so cap seats cleanly on body shoulder
CAP_CONE_TOP_D = 8.0         # 45-degree internal cone narrows to an easy 8 mm bridge
CAP_CONE_H = (FEMALE_MINOR_D - CAP_CONE_TOP_D) / 2.0
CAP_CEILING_T = 2.4
CAP_BODY_H = CAP_THREAD_H + CAP_CONE_H + CAP_CEILING_T

RIB_COUNT = 12             # raised grip ribs (never thin the pressure/thread wall)
RIB_PROTRUSION = 0.55
RIB_WIDTH = 1.6

KEYRING_W = 14.0           # tab width
KEYRING_T = 5.6            # tab thickness
KEYRING_HOLE_D = 5.5       # split-ring clearance
KEYRING_CENTER_Z = CAP_BODY_H + 4.8  # center of keyring hole above cap Z=0
KEYRING_TOP_R = KEYRING_W / 2.0


def _helix_thread_turns(
    minor_r: float,
    depth: float,
    pitch: float,
    crest_w: float,
    height: float,
    z_start: float,
    overlap: float = 0.5,
) -> list[cq.Workplane]:
    """Build 1-turn 45-degree trapezoidal helix solids using an axial auxSpine.

    Multi-turn single-wire sweeps can fail OCC fuse silently; sweeping 1 turn at a time
    with an axial auxSpine keeps the profile strictly vertical in the RZ plane and
    booleans reliably.
    """
    half_crest = crest_w / 2.0
    half_root = half_crest + depth
    pts = [
        (minor_r - overlap, -half_root),
        (minor_r, -half_root),
        (minor_r + depth, -half_crest),
        (minor_r + depth, half_crest),
        (minor_r, half_root),
        (minor_r - overlap, half_root),
    ]

    n_turns = math.ceil(height / pitch) + 1
    turns: list[cq.Workplane] = []
    for k in range(-1, n_turns):
        z0 = z_start + k * pitch
        helix = cq.Wire.makeHelix(pitch=pitch, height=pitch, radius=minor_r, center=(0, 0, z0))
        aux = cq.Workplane("XY").newObject(
            [cq.Edge.makeLine((0, 0, z0 - 1.0), (0, 0, z0 + pitch + 1.0))]
        )
        path = cq.Workplane("XY").newObject([helix])
        turn = (
            cq.Workplane("XZ")
            .transformed(offset=(0, z0, 0))
            .polyline(pts)
            .close()
            .sweep(path, auxSpine=aux)
        )
        turns.append(turn)
    return turns


def _grip_ribs(r_base: float, z0: float, z1: float) -> cq.Workplane:
    """Raised vertical grip ribs with 45-degree top/bottom chamfers (support-free)."""
    h = z1 - z0
    rib = (
        cq.Workplane("XY")
        .workplane(offset=z0)
        .center(r_base, 0)
        .box(RIB_PROTRUSION * 2.0, RIB_WIDTH, h, centered=(True, True, False))
        .edges("|X")
        .chamfer(RIB_PROTRUSION * 0.85)
    )
    ribs = cq.Workplane("XY")
    for i in range(RIB_COUNT):
        angle = 360.0 * i / RIB_COUNT
        ribs = ribs.union(rib.rotate((0, 0, 0), (0, 0, 1), angle))
    return ribs


def build_body() -> cq.Workplane:
    outer_r = OUTER_D / 2.0
    inner_neck_r = INNER_NECK_D / 2.0
    inner_barrel_r = INNER_BARREL_D / 2.0
    taper_h = inner_barrel_r - inner_neck_r  # 45-degree internal funnel from barrel to neck
    male_minor_r = MALE_MINOR_D / 2.0
    male_major_r = MALE_MAJOR_D / 2.0
    total_h = BODY_BARREL_H + NECK_H

    # Base barrel + neck cylinder as one revolved profile with bottom/top chamfers and 45-deg
    # internal funnel transition so pills pour out smoothly and no supports are needed.
    prof = [
        (0.0, 0.0),
        (outer_r - 1.2, 0.0),
        (outer_r, 1.2),
        (outer_r, BODY_BARREL_H),
        (male_minor_r, BODY_BARREL_H),
        (male_minor_r, total_h - 0.8),
        (male_minor_r - 0.8, total_h),
        (inner_neck_r, total_h),
        (inner_neck_r, BODY_BARREL_H),
        (inner_barrel_r, BODY_BARREL_H - taper_h),
        (inner_barrel_r, BODY_FLOOR_T),
        (0.0, BODY_FLOOR_T),
    ]
    body = cq.Workplane("XZ").polyline(prof).close().revolve(360, (0, 0, 0), (0, 1, 0))

    # Build 1-turn helical thread segments, clip each cleanly to the neck zone with 45-degree
    # lead-in/out chamfers, and union sequentially onto the body.
    clip_prof = [
        (0.0, BODY_BARREL_H + 0.4),
        (male_minor_r, BODY_BARREL_H + 0.4),
        (male_major_r + 0.5, BODY_BARREL_H + 0.4 + THREAD_DEPTH + 0.5),
        (male_major_r + 0.5, total_h - THREAD_DEPTH - 0.8),
        (male_minor_r, total_h - 0.3),
        (0.0, total_h - 0.3),
    ]
    clip = cq.Workplane("XZ").polyline(clip_prof).close().revolve(360, (0, 0, 0), (0, 1, 0))
    for turn in _helix_thread_turns(
        minor_r=male_minor_r,
        depth=THREAD_DEPTH,
        pitch=THREAD_PITCH,
        crest_w=THREAD_CREST_W,
        height=NECK_H,
        z_start=BODY_BARREL_H,
    ):
        clipped = turn.intersect(clip)
        if clipped.val().Solids():
            body = body.union(clipped)

    # Raised grip ribs on the lower barrel
    body = body.union(_grip_ribs(outer_r, 3.0, BODY_BARREL_H - 2.5))
    return body


def _teardrop_cutter(r: float, length: float, z_center: float) -> cq.Workplane:
    """Horizontal teardrop through-hole along Y so the top arch prints at 45 degrees (no supports)."""
    # Circle of radius r with 45-degree tangent lines meeting at z = r * sqrt(2)
    dx = r / math.sqrt(2.0)
    top_z = r * math.sqrt(2.0)
    pts_arc_end = (dx, dx)
    pts_arc_start = (-dx, dx)
    return (
        cq.Workplane("XZ")
        .workplane(offset=-length / 2.0)
        .moveTo(0, z_center + top_z)
        .lineTo(pts_arc_end[0], z_center + pts_arc_end[1])
        .threePointArc((0, z_center - r), (pts_arc_start[0], z_center + pts_arc_start[1]))
        .close()
        .extrude(length)
    )


def build_cap() -> cq.Workplane:
    outer_r = OUTER_D / 2.0
    female_minor_r = FEMALE_MINOR_D / 2.0
    female_major_r = FEMALE_MAJOR_D / 2.0
    cone_top_r = CAP_CONE_TOP_D / 2.0

    # Outer shell with 45-degree top bevel, hollow bore with 45-degree internal ceiling cone
    prof = [
        (female_minor_r + 0.8, 0.0),
        (outer_r - 0.6, 0.0),
        (outer_r, 0.6),
        (outer_r, CAP_BODY_H - 1.8),
        (outer_r - 1.8, CAP_BODY_H),
        (0.0, CAP_BODY_H),
        (0.0, CAP_THREAD_H + CAP_CONE_H),
        (cone_top_r, CAP_THREAD_H + CAP_CONE_H),
        (female_minor_r, CAP_THREAD_H),
        (female_minor_r, 0.8),
    ]
    cap = cq.Workplane("XZ").polyline(prof).close().revolve(360, (0, 0, 0), (0, 1, 0))

    # Female thread cutter: slightly wider crest (+0.20 mm) for axial thread play, cut sequentially
    clip = (
        cq.Workplane("XY")
        .workplane(offset=-0.2)
        .circle(female_major_r + 0.5)
        .extrude(CAP_THREAD_H + 0.4)
    )
    for turn in _helix_thread_turns(
        minor_r=female_minor_r,
        depth=THREAD_DEPTH,
        pitch=THREAD_PITCH,
        crest_w=THREAD_CREST_W + 0.20,
        height=CAP_THREAD_H,
        z_start=0.0,
        overlap=0.5,
    ):
        clipped = turn.intersect(clip)
        if clipped.val().Solids():
            cap = cap.cut(clipped)

    # Raised grip ribs around the cap exterior
    cap = cap.union(_grip_ribs(outer_r, 2.0, CAP_BODY_H - 3.0))

    # Integrated keyring tab on top of the cap (rounded arch, flat sides along Y)
    tab_base_z = CAP_BODY_H - 1.5
    tab = (
        cq.Workplane("XZ")
        .workplane(offset=-KEYRING_T / 2.0)
        .moveTo(-KEYRING_TOP_R, tab_base_z)
        .lineTo(-KEYRING_TOP_R, KEYRING_CENTER_Z)
        .threePointArc((0, KEYRING_CENTER_Z + KEYRING_TOP_R), (KEYRING_TOP_R, KEYRING_CENTER_Z))
        .lineTo(KEYRING_TOP_R, tab_base_z)
        .close()
        .extrude(KEYRING_T)
    )
    cap = cap.union(tab)

    # Sequential cut: teardrop keyring hole
    hole = _teardrop_cutter(KEYRING_HOLE_D / 2.0, KEYRING_T + 4.0, KEYRING_CENTER_Z)
    cap = cap.cut(hole)

    return cap


def build_assembly(body: cq.Workplane, cap: cq.Workplane) -> cq.Compound:
    """Position cap screwed all the way onto body (seated at BODY_BARREL_H)."""
    cap_seated = cap.translate((0, 0, BODY_BARREL_H))
    return cq.Compound.makeCompound([body.val(), cap_seated.val()])
