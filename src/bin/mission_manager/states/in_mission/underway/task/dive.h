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
struct Dive;
#else
struct Dive : boost::statechart::state<Dive, Task, dive::DivePrep>, AppMethodsAccess<Dive>
{
    using StateBase = boost::statechart::state<Dive, Task, dive::DivePrep>;

    Dive(typename StateBase::my_context c) : StateBase(c)
    {
        // we currently start at the surface
        quantity<si::length> depth = 0 * si::meters + current_dive().depth_interval_with_units();
        quantity<si::length> max_depth = current_dive().max_depth_with_units();

        // subtracting eps ensures we don't double up on the max_depth
        // when the interval divides evenly into max depth
        while (depth < max_depth - cfg().dive_depth_eps_with_units())
        {
            dive_depths_.push_back(depth);
            depth += current_dive().depth_interval_with_units();
        }
        // always add max_depth at the end
        dive_depths_.push_back(max_depth);
        dive_packet().set_depth_achieved(0);
        dive_packet().set_bottom_dive(false);

        // DivePrep starts it after the motor temperature check
        if (!motor_temperature_check_due())
            start_sampling();
    }

    // planned dives only: a manual (RC) dive starts right away
    bool motor_temperature_check_due()
    {
        return this->machine().motor_temperature_check().enabled() &&
               !context<Task>().has_manual_task();
    }

    void start_sampling()
    {
        if (sampling_started_)
            return;
        sampling_started_ = true;

        glog.is_debug1() && glog << group("task") << "Dive::Dive Starting Bottom Type Sampling"
                                 << std::endl;

        // Start bottom type sampling
        auto imu_command = IMUCommand();
        imu_command.set_type(IMUCommand::START_BOTTOM_TYPE_SAMPLING);
        this->interprocess().template publish<jaiabot::groups::imu>(imu_command);

        boost::optional<protobuf::MissionTask> current_task = context<Task>().current_task();
        // Is this a PAM task?
        bool start_pam_sensor = current_task ? current_task->start_pam() : false;

        if (start_pam_sensor)
        {
            context<InMission>().set_is_pam_recording(start_pam_sensor);
            // Start PAM recording
            auto pam_command = PamCommand();
            pam_command.set_type(PamCommand::CMD_START);
            this->interprocess().template publish<jaiabot::groups::pam>(pam_command);
        }
    }

    ~Dive()
    {
        // compute dive rate based on dz / (sum of dt while in PoweredDescent)
        quantity<si::time> dt(dive_duration_);
        quantity<si::length> dz(context<Dive>().dive_packet().depth_achieved_with_units());
        quantity<si::velocity> vz = dz / dt;
        dive_packet().set_dive_rate_with_units(vz);
        dive_packet().set_shallow_dive(dive_packet().bottom_dive() &&
                                       dz < cfg().shallow_dive_depth_with_units());

        // ensure we don't exceed the bounds on the DCCL repeated field
        const auto max_measurement_size = dive_packet()
                                              .GetDescriptor()
                                              ->FindFieldByName("measurement")
                                              ->options()
                                              .GetExtension(dccl::field)
                                              .max_repeat();
        if (dive_packet().measurement_size() > max_measurement_size)
        {
            std::vector<jaiabot::utils::Point> measurements;
            measurements.reserve(dive_packet().measurement_size());
            for (int measurement_index = 0; measurement_index < dive_packet().measurement_size();
                 ++measurement_index)
            {
                const auto& measurement = dive_packet().measurement(measurement_index);
                measurements.push_back(
                    {static_cast<double>(measurement_index),
                     measurement.has_mean_depth() ? measurement.mean_depth() : 0.0});
            }

            const auto selected_indices =
                jaiabot::utils::downsampleIndices(measurements, max_measurement_size);
            std::vector<protobuf::DivePacket::Measurements> selected_measurements;
            selected_measurements.reserve(selected_indices.size());
            for (const auto selected_index : selected_indices)
                selected_measurements.push_back(dive_packet().measurement(selected_index));

            glog.is_warn() && glog << "Number of measurements (" << dive_packet().measurement_size()
                                   << ") exceed DivePacket maximum of " << max_measurement_size
                                   << ". Downsampling." << std::endl;
            dive_packet().clear_measurement();
            for (const auto& measurement : selected_measurements)
                *dive_packet().add_measurement() = measurement;
        }

        glog.is_debug1() && glog << group("task") << "Dive::~Dive() Stopping Bottom Type Sampling"
                                 << std::endl;

        // Stop bottom type sampling
        auto imu_command = IMUCommand();
        imu_command.set_type(IMUCommand::STOP_BOTTOM_TYPE_SAMPLING);
        this->interprocess().template publish<jaiabot::groups::imu>(imu_command);

        // A bottom dive is SOFT if the bot needed a powered ascent to break free of the seafloor, HARD otherwise
        if (dive_packet().bottom_dive())
        {
            if (context<Dive>().has_bot_performed_powered_ascent_after_bottom())
            {
                glog.is_debug1() && glog << "PoweredAscent::depth Setting bottom type to SOFT"
                                         << "\n"
                                         << std::endl;
                // Set the bottom_type Soft
                dive_packet().set_bottom_type(
                    protobuf::DivePacket::BottomType::DivePacket_BottomType_SOFT);
            }
            else
            {
                glog.is_debug1() && glog << "Dive::~Dive Setting bottom type to HARD" << "\n"
                                         << std::endl;
                // Set the bottom_type Hard
                dive_packet().set_bottom_type(
                    protobuf::DivePacket::BottomType::DivePacket_BottomType_HARD);
            }
        }

        // Calculate subsurface current if we have drift data
        // MUST have one hold, hold must be greater than 10 seconds, and drift must be greater than 15 seconds
        // Minimums are configurable in the jaiabot/src/bin/mission_managerconfig.proto file
        if (dive_packet().measurement_size() == 1 &&
            current_dive().hold_time() >= cfg().min_subsurface_current_vector_hold_time() &&
            context<Task>().task_packet().has_drift() &&
            context<Task>().task_packet().drift().drift_duration() >=
                cfg().min_subsurface_current_vector_drift_time())
        {
            auto& dive_packet = context<Task>().task_packet().dive();
            auto& drift_packet = context<Task>().task_packet().drift();

            // Calculate where the dive actually ended (accounting for drift during GPS reacquisition)
            auto dive_end_location = jaiabot::utils::find_dive_end_location(
                machine().geodesy(), dive_packet.duration_to_acquire_gps(),
                drift_packet.start_location(), drift_packet.estimated_drift().speed(),
                drift_packet.estimated_drift().heading());

            // Calculate subsurface displacement (from dive start to dive end)
            auto subsurface_displacement =
                jaiabot::utils::haversine(dive_packet.start_location().lat_with_units().value(),
                                          dive_packet.start_location().lon_with_units().value(),
                                          dive_end_location.lat_with_units().value(),
                                          dive_end_location.lon_with_units().value());

            // Calculate subsurface velocity and heading
            auto start_xy = this->machine().geodesy().convert(
                     {dive_packet.start_location().lat_with_units(),
                      dive_packet.start_location().lon_with_units()}),
                 end_xy = this->machine().geodesy().convert(
                     {dive_end_location.lat_with_units(), dive_end_location.lon_with_units()});

            float subsurface_velocity = subsurface_displacement / current_dive().hold_time();
            float subsurface_heading = jaiabot::utils::calculateHeading(
                start_xy.x.value(), start_xy.y.value(), end_xy.x.value(), end_xy.y.value());

            // Set the subsurface current in the dive packet
            auto* subsurface_current =
                context<Task>().task_packet().mutable_dive()->mutable_subsurface_current();
            subsurface_current->set_velocity(subsurface_velocity);
            subsurface_current->set_heading(subsurface_heading);
        }

        // Is PAM recording?
        bool stop_pam_sensor = context<InMission>().is_pam_recording();

        if (stop_pam_sensor)
        {
            // Stop PAM recording
            auto pam_command = PamCommand();
            pam_command.set_type(PamCommand::CMD_STOP);
            this->interprocess().template publish<jaiabot::groups::pam>(pam_command);
            context<InMission>().set_is_pam_recording(false);
        }
    }

    const protobuf::MissionTask::DiveParameters& current_dive()
    {
        return context<Task>().current_task()->dive();
    }

    bool dive_complete() { return dive_depths_.empty(); }
    boost::units::quantity<boost::units::si::length> goal_depth() { return dive_depths_.front(); }
    void pop_goal_depth() { dive_depths_.pop_front(); }
    jaiabot::protobuf::DivePacket& dive_packet()
    {
        return *context<Task>().task_packet().mutable_dive();
    }

    void add_to_dive_duration(goby::time::MicroTime time) { dive_duration_ += time; }

    void set_seafloor_reached(boost::units::quantity<boost::units::si::length> seafloor_depth)
    {
        // remove any more depth goals, and set the current goal to the measured depth
        dive_depths_.clear();
        // adjusting based on noise floor of the pressure sensor
        auto seafloor_adjustment =
            (seafloor_depth.value() - cfg().dive_depth_eps()) * boost::units::si::meters;
        dive_depths_.push_back(seafloor_adjustment);
        dive_packet().set_bottom_dive(true);

        goby::glog.is_debug2() &&
            goby::glog << "Seafloor Depth: " << seafloor_depth.value()
                       << " , Safety Depth: " << this->machine().bottom_safety_depth() << std::endl;

        if (seafloor_depth.value() <=
            (this->machine().bottom_safety_depth() + cfg().dive_depth_eps()))
        {
            dive_packet().set_reached_min_depth(true);
            this->machine().insert_warning(
                jaiabot::protobuf::
                    WARNING__MISSION__INFEASIBLE_MISSION__MINIMUM_BOTTOM_DEPTH_REACHED);
        }
    }

    void set_current_depth(const boost::units::quantity<boost::units::si::length>& current_depth)
    {
        current_depth_ = current_depth;
    }

    const boost::units::quantity<boost::units::si::length> current_depth()
    {
        return current_depth_;
    }

    void set_bot_performed_a_hold(const bool& bot_performed_hold)
    {
        bot_performed_hold_ = bot_performed_hold;
    }

    const bool has_bot_performed_a_hold() { return bot_performed_hold_; }

    void set_bot_performed_powered_ascent_after_bottom(
        const bool& bot_performed_powered_ascent_after_bottom)
    {
        bot_performed_powered_ascent_after_bottom_ = bot_performed_powered_ascent_after_bottom;
    }

    const bool has_bot_performed_powered_ascent_after_bottom()
    {
        return bot_performed_powered_ascent_after_bottom_;
    }

    // ReacquireGPS found the bot still under water and sent it back to PoweredAscent
    unsigned still_submerged_returns() const { return still_submerged_returns_; }
    void add_still_submerged_return() { ++still_submerged_returns_; }

    // total time in PoweredAscent this dive, which caps the still-submerged returns
    goby::time::SteadyClock::duration powered_ascent_time() const { return powered_ascent_time_; }
    void add_powered_ascent_time(goby::time::SteadyClock::duration d) { powered_ascent_time_ += d; }

    // where PoweredAscent's motor on/off throttle ramp got to, so the next PoweredAscent of
    // this dive continues it instead of starting again
    struct PoweredAscentRamp
    {
        double throttle;
        goby::time::SteadyClock::duration motor_on_duration;
        bool in_motor_off_mode;
        // left in the current motor-on or motor-off period
        goby::time::SteadyClock::duration remaining;
    };
    void save_powered_ascent_ramp(const PoweredAscentRamp& ramp) { powered_ascent_ramp_ = ramp; }
    const boost::optional<PoweredAscentRamp>& powered_ascent_ramp() const
    {
        return powered_ascent_ramp_;
    }

  private:
    std::deque<boost::units::quantity<boost::units::si::length>> dive_depths_;
    goby::time::MicroTime dive_duration_{0 * boost::units::si::seconds};
    boost::units::quantity<boost::units::si::length> current_depth_{0};
    bool bot_performed_hold_{false};
    bool sampling_started_{false};
    bool bot_performed_powered_ascent_after_bottom_{false};
    unsigned still_submerged_returns_{0};
    goby::time::SteadyClock::duration powered_ascent_time_{0};
    boost::optional<PoweredAscentRamp> powered_ascent_ramp_;
};
#endif

namespace dive
{

#include "dive/constant_heading.h"
#include "dive/diveprep.h"
#include "dive/hold.h"
#include "dive/powered_ascent.h"
#include "dive/powered_descent.h"
#include "dive/reacquire_gps.h"
#include "dive/surface_drift.h"
#include "dive/unpowered_ascent.h"

} // namespace dive
