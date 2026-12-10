"""Ports of the turf.js 7.4 functions the JCC survey planner uses, operation for operation, so
lanes and points land where the JCC puts them. The JCC offsets lanes along rhumb lines but
measures and walks them along great circles, so both kinds are here.

pyturf 0.6.14 can't stand in for them: its along ignores units, along and destination round
coordinates to 6 decimal places (about 0.1 m), and it has no transformTranslate.

Positions are (lon, lat) tuples in degrees, the GeoJSON order turf uses. Distances are meters.
"""

import math

EARTH_RADIUS = 6371008.8


def _to_radians(degrees):
    return math.fmod(degrees, 360) * math.pi / 180


def _to_degrees(radians):
    return math.fmod(radians, 2 * math.pi) * 180 / math.pi


def _meters(length):
    # turf converts meters to meters through radians, which can move the last bit
    return (length / EARTH_RADIUS) * EARTH_RADIUS


def distance(start, end):
    """Great-circle (haversine) distance between two positions, as turf.distance."""
    d_lat = _to_radians(end[1] - start[1])
    d_lon = _to_radians(end[0] - start[0])
    lat1 = _to_radians(start[1])
    lat2 = _to_radians(end[1])
    a = math.pow(math.sin(d_lat / 2), 2) + math.pow(math.sin(d_lon / 2), 2) * math.cos(lat1) * math.cos(lat2)
    return 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a)) * EARTH_RADIUS


def bearing(start, end):
    """Initial great-circle bearing from start to end in degrees, -180 to 180, as turf.bearing."""
    lon1 = _to_radians(start[0])
    lon2 = _to_radians(end[0])
    lat1 = _to_radians(start[1])
    lat2 = _to_radians(end[1])
    a = math.sin(lon2 - lon1) * math.cos(lat2)
    b = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(lon2 - lon1)
    return _to_degrees(math.atan2(a, b))


def destination(origin, length, bearing_degrees):
    """Position reached by following a great circle from origin, as turf.destination."""
    lon1 = _to_radians(origin[0])
    lat1 = _to_radians(origin[1])
    bearing_radians = _to_radians(bearing_degrees)
    radians = length / EARTH_RADIUS
    lat2 = math.asin(
        math.sin(lat1) * math.cos(radians) + math.cos(lat1) * math.sin(radians) * math.cos(bearing_radians))
    lon2 = lon1 + math.atan2(
        math.sin(bearing_radians) * math.sin(radians) * math.cos(lat1),
        math.cos(radians) - math.sin(lat1) * math.sin(lat2))
    return (_to_degrees(lon2), _to_degrees(lat2))


def rhumb_bearing(start, end):
    """Rhumb-line bearing from start to end in degrees, -180 to 180, as turf.rhumbBearing."""
    phi1 = _to_radians(start[1])
    phi2 = _to_radians(end[1])
    delta_lambda = _to_radians(end[0] - start[0])
    if delta_lambda > math.pi:
        delta_lambda -= 2 * math.pi
    if delta_lambda < -math.pi:
        delta_lambda += 2 * math.pi
    delta_psi = math.log(math.tan(phi2 / 2 + math.pi / 4) / math.tan(phi1 / 2 + math.pi / 4))
    theta = math.atan2(delta_lambda, delta_psi)
    bearing360 = math.fmod(_to_degrees(theta) + 360, 360)
    return -(360 - bearing360) if bearing360 > 180 else bearing360


def rhumb_destination(origin, length, bearing_degrees):
    """Position reached by following a rhumb line from origin, as turf.rhumbDestination."""
    meters = _meters(abs(length))
    if length < 0:
        meters = -meters
    delta = meters / EARTH_RADIUS
    lambda1 = origin[0] * math.pi / 180
    phi1 = _to_radians(origin[1])
    theta = _to_radians(bearing_degrees)
    delta_phi = delta * math.cos(theta)
    phi2 = phi1 + delta_phi
    if abs(phi2) > math.pi / 2:
        phi2 = math.pi - phi2 if phi2 > 0 else -math.pi - phi2
    delta_psi = math.log(math.tan(phi2 / 2 + math.pi / 4) / math.tan(phi1 / 2 + math.pi / 4))
    q = delta_phi / delta_psi if abs(delta_psi) > 1e-11 else math.cos(phi1)
    lambda2 = lambda1 + delta * math.sin(theta) / q
    lon = math.fmod(lambda2 * 180 / math.pi + 540, 360) - 180
    lat = phi2 * 180 / math.pi
    if lon - origin[0] > 180:
        lon -= 360
    elif origin[0] - lon > 180:
        lon += 360
    return (lon, lat)


def translate(line, length, direction):
    """Moves every position of a line along a rhumb line, as turf.transformTranslate."""
    if length == 0:
        return list(line)
    if length < 0:
        length = -length
        direction = direction + 180
    return [rhumb_destination(position, length, direction) for position in line]


def line_length(line):
    """Great-circle length of a line, as turf.length."""
    return sum(distance(line[i], line[i + 1]) for i in range(len(line) - 1))


def along(line, length):
    """Position the given great-circle distance along a line, as turf.along."""
    travelled = 0
    for i in range(len(line)):
        if length >= travelled and i == len(line) - 1:
            break
        if travelled >= length:
            overshot = length - travelled
            if not overshot:
                return line[i]
            direction = bearing(line[i], line[i - 1]) - 180
            return destination(line[i], overshot, direction)
        travelled += distance(line[i], line[i + 1])
    return line[-1]
