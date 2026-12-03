#ifndef JAIABOT_UTILS_HELM_POINT_H
#define JAIABOT_UTILS_HELM_POINT_H

#include <cmath>
#include <sstream>
#include <string>

#include <boost/optional.hpp>

namespace jaiabot
{
namespace utils
{
struct HelmPoint
{
    double x;
    double y;
};

/// \brief The point in a single-point BHV_Waypoint point list, as its $[POINTS] macro
/// expands: "pts={x,y}"
///
/// \return boost::none for anything else, including a list of more than one point
inline boost::optional<HelmPoint> parse_helm_point(const std::string& points)
{
    const std::string prefix = "pts={";
    if (points.size() <= prefix.size() + 1 || points.compare(0, prefix.size(), prefix) != 0 ||
        points.back() != '}')
        return boost::none;

    std::istringstream vertex(points.substr(prefix.size(), points.size() - prefix.size() - 1));
    HelmPoint point;
    char comma;
    if (!(vertex >> point.x >> comma >> point.y) || comma != ',')
        return boost::none;

    vertex >> std::ws;
    if (!vertex.eof())
        return boost::none;

    return point;
}

inline bool same_helm_point(const HelmPoint& a, const HelmPoint& b, double tolerance)
{
    return std::hypot(a.x - b.x, a.y - b.y) <= tolerance;
}

} // namespace utils
} // namespace jaiabot

#endif
