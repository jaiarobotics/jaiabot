#define BOOST_TEST_MODULE jaiabot_test_utils_helm_point
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/utils/helm_point.h"

using jaiabot::utils::HelmPoint;
using jaiabot::utils::parse_helm_point;
using jaiabot::utils::same_helm_point;

BOOST_AUTO_TEST_CASE(ParsesSinglePoint)
{
    auto point = parse_helm_point("pts={120.4,-33.2}");
    BOOST_REQUIRE(point);
    BOOST_CHECK_CLOSE(point->x, 120.4, 1e-9);
    BOOST_CHECK_CLOSE(point->y, -33.2, 1e-9);
}

BOOST_AUTO_TEST_CASE(ParsesIntegerPoint)
{
    // doubleToStringX drops a trailing ".0"
    auto point = parse_helm_point("pts={0,-200}");
    BOOST_REQUIRE(point);
    BOOST_CHECK_EQUAL(point->x, 0);
    BOOST_CHECK_EQUAL(point->y, -200);
}

BOOST_AUTO_TEST_CASE(RejectsOtherValues)
{
    for (const auto& value : {"true", "", "pts={}", "pts={1.0}", "pts={1.0,2.0", "pts={1.0;2.0}",
                              "pts={1,2:3,4}", "pts={1,2,0,label}", "pts={a,b}"})
        BOOST_CHECK_MESSAGE(!parse_helm_point(value), "parsed '" << value << "'");
}

BOOST_AUTO_TEST_CASE(MatchesWithinTolerance)
{
    // the helm prints one decimal of the point it was sent
    HelmPoint sent{100.04, -199.96};
    BOOST_CHECK(same_helm_point(*parse_helm_point("pts={100,-200}"), sent, 1.0));
    BOOST_CHECK(!same_helm_point(*parse_helm_point("pts={0,-200}"), sent, 1.0));
}
