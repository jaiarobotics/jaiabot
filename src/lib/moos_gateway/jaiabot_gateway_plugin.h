#ifndef JAIABOT_LIB_MOOS_GATEWAY_H
#define JAIABOT_LIB_MOOS_GATEWAY_H

#include <goby/moos/middleware/moos_plugin_translator.h>
#include <goby/moos/protobuf/moos_gateway_config.pb.h>

#include <goby/middleware/frontseat/groups.h>
#include <goby/middleware/protobuf/frontseat_data.pb.h>
#include <goby/time/steady_clock.h>
#include <goby/util/geodesy.h>

#include <boost/optional.hpp>

#include "jaiabot/groups.h"
#include "jaiabot/messages/mission.pb.h"
#include "jaiabot/messages/moos.pb.h"

#include "jaiabot/moos_gateway/jaiabot_gateway_config.pb.h"
namespace jaiabot
{
namespace moos
{
class IvPHelmTranslation : public goby::moos::Translator
{
  public:
    IvPHelmTranslation(const goby::apps::moos::protobuf::GobyMOOSGatewayConfig& cfg)
        : goby::moos::Translator(cfg)
    {
        // after a datum change, hold IvPBehaviorUpdates until the helm's NAV_* are in the new
        // frame: a point sent earlier is compared with the bot's old position, and the first goal
        // (the datum) completes at once if that old position is near the origin
        goby().interprocess().subscribe<goby::middleware::groups::datum_update>(
            [this](const goby::middleware::protobuf::DatumUpdate& datum_update)
            {
                goby::glog.is_debug1() && goby::glog << "Datum update received." << std::endl;
                change_datum(
                    {datum_update.datum().lat_with_units(), datum_update.datum().lon_with_units()});
            });
        goby().interprocess().subscribe<goby::middleware::frontseat::groups::node_status>(
            [this](const goby::middleware::frontseat::protobuf::NodeStatus& node_status)
            {
                const auto& fix = node_status.global_fix();
                if (fix.has_lat() && fix.has_lon() && (fix.lat() != 0 || fix.lon() != 0))
                    latest_fix_ = goby::util::UTMGeodesy::LatLonPoint{fix.lat_with_units(),
                                                                      fix.lon_with_units()};
            });
        moos().add_buffer("NAV_Y");
        moos().add_trigger(
            "NAV_X",
            [this](const CMOOSMsg& msg)
            {
                if (pending_datum_update_ &&
                    !helm_nav_in_datum(msg.GetDouble(), moos().buffer()["NAV_Y"].GetDouble()))
                    return;

                pending_datum_update_ = false;
                if (pending_bhv_update_)
                {
                    goby::glog.is_debug1() && goby::glog
                                                  << "NAV_* in the new datum, flushing pending "
                                                     "IvPBehaviorUpdate"
                                                  << std::endl;

                    publish_bhv_update(*pending_bhv_update_);
                    pending_bhv_update_.reset();
                }
            });

        goby().interprocess().subscribe<jaiabot::groups::mission_ivp_behavior_update>(
            [this](const protobuf::IvPBehaviorUpdate& update)
            {
                // a thread drains its subscriptions by type, not arrival, so the DatumUpdate
                // published just before this can be processed after it
                if (update.transit().has_datum())
                    change_datum({update.transit().datum().lat_with_units(),
                                  update.transit().datum().lon_with_units()});
                publish_bhv_update(update);
            });

        goby().interprocess().subscribe<jaiabot::groups::mission_report>(
            [this](const protobuf::MissionReport& report) {
                moos().comms().Notify("JAIABOT_MISSION_STATE",
                                      jaiabot::protobuf::MissionState_Name(report.state()));
            });
        moos().add_trigger("JAIABOT_TRANSIT_COMPLETE", [this](const CMOOSMsg& msg) {
            if (msg.GetString() == "true")
            {
                protobuf::IvPBehaviorReport report;
                report.mutable_transit()->set_waypoint_reached(true);
                goby().interprocess().publish<jaiabot::groups::mission_ivp_behavior_report>(report);
            }
        });
    }

  private:
    void publish_bhv_update(const protobuf::IvPBehaviorUpdate& update);
    bool helm_nav_in_datum(double nav_x, double nav_y);
    void change_datum(const goby::util::UTMGeodesy::LatLonPoint& datum);

  private:
    bool pending_datum_update_{false};
    std::unique_ptr<protobuf::IvPBehaviorUpdate> pending_bhv_update_;
    goby::time::SteadyClock::time_point datum_update_time_;
    std::unique_ptr<goby::util::UTMGeodesy> datum_geodesy_;
    boost::optional<goby::util::UTMGeodesy::LatLonPoint> latest_fix_;
    // a few NodeStatus periods of travel, well short of any datum shift that matters
    static constexpr double helm_nav_tolerance_m_{3.0};
    // GPS lost just as a mission starts must not hold the mission forever
    static constexpr std::chrono::seconds max_datum_wait_{10};

}; // namespace moos

class AllMessagesForLoggingTranslation : public goby::moos::Translator
{
  public:
    AllMessagesForLoggingTranslation(const goby::apps::moos::protobuf::GobyMOOSGatewayConfig& cfg)
        : goby::moos::Translator(cfg),
          jaiabot_cfg_(cfg.GetExtension(jaiabot::protobuf::jaiabot_gateway_config)),
          omit_var_(jaiabot_cfg_.logging_omit_var_regex()),
          omit_app_(jaiabot_cfg_.logging_omit_app_regex())
    {
        moos().add_wildcard_trigger(
            "*", "*",
            [this](const CMOOSMsg& msg)
            {
                if (jaiabot_cfg_.has_logging_omit_var_regex() &&
                    std::regex_match(msg.m_sKey, omit_var_))
                    return;
                if (jaiabot_cfg_.has_logging_omit_app_regex() &&
                    std::regex_match(msg.m_sSrc, omit_app_))
                    return;

                protobuf::MOOSMessage pb_msg;
                pb_msg.set_type(static_cast<protobuf::MOOSMessage::Type>(msg.m_cDataType));
                pb_msg.set_key(msg.m_sKey);
                switch (pb_msg.type())
                {
                    case protobuf::MOOSMessage::TYPE_DOUBLE: pb_msg.set_dvalue(msg.m_dfVal); break;
                    case protobuf::MOOSMessage::TYPE_STRING: pb_msg.set_svalue(msg.m_sVal); break;
                    case protobuf::MOOSMessage::TYPE_BINARY_STRING:
                        pb_msg.set_bvalue(msg.m_sVal);
                        break;
                }
                pb_msg.set_unixtime(msg.m_dfTime);
                pb_msg.set_id(msg.m_nID);
                pb_msg.set_source(msg.m_sSrc);
                pb_msg.set_source_aux(msg.m_sSrcAux);
                pb_msg.set_community(msg.m_sOriginatingCommunity);
                interprocess().publish<jaiabot::groups::moos>(pb_msg);
            });
    }

  private:
    const jaiabot::protobuf::MOOSGatewayConfig jaiabot_cfg_;
    std::regex omit_var_;
    std::regex omit_app_;
};

} // namespace moos
} // namespace jaiabot

#endif
