// Copyright 2026:
//   JaiaRobotics LLC
// File authors:
//   Toby Schneider <toby@gobysoft.org>
//   Ed Sanville <edsanville@gmail.com>
//
//
// This file is part of the JaiaBot Project Binaries
// ("The Jaia Binaries").
//
// The Jaia Binaries are free software: you can redistribute them and/or modify
// them under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 2 of the License, or
// (at your option) any later version.
//
// The Jaia Binaries are distributed in the hope that they will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with the Jaia Binaries.  If not, see <http://www.gnu.org/licenses/>.

#ifdef JAIABOT_MISSION_MANAGER_FWD_DECL
struct ReacquireGPS;
#else
struct ReacquireGPS
    : boost::statechart::state<ReacquireGPS, Dive>,
      Notify<ReacquireGPS, protobuf::IN_MISSION__UNDERWAY__TASK__DIVE__REACQUIRE_GPS,
             protobuf::SETPOINT_STOP>
{
    using StateBase = boost::statechart::state<ReacquireGPS, Dive>;

    // Dive::ReacquireGPS
    ReacquireGPS(typename StateBase::my_context c) : StateBase(c)
    {
        const int timeout_seconds = this->cfg().reacquire_gps_timeout();
        has_timeout_ = timeout_seconds > 0;
        if (has_timeout_)
            timeout_ = goby::time::SteadyClock::now() + std::chrono::seconds(timeout_seconds);

        if (this->app().is_test_mode(config::MissionManager::ENGINEERING_TEST__INDOOR_MODE__NO_GPS))
        {
            // in indoor mode, simply post that we've received a fix
            // (even though we haven't as there's no GPS)
            post_event(statechart::EvGPSFix());
        }
        else
        {
            this->machine().insert_warning(WARNING__MISSION__DATA__GPS_FIX_DEGRADED);
        }
    }

    ~ReacquireGPS()
    {
        end_time_ = goby::time::SystemClock::now<goby::time::MicroTime>();
        context<Dive>().dive_packet().set_duration_to_acquire_gps_with_units(end_time_ -
                                                                             start_time_);
        this->machine().erase_warning(WARNING__MISSION__DATA__GPS_FIX_DEGRADED);
    }

    void loop(const EvLoop&)
    {
        if (!has_timeout_ || goby::time::SteadyClock::now() < timeout_)
            return;

        goby::glog.is_verbose() &&
            goby::glog << "Post-dive GPS reacquisition timed out after "
                       << this->cfg().reacquire_gps_timeout()
                       << " seconds; continuing to surface drift without a GPS fix" << std::endl;

        this->post_event(statechart::EvGPSTimeout());
    }

    void gps(const EvVehicleGPS& ev)
    {
        last_gps_time_ = goby::time::SteadyClock::now();

        if ((ev.hdop <= this->machine().after_dive_hdop_req()) &&
            (ev.pdop <= this->machine().after_dive_pdop_req()))
        {
            // Increment gps fix checks until we are > the threshold for confirming gps fix
            if (gps_fix_check_incr_ < (this->machine().after_dive_gps_fix_checks() - 1))
            {
                goby::glog.is_debug1() &&
                    goby::glog << "GPS has a good fix, but has not "
                                  "reached threshold for total checks"
                                  " "
                               << gps_fix_check_incr_ << " < "
                               << (this->machine().after_dive_gps_fix_checks() - 1) << std::endl;
                // Increment until we reach total gps fix checks
                gps_fix_check_incr_++;
            }
            else
            {
                goby::glog.is_debug1() &&
                    goby::glog << "GPS has a good fix, Post EvGPSFix, hdop is " << ev.hdop
                               << " <= " << this->machine().after_dive_hdop_req() << ", pdop is "
                               << ev.pdop << " <= " << this->machine().after_dive_pdop_req()
                               << " Reset incr for gps degraded fix" << std::endl;

                goby::glog.is_debug2() &&
                    goby::glog << "Reached Min depth: "
                               << context<Task>().task_packet().dive().reached_min_depth()
                               << std::endl;

                if (context<Task>().task_packet().dive().reached_min_depth())
                {
                    context<InMission>().resume_after_srp_egress();
                    this->post_event(EvBottomDepthAbort());
                }
                else
                {
                    // Post Event for gps fix
                    this->post_event(statechart::EvGPSFix());
                }
            }
        }
        else
        {
            // Reset gps fix incrementor
            gps_fix_check_incr_ = 0;
        }
    }

    // A wrong "surfaced" decision (a bad depth reading, or PoweredAscent's not-vertical exit
    // with the bot pinned on its side) would otherwise leave the bot waiting here under water.
    void depth(const EvVehicleDepth& ev)
    {
        if (!watching_depth_)
            return;

        const auto& cfg = this->cfg();
        const double below_waterline = ev.sensor_depth.value() - cfg.pressure_sensor_to_waterline();
        recent_submerged_.push_back(
            below_waterline > cfg.dive_surface_eps() + cfg.dive_reacquire_gps_submerged_margin());
        while (recent_submerged_.size() > cfg.dive_reacquire_gps_depth_window())
            recent_submerged_.pop_front();
        if (recent_submerged_.size() < cfg.dive_reacquire_gps_depth_window())
            return;

        const auto submerged = std::count(recent_submerged_.begin(), recent_submerged_.end(), true);
        if (2 * submerged <= static_cast<long>(recent_submerged_.size()))
            return;

        // sky data with HDOP and PDOP needs the antenna out of the water, so a depth sensor stuck
        // reading deep while the bot floats can't trigger this
        if (last_gps_time_ &&
            goby::time::SteadyClock::now() - *last_gps_time_ <
                std::chrono::duration_cast<goby::time::SteadyClock::duration>(
                    std::chrono::duration<double>(cfg.dive_reacquire_gps_no_gps_time())))
            return;

        watching_depth_ = false;
        auto& dive = context<Dive>();
        using seconds = std::chrono::duration<double>;
        const double powered_ascent_s =
            std::chrono::duration_cast<seconds>(dive.powered_ascent_time()).count();
        if (powered_ascent_s >= cfg.dive_reacquire_gps_max_powered_ascent_time())
        {
            goby::glog.is_warn() && goby::glog
                                        << "ReacquireGPS: still under water (" << below_waterline
                                        << " m below the waterline) after " << powered_ascent_s
                                        << " s of powered ascent; waiting for GPS" << std::endl;
            dive.dive_packet().set_still_submerged_after_retries(true);
            return;
        }

        dive.add_still_submerged_return();
        goby::glog.is_warn() && goby::glog << "ReacquireGPS: still under water (" << below_waterline
                                           << " m below the waterline, no GPS), powered ascent "
                                           << "return " << dive.still_submerged_returns() << " ("
                                           << powered_ascent_s << " of "
                                           << cfg.dive_reacquire_gps_max_powered_ascent_time()
                                           << " s of powered ascent used)" << std::endl;
        post_event(EvStillSubmerged());
    }

    using reactions = boost::mpl::list<
        boost::statechart::in_state_reaction<EvVehicleGPS, ReacquireGPS, &ReacquireGPS::gps>,
        boost::statechart::in_state_reaction<EvVehicleDepth, ReacquireGPS, &ReacquireGPS::depth>,
        boost::statechart::transition<EvStillSubmerged, PoweredAscent>,
        boost::statechart::transition<EvGPSTimeout, SurfaceDrift>,
        boost::statechart::in_state_reaction<EvLoop, ReacquireGPS, &ReacquireGPS::loop>,
        boost::statechart::transition<EvBottomDepthAbort, ConstantHeading>,
        boost::statechart::transition<EvGPSFix, SurfaceDrift>>;

  private:
    goby::time::MicroTime start_time_{goby::time::SystemClock::now<goby::time::MicroTime>()},
        end_time_;
    int gps_fix_check_incr_{0};
    bool has_timeout_{false};
    goby::time::SteadyClock::time_point timeout_;

    bool watching_depth_{true};
    std::deque<bool> recent_submerged_;
    boost::optional<goby::time::SteadyClock::time_point> last_gps_time_;
};
#endif
