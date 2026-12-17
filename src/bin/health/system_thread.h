
// Forked from:
// Copyright (C) 2018-2019 Woods Hole Oceanographic Institution
//
// This file is part of the CGSN Mooring Project ("cgsn-mooring").
//
// cgsn-mooring is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 2 of the License, or
// (at your option) any later version.

#ifndef JAIABOT_SRC_BIN_HEALTH_SYSTEM_THREAD_H
#define JAIABOT_SRC_BIN_HEALTH_SYSTEM_THREAD_H

#include <future>
#include <optional>

#include <boost/units/systems/si.hpp>
#include <goby/acomms/protobuf/modem_driver_status.pb.h>
#include <goby/zeromq/application/multi_thread.h>
#include <sqlite3.h>

#include "jaiabot/health/helm_desired_data_check.h"
#include "jaiabot/messages/arduino.pb.h"
#include "jaiabot/messages/health.pb.h"
#include "jaiabot/utils/wifi_chip_watchdog.h"

#include "config.pb.h"

namespace jaiabot
{
namespace apps
{
template <typename Config> class HealthMonitorThread : public goby::zeromq::SimpleThread<Config>
{
  public:
    HealthMonitorThread(const Config& cfg, std::string thread_name,
                        boost::units::quantity<boost::units::si::frequency> report_freq)
        : goby::zeromq::SimpleThread<Config>(cfg, report_freq), thread_name_(thread_name)
    {
    }
    virtual ~HealthMonitorThread() {}

    const std::string& thread_name() { return thread_name_; }

  protected:
    // sets current_state to check_state if check_state is worse (e.g. OK -> FAILED)
    // does not update current_state if check_state is better (e.g. FAILED -/-> OK)
    void demote_health(goby::middleware::protobuf::HealthState& current_state,
                       goby::middleware::protobuf::HealthState check_state)
    {
        if (current_state < check_state)
            current_state = check_state;
    }

  private:
    void loop() override { issue_status_summary(); }
    virtual void issue_status_summary() {}

  private:
    std::string thread_name_;
};

class LinuxHardwareThread : public HealthMonitorThread<jaiabot::config::LinuxHardwareConfig>
{
  public:
    LinuxHardwareThread(const jaiabot::config::LinuxHardwareConfig& cfg);
    ~LinuxHardwareThread();

  private:
    void issue_status_summary() override;
    void health(goby::middleware::protobuf::ThreadHealth& health) override;

    bool read_sysinfo();
    bool read_cpu_pressure();
    bool read_meminfo();
    bool read_disk_usage();
    bool read_wlan_connection();
    void set_use_fraction(protobuf::LinuxHardwareStatus::Information& info);

    void check_wifi_chip();
    void read_kernel_log();
    void find_sdio_host();

  private:
    jaiabot::protobuf::LinuxHardwareStatus status_;

    bool sysinfo_successful_{true};
    bool meminfo_successful_{true};
    bool disk_check_successful_{true};
    bool wifi_connection_successful_{true};

    int kmsg_fd_{-1};
    jaiabot::utils::WifiChipWatchdog wifi_chip_watchdog_;
    // kept from when wlan0 was last there: a halted chip can take it away
    std::string sdio_host_driver_dir_;
    std::string sdio_host_device_;
    bool reported_wifi_chip_unrecoverable_{false};
    // last, so it is destroyed first: its destructor waits for a reset to finish rebinding
    std::future<std::string> wifi_chip_reset_;
};

class ChronyStatusThread : public HealthMonitorThread<jaiabot::config::ChronyStatusConfig>
{
  public:
    ChronyStatusThread(const jaiabot::config::ChronyStatusConfig& cfg);
    ~ChronyStatusThread() {}

  private:
    void issue_status_summary() override;
    void health(goby::middleware::protobuf::ThreadHealth& health) override;

    bool run_chronyc(const std::string& command, std::string& result);
    bool read_chrony_tracking();
    bool read_chrony_sources();

  private:
    jaiabot::protobuf::ChronyStatus status_;
    bool chrony_tracking_successful_{true};
    bool chrony_sources_successful_{true};
};

class HelmIVPStatusThread : public HealthMonitorThread<jaiabot::config::HelmIVPStatusConfig>
{
  public:
    HelmIVPStatusThread(const jaiabot::config::HelmIVPStatusConfig& cfg);
    ~HelmIVPStatusThread() {}

  private:
    void issue_status_summary() override;
    void health(goby::middleware::protobuf::ThreadHealth& health) override;

  private:
    jaiabot::protobuf::HelmIVPStatus status_;
    jaiabot::health::HelmDesiredDataCheck desired_data_check_;
    goby::time::SteadyClock::time_point helm_ivp_state_last_updated_{std::chrono::seconds(0)};
    goby::time::SteadyClock::time_point helm_ivp_desired_last_updated_{std::chrono::seconds(0)};
    goby::time::SteadyClock::time_point helm_ivp_data_last_updated_{std::chrono::seconds(0)};
};

class MotorStatusThread : public HealthMonitorThread<jaiabot::config::MotorStatusConfig>
{
  public:
    MotorStatusThread(const jaiabot::config::MotorStatusConfig& cfg);
    ~MotorStatusThread();

  private:
    void issue_status_summary() override;
    void health(goby::middleware::protobuf::ThreadHealth& health) override;
    void send_rpm_query();

  private:
    jaiabot::protobuf::Motor status_;
    goby::time::SteadyClock::time_point last_motor_rpm_report_time_{std::chrono::seconds(0)};
    goby::time::SteadyClock::time_point last_motor_thermistor_report_time_{std::chrono::seconds(0)};
    // a single clamped reading happens as noise while the motor runs; a fault stays clamped
    std::optional<goby::time::SteadyClock::time_point> thermistor_clamped_since_;
    const std::chrono::seconds thermistor_fault_time_{10};
    goby::time::SteadyClock::time_point next_motor_usage_report_time_{
        goby::time::SteadyClock::now()};
    double rpm_value_{0};

    // Motor usage database
    void open_vehicle_database();
    void load_motor_usage_from_db();
    void log_motor(int32_t motor_micros, double usage_duration_seconds, float rpm);
    void log_usage(const jaiabot::protobuf::ArduinoResponse& arduino_response);
    void update_total_motor_usage();
    sqlite3* vehicle_db_;
    std::map<int32_t, jaiabot::protobuf::MotorUsageBin> motor_usage_cache_;
};

class IridiumStatusThread : public HealthMonitorThread<jaiabot::config::IridiumStatusConfig>
{
  public:
    IridiumStatusThread(const jaiabot::config::IridiumStatusConfig& cfg);
    ~IridiumStatusThread() {}

  private:
    void health(goby::middleware::protobuf::ThreadHealth& health) override;

  private:
    // grace period at startup before the first report is due
    goby::time::SteadyClock::time_point last_report_time_{goby::time::SteadyClock::now()};
    goby::acomms::protobuf::ModemDriverStatus::Status driver_status_{
        goby::acomms::protobuf::ModemDriverStatus::NOMINAL};
};

// Watches the IMU and PAM groups for silence so it can trigger their recoveries. goby_coroner
// reports whether each driver application is running, and each driver reports its own device
// through health(), so this thread exists for what neither can do: publish the IMUIssue and
// PamIssue that drive an automated recovery.
class SensorWatchdogThread : public HealthMonitorThread<jaiabot::config::SensorWatchdogConfig>
{
  public:
    SensorWatchdogThread(const jaiabot::config::SensorWatchdogConfig& cfg);
    ~SensorWatchdogThread() {}

  private:
    void health(goby::middleware::protobuf::ThreadHealth& health) override;

    // true when nothing has arrived on the group for timeout_seconds
    bool timed_out(const goby::time::SteadyClock::time_point& last, int timeout_seconds) const;

  private:
    goby::time::SteadyClock::time_point last_imu_data_time_{std::chrono::seconds(0)};
    goby::time::SteadyClock::time_point last_pam_data_time_{std::chrono::seconds(0)};

    goby::time::SteadyClock::time_point last_imu_trigger_issue_time_{
        goby::time::SteadyClock::now()};
    goby::time::SteadyClock::time_point last_pam_trigger_issue_time_{
        goby::time::SteadyClock::now()};
};

} // namespace apps
} // namespace jaiabot

#endif
