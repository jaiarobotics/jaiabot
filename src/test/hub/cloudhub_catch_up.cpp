#define BOOST_TEST_MODULE jaiabot_test_hub_cloudhub_catch_up
#include <boost/test/included/unit_test.hpp>

#include "jaiabot/hub/cloudhub_catch_up.h"

namespace jaiabot
{
namespace hub
{
using Action = CloudHubCatchUp::Action;
using Dir = CloudHubCatchUp::Dir;
using Outcome = CloudHubCatchUp::Outcome;
using State = CloudHubCatchUp::State;
using Files = std::vector<std::string>;

constexpr std::int64_t t0 = 1'800'000'000;
constexpr bool chosen = true;
constexpr bool not_chosen = false;

CloudHubCatchUp::Step take(CloudHubCatchUp& catch_up, Action action, Dir dir, Files files = {})
{
    auto step = catch_up.next();
    BOOST_REQUIRE(step);
    BOOST_CHECK(step->action == action);
    BOOST_CHECK(step->dir == dir);
    BOOST_CHECK(step->files == files);
    return *step;
}

void run(CloudHubCatchUp& catch_up, Action action, Dir dir, std::uint64_t bytes = 0,
         Files files = {})
{
    take(catch_up, action, dir, files);
    catch_up.finished(Outcome::SUCCESS, action == Action::MEASURE
                                            ? std::optional<std::uint64_t>(bytes)
                                            : std::nullopt);
}

void run_rest(CloudHubCatchUp& catch_up, std::uint64_t minimal = 1, std::uint64_t offload = 1)
{
    run(catch_up, Action::MEASURE, Dir::MINIMAL, minimal);
    run(catch_up, Action::MEASURE, Dir::OFFLOAD, offload);
    if (minimal)
        run(catch_up, Action::UPLOAD, Dir::MINIMAL);
    if (offload)
        run(catch_up, Action::UPLOAD, Dir::OFFLOAD);
}

BOOST_AUTO_TEST_CASE(nothing_is_owed_until_requested)
{
    CloudHubCatchUp catch_up;
    BOOST_CHECK(catch_up.state() == State::NONE);
    BOOST_CHECK(!catch_up.ready());
    BOOST_CHECK(!catch_up.next());
    BOOST_CHECK(catch_up.serialize().empty());
}

BOOST_AUTO_TEST_CASE(a_hub_not_chosen_measures_then_sends_minimal_then_offloaded_logs)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, not_chosen, t0);
    BOOST_CHECK(catch_up.state() == State::QUEUED);
    BOOST_CHECK(catch_up.ready());

    take(catch_up, Action::MEASURE, Dir::MINIMAL);
    BOOST_CHECK(catch_up.state() == State::MEASURING);
    BOOST_CHECK(!catch_up.ready());
    BOOST_CHECK(!catch_up.next());
    catch_up.finished(Outcome::SUCCESS, 5'000'000);

    run(catch_up, Action::MEASURE, Dir::OFFLOAD, 3'000'000);
    BOOST_CHECK_EQUAL(catch_up.bytes_left(), 8'000'000);

    take(catch_up, Action::UPLOAD, Dir::MINIMAL);
    BOOST_CHECK(catch_up.state() == State::UPLOADING);
    catch_up.finished(Outcome::SUCCESS);
    BOOST_CHECK_EQUAL(catch_up.bytes_left(), 3'000'000);
    BOOST_CHECK_EQUAL(catch_up.bytes_sent(), 5'000'000);

    run(catch_up, Action::UPLOAD, Dir::OFFLOAD);
    BOOST_CHECK(catch_up.state() == State::DONE);
    BOOST_CHECK(!catch_up.owed());
    BOOST_CHECK_EQUAL(catch_up.bytes_left(), 0);
    BOOST_CHECK_EQUAL(catch_up.bytes_sent(), 8'000'000);
    BOOST_CHECK(!catch_up.next());
    BOOST_CHECK(catch_up.serialize().empty());
}

BOOST_AUTO_TEST_CASE(a_directory_with_nothing_to_send_is_not_uploaded)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, not_chosen, t0);
    run(catch_up, Action::MEASURE, Dir::MINIMAL, 0);
    run(catch_up, Action::MEASURE, Dir::OFFLOAD, 10);
    run(catch_up, Action::UPLOAD, Dir::OFFLOAD);
    BOOST_CHECK(catch_up.state() == State::DONE);
}

BOOST_AUTO_TEST_CASE(requests_before_a_pass_starts_share_it)
{
    CloudHubCatchUp catch_up;
    for (int bot_id : {1, 2, 3}) catch_up.request(bot_id, not_chosen, t0);
    run_rest(catch_up);
    BOOST_CHECK(!catch_up.next());
    BOOST_CHECK(catch_up.state() == State::DONE);
}

BOOST_AUTO_TEST_CASE(a_request_during_a_pass_adds_one_more)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, not_chosen, t0);
    run(catch_up, Action::MEASURE, Dir::MINIMAL, 1);
    catch_up.request(2, not_chosen, t0);
    catch_up.request(3, not_chosen, t0);
    run(catch_up, Action::MEASURE, Dir::OFFLOAD, 1);
    run(catch_up, Action::UPLOAD, Dir::MINIMAL);
    run(catch_up, Action::UPLOAD, Dir::OFFLOAD);
    BOOST_CHECK(catch_up.state() == State::QUEUED);

    run_rest(catch_up);
    BOOST_CHECK(!catch_up.next());
}

BOOST_AUTO_TEST_CASE(the_chosen_hub_sends_what_its_pull_delivered_first)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, chosen, t0);
    const Files delivered{"bot1_fleet1_a.goby", "bot1_fleet1_b.taskpacket"};
    catch_up.pull_finished(1, true, delivered);

    run(catch_up, Action::MEASURE, Dir::OFFLOAD, 7, delivered);
    run(catch_up, Action::UPLOAD, Dir::OFFLOAD, 0, delivered);
    BOOST_CHECK(catch_up.state() == State::QUEUED);
    run_rest(catch_up);
    BOOST_CHECK(catch_up.state() == State::DONE);
    BOOST_CHECK_EQUAL(catch_up.bytes_sent(), 9);
}

BOOST_AUTO_TEST_CASE(the_rest_runs_while_the_chosen_hub_waits_for_its_pull)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, chosen, t0);
    run(catch_up, Action::MEASURE, Dir::MINIMAL, 1);

    // the pull runs, interrupting the upload, and its logs go before the rest carries on
    take(catch_up, Action::MEASURE, Dir::OFFLOAD);
    catch_up.finished(Outcome::INCOMPLETE);
    const Files delivered{"bot1_fleet1_a.goby"};
    catch_up.pull_finished(1, true, delivered);

    run(catch_up, Action::MEASURE, Dir::OFFLOAD, 5, delivered);
    run(catch_up, Action::UPLOAD, Dir::OFFLOAD, 0, delivered);
    run_rest(catch_up);
    BOOST_CHECK(catch_up.state() == State::DONE);
}

BOOST_AUTO_TEST_CASE(the_catch_up_is_owed_until_the_chosen_hub_s_pull_finishes)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, chosen, t0);
    run_rest(catch_up);
    BOOST_CHECK(!catch_up.next());
    BOOST_CHECK(catch_up.owed());
    BOOST_CHECK(catch_up.state() == State::QUEUED);

    catch_up.pull_finished(1, false, {"bot1_fleet1_a.goby"});
    BOOST_CHECK(!catch_up.owed());
    BOOST_CHECK(catch_up.state() == State::DONE);
    BOOST_CHECK(!catch_up.next());
}

BOOST_AUTO_TEST_CASE(a_pull_of_another_bot_is_not_sent_first)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, chosen, t0);
    catch_up.pull_finished(2, true, {"bot2_fleet1_a.goby"});
    take(catch_up, Action::MEASURE, Dir::MINIMAL);
}

BOOST_AUTO_TEST_CASE(the_wait_for_a_pull_ends_once_the_bot_stops_listing_this_hub)
{
    CloudHubCatchUp::Config cfg;
    cfg.pull_grace_seconds = 600;
    CloudHubCatchUp catch_up(cfg);
    catch_up.request(1, chosen, t0);
    run_rest(catch_up);

    // the bot may not have the command yet
    catch_up.pull_not_pending(1, t0 + 599);
    BOOST_CHECK(catch_up.owed());
    catch_up.pull_not_pending(1, t0 + 600);
    BOOST_CHECK(!catch_up.owed());
}

BOOST_AUTO_TEST_CASE(the_wait_for_a_pull_has_a_limit)
{
    CloudHubCatchUp::Config cfg;
    cfg.pull_wait_limit_seconds = 86400;
    CloudHubCatchUp catch_up(cfg);
    catch_up.request(1, chosen, t0);
    run_rest(catch_up);
    catch_up.expire(t0 + 86399);
    BOOST_CHECK(catch_up.owed());
    catch_up.expire(t0 + 86400);
    BOOST_CHECK(!catch_up.owed());
}

BOOST_AUTO_TEST_CASE(an_interrupted_upload_measures_again_and_counts_what_went)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, not_chosen, t0);
    run(catch_up, Action::MEASURE, Dir::MINIMAL, 0);
    run(catch_up, Action::MEASURE, Dir::OFFLOAD, 1000);
    take(catch_up, Action::UPLOAD, Dir::OFFLOAD);
    catch_up.finished(Outcome::INCOMPLETE);
    BOOST_CHECK(catch_up.state() == State::QUEUED);

    run(catch_up, Action::MEASURE, Dir::OFFLOAD, 400);
    BOOST_CHECK_EQUAL(catch_up.bytes_sent(), 600);
    BOOST_CHECK_EQUAL(catch_up.bytes_left(), 400);
    run(catch_up, Action::UPLOAD, Dir::OFFLOAD);
    BOOST_CHECK_EQUAL(catch_up.bytes_sent(), 1000);
    BOOST_CHECK(catch_up.state() == State::DONE);
}

BOOST_AUTO_TEST_CASE(a_failed_step_is_tried_again_and_reports_why)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, not_chosen, t0);
    take(catch_up, Action::MEASURE, Dir::MINIMAL);
    catch_up.finished(Outcome::FAILURE, std::nullopt, "CloudHub unreachable over SSH");
    BOOST_CHECK(catch_up.state() == State::FAILED);
    BOOST_CHECK_EQUAL(catch_up.failure_reason(), "CloudHub unreachable over SSH");

    take(catch_up, Action::MEASURE, Dir::MINIMAL);
    BOOST_CHECK(catch_up.state() == State::MEASURING);
    catch_up.finished(Outcome::SUCCESS, 0);
    BOOST_CHECK(catch_up.failure_reason().empty());
    BOOST_CHECK(catch_up.state() == State::QUEUED);
}

BOOST_AUTO_TEST_CASE(a_new_catch_up_counts_what_it_sends_from_zero)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, not_chosen, t0);
    run_rest(catch_up, 10, 10);
    BOOST_CHECK_EQUAL(catch_up.bytes_sent(), 20);
    catch_up.request(1, not_chosen, t0 + 100);
    BOOST_CHECK_EQUAL(catch_up.bytes_sent(), 0);
    BOOST_CHECK(catch_up.state() == State::QUEUED);
}

BOOST_AUTO_TEST_CASE(what_is_owed_survives_a_restart)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, chosen, t0);
    catch_up.request(2, chosen, t0 + 5);
    const Files delivered{"bot1_fleet1_a.goby", "ctd archive/bot1 x.unb"};
    catch_up.pull_finished(1, true, delivered);
    take(catch_up, Action::MEASURE, Dir::OFFLOAD, delivered);

    CloudHubCatchUp restarted;
    restarted.restore(catch_up.serialize());
    BOOST_CHECK_EQUAL(restarted.serialize(), catch_up.serialize());
    BOOST_CHECK(restarted.owed());

    run(restarted, Action::MEASURE, Dir::OFFLOAD, 1, delivered);
    run(restarted, Action::UPLOAD, Dir::OFFLOAD, 0, delivered);
    run_rest(restarted);
    BOOST_CHECK(restarted.owed());

    const Files bot2{"bot2_fleet1_a.goby"};
    restarted.pull_finished(2, true, bot2);
    run(restarted, Action::MEASURE, Dir::OFFLOAD, 1, bot2);
    run(restarted, Action::UPLOAD, Dir::OFFLOAD, 0, bot2);
    BOOST_CHECK(!restarted.owed());
    BOOST_CHECK(restarted.serialize().empty());
}

BOOST_AUTO_TEST_CASE(a_restart_during_the_rest_starts_it_again)
{
    CloudHubCatchUp catch_up;
    catch_up.request(1, not_chosen, t0);
    run(catch_up, Action::MEASURE, Dir::MINIMAL, 1);

    CloudHubCatchUp restarted;
    restarted.restore(catch_up.serialize());
    run_rest(restarted);
    BOOST_CHECK(!restarted.owed());
}

BOOST_AUTO_TEST_CASE(changed_files_are_those_a_pull_created_or_changed)
{
    const DirListing before{{"a.goby", {100, 1}}, {"b.goby", {50, 2}}, {"c.goby", {10, 3}}};
    const DirListing after{{"a.goby", {100, 1}},
                           {"b.goby", {80, 2}},
                           {"c.goby", {10, 4}},
                           {"sub/d.taskpacket", {5, 5}}};
    BOOST_CHECK((changed_files(before, after) == Files{"b.goby", "c.goby", "sub/d.taskpacket"}));
}

} // namespace hub
} // namespace jaiabot
