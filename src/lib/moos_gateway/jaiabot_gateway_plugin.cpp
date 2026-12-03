#include <goby/zeromq/application/multi_thread.h>

#include "jaiabot_gateway_plugin.h"

using goby::glog;

extern "C"
{
    void goby3_moos_gateway_load(
        goby::zeromq::MultiThreadApplication<goby::apps::moos::protobuf::GobyMOOSGatewayConfig>*
            handler)
    {
        handler->launch_thread<jaiabot::moos::AllMessagesForLoggingTranslation>();
        handler->launch_thread<jaiabot::moos::IvPHelmTranslation>();
    }

    void goby3_moos_gateway_unload(
        goby::zeromq::MultiThreadApplication<goby::apps::moos::protobuf::GobyMOOSGatewayConfig>*
            handler)
    {
        handler->join_thread<jaiabot::moos::IvPHelmTranslation>();
        handler->join_thread<jaiabot::moos::AllMessagesForLoggingTranslation>();
    }
}

void jaiabot::moos::IvPHelmTranslation::publish_bhv_update(
    const protobuf::IvPBehaviorUpdate& update)
{
    // if we're waiting for the new NAV_* to be published post datum update,
    // hold back on publishing this update until we get a new NAV_X
    if (pending_datum_update_)
    {
        glog.is_debug1() &&
            glog << "Waiting on NAV_* to be republished before writing a new IvPBehaviorUpdate"
                 << std::endl;
        pending_bhv_update_.reset(new protobuf::IvPBehaviorUpdate(update));
        return;
    }

    glog.is_debug1() && glog << "Processing IvPBehaviorUpdate: " << update.ShortDebugString()
                             << std::endl;

    // we don't want the Helm in Park ever
    moos().comms().Notify("MOOS_MANUAL_OVERRIDE", "false");

    switch (update.behavior_case())
    {
        case protobuf::IvPBehaviorUpdate::kTransit:
        {
            if (update.transit().active())
            {
                std::stringstream update_ss;
                update_ss << "point=" << update.transit().x() << "," << update.transit().y()
                          << "#speed=" << update.transit().speed()
                          << "#slip_radius=" << update.transit().slip_radius();
                moos().comms().Notify("JAIABOT_TRANSIT_UPDATES", update_ss.str());
            }

            // order matters!
            //   post after JAIABOT_TRANSIT_UPDATES to ensure new waypoint
            //   is loaded before the behavior becomes active
            moos().comms().Notify("JAIABOT_WAYPOINT_ACTIVE",
                                  update.transit().active() ? "true" : "false");

            break;
        }

        case protobuf::IvPBehaviorUpdate::kStationkeep:
        {
            std::stringstream update_ss;
            if (update.stationkeep().active())
            {
                if (update.stationkeep().center_activate())
                    update_ss << "center_activate=true";
                else
                    update_ss << "center_activate=false#station_pt=" << update.stationkeep().x()
                              << "," << update.stationkeep().y();

                update_ss << "#outer_speed=" << update.stationkeep().outer_speed()
                          << "#transit_speed=" << update.stationkeep().transit_speed();
                moos().comms().Notify("JAIABOT_STATIONKEEP_UPDATES", update_ss.str());
            }

            moos().comms().Notify("JAIABOT_STATIONKEEP_ACTIVE",
                                  update.stationkeep().active() ? "true" : "false");

            break;
        }

        case protobuf::IvPBehaviorUpdate::kConstantHeading:
        {
            glog.is_verbose() && glog << "kConstantHeading: " << update.ShortDebugString()
                                      << std::endl;
            std::stringstream update_ss;
            if (update.constantheading().active())
            {
                update_ss << "heading=" << update.constantheading().heading();
                moos().comms().Notify("JAIABOT_CONSTANTHEADING_UPDATES", update_ss.str());
            }

            moos().comms().Notify("JAIABOT_CONSTANTHEADING_ACTIVE",
                                  update.constantheading().active() ? "true" : "false");

            break;
        }

        case protobuf::IvPBehaviorUpdate::kConstantSpeed:
        {
            glog.is_verbose() && glog << "kConstantSpeed: " << update.ShortDebugString()
                                      << std::endl;
            std::stringstream update_ss;
            if (update.constantspeed().active())
            {
                update_ss << "speed=" << update.constantspeed().speed();
                moos().comms().Notify("JAIABOT_CONSTANTSPEED_UPDATES", update_ss.str());
            }

            moos().comms().Notify("JAIABOT_CONSTANTSPEED_ACTIVE",
                                  update.constantspeed().active() ? "true" : "false");

            break;
        }

        case protobuf::IvPBehaviorUpdate::kTrail:
        {
            glog.is_verbose() && glog << "kTrail: " << update.ShortDebugString() << std::endl;
            std::stringstream update_ss;
            if (update.trail().active())
            {
                update_ss << "contact=CONTACT_" << update.trail().param().contact()
                          << "#trail_angle=" << update.trail().param().angle()
                          << "#trail_angle_type="
                          << (update.trail().param().angle_relative() ? "relative" : "absolute")
                          << "#trail_range=" << update.trail().param().range();
                moos().comms().Notify("JAIABOT_TRAIL_UPDATES", update_ss.str());
            }

            moos().comms().Notify("JAIABOT_TRAIL_ACTIVE",
                                  update.trail().active() ? "true" : "false");

            break;
        }

        case protobuf::IvPBehaviorUpdate::kContact:
        {
            glog.is_verbose() && glog << "kContact: " << update.ShortDebugString() << std::endl;
            std::stringstream update_ss;
            update_ss << "NAME=CONTACT_" << update.contact().contact()
                      << ",TIME=" << static_cast<std::uint64_t>(MOOSTime())
                      << ",X=" << update.contact().x() << ",Y=" << update.contact().y()
                      << ",SPD=" << update.contact().speed()
                      << ",HDG=" << update.contact().heading_or_cog();
            moos().comms().Notify("NODE_REPORT", update_ss.str());
            break;
        }

        case protobuf::IvPBehaviorUpdate::BEHAVIOR_NOT_SET: break;
    }
}

void jaiabot::moos::IvPHelmTranslation::expect_transit_complete(
    const protobuf::IvPBehaviorUpdate& update)
{
    if (update.behavior_case() != protobuf::IvPBehaviorUpdate::kTransit)
        return;

    if (update.transit().active())
        expected_transit_point_ = utils::HelmPoint{update.transit().x(), update.transit().y()};
    else
        expected_transit_point_ = boost::none;
}

bool jaiabot::moos::IvPHelmTranslation::accept_transit_complete(const std::string& completed_points)
{
    auto completed = utils::parse_helm_point(completed_points);
    if (!completed)
    {
        if (!warned_unnamed_transit_complete_)
        {
            glog.is_warn() &&
                glog << "JAIABOT_TRANSIT_COMPLETE does not name the point it completed (\""
                     << completed_points << "\"); forwarding every one, so a repeat can skip a goal"
                     << std::endl;
            warned_unnamed_transit_complete_ = true;
        }
        return true;
    }

    if (!expected_transit_point_ ||
        !utils::same_helm_point(*completed, *expected_transit_point_, transit_point_tolerance_m_))
    {
        glog.is_debug1() && glog << "Ignoring JAIABOT_TRANSIT_COMPLETE for " << completed_points
                                 << ": not the transit in progress" << std::endl;
        return false;
    }

    expected_transit_point_ = boost::none;
    return true;
}
