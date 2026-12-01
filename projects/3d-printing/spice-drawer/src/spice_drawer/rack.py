"""Honeycomb locator rings for 60 mm spice jars.

Columns run front to back, staggered half a jar, so eight fit across the 19 in drawer. Even
columns hold five jars and odd columns four: 36 rings. The rack prints as four tiles, two of each
shape; each ring belongs to one tile and the faces between tiles are trimmed to leave a seam.
"""

from __future__ import annotations

import math

import cadquery as cq

JAR_D = 60.0
RING_ID = 61.6
RING_OD = 65.6
PITCH = 64.5
HEIGHT = 12.0  # the jar's recessed base is the bottom 5 mm; the ring grips the 7 mm above it
LEAD_IN = 1.0
SEAM_GAP = 0.25  # per side

COLUMNS = 8
FRONT_ROWS = {0: 3, 1: 2}  # rings per column in the front tile, by column parity
ROWS = {0: 5, 1: 4}

COLUMN_DX = PITCH * math.cos(math.radians(30))
FACE_ANGLES = (30, 90, 150, 210, 270, 330)


def _centre(col: int, row: int) -> tuple[float, float]:
    return col * COLUMN_DX, (row + 0.5 * (col % 2)) * PITCH


def _cells(band: str) -> list[tuple[int, int]]:
    """The (column, row) cells of one tile: four columns, front or back band."""
    cells = []
    for col in range(COLUMNS // 2):
        parity = col % 2
        rows = range(FRONT_ROWS[parity]) if band == "front" else range(FRONT_ROWS[parity], ROWS[parity])
        cells += [(col, row) for row in rows]
    return cells


def _cell_outline(centre: tuple[float, float], neighbours: set[tuple[float, float]]) -> list[tuple[float, float]]:
    """The hexagon this ring may occupy: shared faces with tile-mates stay whole, the rest give way."""
    cx, cy = centre
    lines = []
    for angle in FACE_ANGLES:
        nx, ny = math.cos(math.radians(angle)), math.sin(math.radians(angle))
        mate = (round(cx + PITCH * nx, 6), round(cy + PITCH * ny, 6)) in neighbours
        lines.append((nx, ny, PITCH / 2 if mate else PITCH / 2 - SEAM_GAP))
    pts = []
    for (n1x, n1y, a1), (n2x, n2y, a2) in zip(lines, lines[1:] + lines[:1]):
        det = n1x * n2y - n1y * n2x
        pts.append((cx + (a1 * n2y - a2 * n1y) / det, cy + (n1x * a2 - n2x * a1) / det))
    return pts


def _bore(x: float, y: float) -> cq.Solid:
    straight = cq.Solid.makeCylinder(RING_ID / 2, HEIGHT + 2, cq.Vector(x, y, -1))
    cone = cq.Solid.makeCone(RING_ID / 2, RING_ID / 2 + LEAD_IN + 0.01, LEAD_IN + 0.01, cq.Vector(x, y, HEIGHT - LEAD_IN))
    return straight.fuse(cone)


def tile(band: str) -> cq.Workplane:
    cells = _cells(band)
    centres = [_centre(c, r) for c, r in cells]
    keys = {(round(x, 6), round(y, 6)) for x, y in centres}
    body = None
    for x, y in centres:
        hexagon = cq.Workplane("XY").polyline(_cell_outline((x, y), keys)).close().extrude(HEIGHT)
        disk = cq.Workplane("XY").center(x, y).circle(RING_OD / 2).extrude(HEIGHT)
        cell = hexagon.intersect(disk)
        body = cell if body is None else body.union(cell)
    for x, y in centres:
        body = body.cut(cq.Workplane("XY").add(_bore(x, y)))
    return body
