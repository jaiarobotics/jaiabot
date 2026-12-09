// Forked from:
// Copyright (C) 2018-2019 Woods Hole Oceanographic Institution
//
// This file is part of the CGSN Mooring Project ("cgsn-mooring").
//
// cgsn-mooring is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 2 of the License, or
// (at your option) any later version.

extern "C"
{
#include <fcntl.h>
#include <sys/sysinfo.h>
#include <unistd.h>
}

#include <array>
#include <cerrno>
#include <chrono>
#include <cstring>
#include <thread>

#include <boost/filesystem.hpp>
#include <boost/units/systems/information/byte.hpp>

#include "jaiabot/groups.h"
#include "jaiabot/utils/cpu_pressure.h"

#include "system_thread.h"
using goby::glog;

namespace
{
// since boot, as /dev/kmsg timestamps are
std::uint64_t monotonic_us()
{
    return std::chrono::duration_cast<std::chrono::microseconds>(
               std::chrono::steady_clock::now().time_since_epoch())
        .count();
}

bool write_sysfs(const std::string& file, const std::string& value)
{
    const int fd = open(file.c_str(), O_WRONLY | O_CLOEXEC);
    if (fd < 0)
        return false;
    const bool ok = write(fd, value.data(), value.size()) == static_cast<ssize_t>(value.size());
    const int write_errno = errno;
    close(fd);
    errno = write_errno;
    return ok;
}

// Rebinding the SDIO host re-detects the chip and reloads its firmware
std::string reset_wifi_chip(const std::string& interface, const std::string& net_class_dir,
                            const std::string& driver_dir, const std::string& device)
{
    using namespace std::chrono_literals;

    // fails when the last reset's bind did, which the bind below retries
    write_sysfs(driver_dir + "/unbind", device);
    std::this_thread::sleep_for(2s);
    if (!write_sysfs(driver_dir + "/bind", device))
        return "binding " + device + " to " + driver_dir + " failed: " + std::strerror(errno);

    const auto interface_dir = net_class_dir + "/" + interface;
    for (int i = 0; i < 30 && !boost::filesystem::exists(interface_dir); ++i)
        std::this_thread::sleep_for(1s);
    if (!boost::filesystem::exists(interface_dir))
        return interface + " didn't come back within 30 s";

    // wpa_supplicant stopped with the old interface, and the firewall updater's wpa_cli with it
    std::string result = interface + " is back";
    for (const std::string unit : {"wpa_supplicant@" + interface + ".service",
                                   std::string("jaiabot_update_ufw_rules.service")})
    {
        if (std::system(
                ("systemctl reset-failed " + unit + "; systemctl restart " + unit).c_str()) != 0)
            result += "; restarting " + unit + " failed";
    }
    return result;
}
} // namespace

jaiabot::apps::LinuxHardwareThread::LinuxHardwareThread(
    const jaiabot::config::LinuxHardwareConfig& cfg)
    : HealthMonitorThread(cfg, "linux_hardware", 4.0 / 60.0 * boost::units::si::hertz),
      wifi_chip_watchdog_(cfg.max_wifi_chip_resets(), cfg.wifi_chip_reset_interval() * 1000000ull,
                          monotonic_us())
{
    kmsg_fd_ = open(cfg.kmsg_file().c_str(), O_RDONLY | O_NONBLOCK | O_CLOEXEC);
    if (kmsg_fd_ < 0)
        glog.is_warn() && glog << group(thread_name()) << "Cannot read " << cfg.kmsg_file() << ": "
                               << std::strerror(errno) << ", so a halted Wi-Fi chip won't be reset"
                               << std::endl;
}

jaiabot::apps::LinuxHardwareThread::~LinuxHardwareThread()
{
    if (kmsg_fd_ >= 0)
        close(kmsg_fd_);
}

void jaiabot::apps::LinuxHardwareThread::issue_status_summary()
{
    status_.Clear();
    sysinfo_successful_ = read_sysinfo();
    read_cpu_pressure();
    meminfo_successful_ = read_meminfo();
    disk_check_successful_ = read_disk_usage();
    wifi_connection_successful_ = read_wlan_connection();
    check_wifi_chip();

    glog.is_debug2() && glog << group(thread_name()) << "Status: " << status_.DebugString()
                             << std::endl;

    interprocess().publish<jaiabot::groups::linux_hardware_status>(status_);
}

bool jaiabot::apps::LinuxHardwareThread::read_sysinfo()
{
    struct sysinfo sys;
    if (sysinfo(&sys) != 0)
        return false;

    status_.set_uptime_with_units(sys.uptime * boost::units::si::seconds);

    auto& proc = *status_.mutable_processor();

    auto& loads = *proc.mutable_loads();
    loads.set_one_min(sys.loads[0] / (float)(1 << SI_LOAD_SHIFT));
    loads.set_five_min(sys.loads[1] / (float)(1 << SI_LOAD_SHIFT));
    loads.set_fifteen_min(sys.loads[2] / (float)(1 << SI_LOAD_SHIFT));

    proc.set_num_processes(sys.procs);
    proc.set_num_processors(get_nprocs());

    return true;
}

bool jaiabot::apps::LinuxHardwareThread::read_cpu_pressure()
{
    std::ifstream cpu_pressure_ifs(cfg().cpu_pressure_file());
    if (!cpu_pressure_ifs.is_open())
        return false;

    auto averages = jaiabot::utils::parse_cpu_pressure_some(cpu_pressure_ifs);
    if (!averages)
    {
        glog.is_warn() && glog << group(thread_name()) << "Failed to parse "
                               << cfg().cpu_pressure_file() << std::endl;
        return false;
    }

    auto& cpu_pressure = *status_.mutable_processor()->mutable_cpu_pressure();
    cpu_pressure.set_avg10(averages->avg10);
    cpu_pressure.set_avg60(averages->avg60);
    cpu_pressure.set_avg300(averages->avg300);
    return true;
}

bool jaiabot::apps::LinuxHardwareThread::read_meminfo()
{
    std::ifstream meminfo_ifs("/proc/meminfo");

    if (!meminfo_ifs.is_open())
        return false;

    auto& mem = *status_.mutable_memory();

    std::string line;
    while (std::getline(meminfo_ifs, line))
    {
        std::vector<std::string> parts;
        boost::split(parts, line, boost::is_any_of(" "), boost::token_compress_on);

        const int expected_parts = 3;
        enum
        {
            KEY = 0,
            VALUE = 1,
            UNIT = 2
        };
        if (parts.size() != expected_parts)
            continue;

        using boost::units::information::bytes;
        using boost::units::si::kilo;

        unsigned long long value = 0;

        try
        {
            value = std::stoull(parts[VALUE]);
        }
        catch (std::invalid_argument& e)
        {
            continue;
        }

        if (parts[KEY] == "MemTotal:")
            mem.mutable_ram()->set_total_with_units(value * kilo * bytes);
        else if (parts[KEY] == "MemAvailable:")
            mem.mutable_ram()->set_available_with_units(value * kilo * bytes);
        else if (parts[KEY] == "SwapTotal:")
            mem.mutable_swap()->set_total_with_units(value * kilo * bytes);
        else if (parts[KEY] == "SwapFree:")
            mem.mutable_swap()->set_available_with_units(value * kilo * bytes);
    }
    set_use_fraction(*mem.mutable_ram());
    set_use_fraction(*mem.mutable_swap());

    // we didn't get all the values for some reason
    if (!mem.IsInitialized())
    {
        status_.clear_memory();
        return false;
    }

    return true;
}

void jaiabot::apps::LinuxHardwareThread::set_use_fraction(
    protobuf::LinuxHardwareStatus::Information& info)
{
    using quant_float_bytes =
        boost::units::quantity<protobuf::LinuxHardwareStatus::Information::available_unit, float>;
    auto total = info.total_with_units<quant_float_bytes>();
    auto available = info.available_with_units<quant_float_bytes>();

    //On the bot swap cache and swap total are 0
    //Adding logical statement to prevent dividing by zero
    if (total.value() != 0)
    {
        info.set_use_percent(100.0f * (total - available) / total);
    }
    else
    {
        //Set use percent to 0 if total is zero
        info.set_use_percent(0);
    }
}

bool jaiabot::apps::LinuxHardwareThread::read_disk_usage()
{
    using boost::units::information::bytes;
    auto& disk = *status_.mutable_disk();

    bool ok = true;
    try
    {
        auto rootfs_spaceinfo = boost::filesystem::space("/");
        disk.mutable_rootfs()->set_total_with_units(rootfs_spaceinfo.capacity * bytes);
        disk.mutable_rootfs()->set_available_with_units(rootfs_spaceinfo.available * bytes);
        set_use_fraction(*disk.mutable_rootfs());
    }
    catch (boost::filesystem::filesystem_error& e)
    {
        glog.is_warn() && glog << group(thread_name())
                               << "Failed to read rootfs filesystem information: " << e.what();
        ok = false;
    }

    try
    {
        auto data_spaceinfo = boost::filesystem::space(cfg().data_disk_mountpoint());
        disk.mutable_data()->set_total_with_units(data_spaceinfo.capacity * bytes);
        disk.mutable_data()->set_available_with_units(data_spaceinfo.available * bytes);
        set_use_fraction(*disk.mutable_data());
    }
    catch (boost::filesystem::filesystem_error& e)
    {
        glog.is_warn() && glog << group(thread_name())
                               << "Failed to read data filesystem information (from "
                               << cfg().data_disk_mountpoint() << "): " << e.what();
        ok = false;
    }
    return ok;
}

bool jaiabot::apps::LinuxHardwareThread::read_wlan_connection()
{
    const std::string wlan_interface = cfg().wlan_interface();

    // reading wireless_file while the interface scans can block on the wiphy lock for seconds
    {
        std::ifstream operstate_ifs(cfg().net_class_dir() + "/" + wlan_interface + "/operstate");
        std::string operstate;
        // "unknown" is left out: some drivers never report "up"
        if (operstate_ifs.is_open() && std::getline(operstate_ifs, operstate) &&
            (operstate == "down" || operstate == "dormant" || operstate == "lowerlayerdown" ||
             operstate == "notpresent"))
        {
            glog.is_debug1() && glog << group(thread_name()) << wlan_interface << " operstate is "
                                     << operstate << ", not reading wireless statistics"
                                     << std::endl;
            status_.mutable_wifi()->set_is_connected(false);
            return true;
        }
    }

    std::ifstream wireless_ifs(cfg().wireless_file());

    if (!wireless_ifs.is_open())
        return false;

    auto& wifi = *status_.mutable_wifi();

    std::string line;
    while (std::getline(wireless_ifs, line))
    {
        if (line.find(wlan_interface) != std::string::npos)
        {
            float link_quality, link_quality_percentage, signal_level;
            int noise_level;
            if (sscanf(line.c_str(), "%*s %*s %f %f %d", &link_quality, &signal_level,
                       &noise_level) == 3)
            {
                // Calculate percentage for link quality
                link_quality_percentage = (link_quality / 70) * 100;

                glog.is_debug1() && glog << group(thread_name()) << "Link Quality: " << link_quality
                                         << "\n"
                                         << "Signal Level: " << signal_level << "\n"
                                         << "Noise Level: " << noise_level << std::endl;
                wifi.set_is_connected(true);
                wifi.set_link_quality(link_quality);
                wifi.set_link_quality_percentage(link_quality_percentage);
                wifi.set_signal_level(signal_level);
                wifi.set_noise_level(noise_level);
                break;
            }
            else
            {
                glog.is_warn() && glog << group(thread_name())
                                       << "Incorrect inputs read for wlan0 interface: "
                                       << line.c_str() << std::endl;
                wifi.set_is_connected(false);
                return false;
            }
        }
        else
        {
            glog.is_warn() && glog << group(thread_name())
                                   << "This line does not have wlan0 interface: " << line.c_str()
                                   << std::endl;
            wifi.set_is_connected(false);
        }
    }

    // we didn't get all the values for some reason
    if (!wifi.IsInitialized())
    {
        status_.clear_wifi();
        return false;
    }

    return true;
}

void jaiabot::apps::LinuxHardwareThread::check_wifi_chip()
{
    if (kmsg_fd_ < 0)
        return;

    read_kernel_log();

    if (wifi_chip_reset_.valid() &&
        wifi_chip_reset_.wait_for(std::chrono::seconds(0)) == std::future_status::ready)
    {
        glog.is_warn() && glog << group(thread_name())
                               << "Wi-Fi chip reset done: " << wifi_chip_reset_.get() << std::endl;
        wifi_chip_watchdog_.reset_finished();
    }

    if (sdio_host_device_.empty())
        find_sdio_host();

    const auto now = monotonic_us();
    if (wifi_chip_watchdog_.should_reset(now) && !sdio_host_device_.empty())
    {
        wifi_chip_watchdog_.reset_started(now);
        glog.is_warn() && glog << group(thread_name())
                               << "brcmfmac halted the Wi-Fi chip; resetting it by rebinding "
                               << sdio_host_device_ << " (reset " << wifi_chip_watchdog_.resets()
                               << " of " << wifi_chip_watchdog_.max_resets() << " this boot)"
                               << std::endl;
        wifi_chip_reset_ =
            std::async(std::launch::async, reset_wifi_chip, cfg().wlan_interface(),
                       cfg().net_class_dir(), sdio_host_driver_dir_, sdio_host_device_);
    }
    else if ((wifi_chip_watchdog_.gave_up() || wifi_chip_watchdog_.should_reset(now)) &&
             !reported_wifi_chip_unrecoverable_)
    {
        reported_wifi_chip_unrecoverable_ = true;
        glog.is_warn() &&
            glog << group(thread_name()) << "brcmfmac halted the Wi-Fi chip, "
                 << (sdio_host_device_.empty()
                         ? "but " + cfg().wlan_interface() + " isn't on an SDIO host this can reset"
                         : "again after " + std::to_string(wifi_chip_watchdog_.resets()) +
                               " resets")
                 << "; power-cycle to recover" << std::endl;
    }
}

void jaiabot::apps::LinuxHardwareThread::read_kernel_log()
{
    // one record per read; 8 KiB holds the longest the kernel writes
    std::array<char, 8192> record;
    while (true)
    {
        const ssize_t n = read(kmsg_fd_, record.data(), record.size());
        if (n > 0)
        {
            if (auto parsed = jaiabot::utils::parse_kmsg_record(std::string(record.data(), n)))
                wifi_chip_watchdog_.process(*parsed);
        }
        // EPIPE: records were overwritten before they were read
        else if (n < 0 && (errno == EPIPE || errno == EINTR)) {}
        else
        {
            if (n < 0 && errno != EAGAIN)
                glog.is_warn() && glog << group(thread_name()) << "Reading " << cfg().kmsg_file()
                                       << " failed: " << std::strerror(errno) << std::endl;
            break;
        }
    }
}

void jaiabot::apps::LinuxHardwareThread::find_sdio_host()
{
    namespace fs = boost::filesystem;
    boost::system::error_code ec;

    // e.g. /sys/devices/platform/soc/fe300000.mmcnr/mmc_host/mmc1/mmc1:0001/mmc1:0001:1
    const auto device =
        fs::canonical(cfg().net_class_dir() + "/" + cfg().wlan_interface() + "/device", ec)
            .string();
    const auto mmc_host = device.find("/mmc_host/");
    if (ec || mmc_host == std::string::npos)
        return;

    const fs::path host(device.substr(0, mmc_host));
    const auto driver = fs::canonical(host / "driver", ec);
    if (ec)
        return;

    sdio_host_driver_dir_ = driver.string();
    sdio_host_device_ = host.filename().string();
}

void jaiabot::apps::LinuxHardwareThread::health(goby::middleware::protobuf::ThreadHealth& health)
{
    auto health_state = goby::middleware::protobuf::HEALTH__OK;
    {
        auto proc_health_state = goby::middleware::protobuf::HEALTH__OK;
        const auto& proc = status_.processor();
        bool cpu_critical = false, cpu_high = false;
        if (proc.has_cpu_pressure())
        {
            // load average counts every runnable thread, so bursts of short-lived wakeups
            // inflate it on an otherwise idle CPU; CPU pressure measures actual waiting
            const auto cpu_pressure = proc.cpu_pressure().avg60();
            cpu_critical = cpu_pressure > cfg().critical_cpu_pressure_percentage();
            cpu_high = cpu_pressure > cfg().high_cpu_pressure_percentage();
        }
        else if (sysinfo_successful_)
        {
            const auto load_factor = proc.loads().one_min() / proc.num_processors();
            cpu_critical = load_factor > cfg().critical_load_factor();
            cpu_high = load_factor > cfg().high_load_factor();
        }

        if (!sysinfo_successful_)
        {
            proc_health_state = goby::middleware::protobuf::HEALTH__FAILED;
            health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
                ->add_error(protobuf::ERROR__SYSTEM__CANNOT_READ_SYSINFO);
        }

        if (cpu_critical)
        {
            proc_health_state = goby::middleware::protobuf::HEALTH__FAILED;
            health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
                ->add_error(protobuf::ERROR__SYSTEM__CPU_LOAD_FACTOR_CRITICAL);
        }
        else if (cpu_high)
        {
            demote_health(proc_health_state, goby::middleware::protobuf::HEALTH__DEGRADED);
            health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
                ->add_warning(protobuf::WARNING__SYSTEM__CPU_LOAD_FACTOR_HIGH);
        }

        demote_health(health_state, proc_health_state);
    }

    {
        auto mem_health_state = goby::middleware::protobuf::HEALTH__OK;

        if (!meminfo_successful_)
        {
            mem_health_state = goby::middleware::protobuf::HEALTH__FAILED;
            health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
                ->add_error(protobuf::ERROR__SYSTEM__CANNOT_READ_MEMINFO);
        }
        else
        {
            using boost::units::quantity;
            using boost::units::information::bytes;
            using boost::units::si::mega;

            if ((100 - status_.memory().ram().use_percent()) <
                cfg().ram_critical_available_percentage())
            {
                mem_health_state = goby::middleware::protobuf::HEALTH__FAILED;
                health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
                    ->add_error(protobuf::ERROR__SYSTEM__RAM_SPACE_CRITICAL);
            }
            else if ((100 - status_.memory().ram().use_percent()) <
                     cfg().ram_low_available_percentage())
            {
                mem_health_state = goby::middleware::protobuf::HEALTH__DEGRADED;
                health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
                    ->add_warning(protobuf::WARNING__SYSTEM__RAM_SPACE_LOW);
            }
        }
        demote_health(health_state, mem_health_state);
    }

    {
        auto disk_health_state = goby::middleware::protobuf::HEALTH__OK;
        if (!disk_check_successful_)
        {
            disk_health_state = goby::middleware::protobuf::HEALTH__FAILED;
            health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
                ->add_error(protobuf::ERROR__SYSTEM__CANNOT_READ_DISK_USAGE);
        }
        else
        {
            if ((100 - status_.disk().rootfs().use_percent()) <
                cfg().disk_critical_available_percentage())
            {
                disk_health_state = goby::middleware::protobuf::HEALTH__FAILED;
                health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
                    ->add_error(protobuf::ERROR__SYSTEM__ROOTFS_DISK_SPACE_CRITICAL);
            }
            else if ((100 - status_.disk().rootfs().use_percent()) <
                     cfg().disk_low_available_percentage())
            {
                disk_health_state = goby::middleware::protobuf::HEALTH__DEGRADED;
                health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
                    ->add_warning(protobuf::WARNING__SYSTEM__ROOTFS_DISK_SPACE_LOW);
            }

            if ((100 - status_.disk().data().use_percent()) <
                cfg().disk_critical_available_percentage())
            {
                disk_health_state = goby::middleware::protobuf::HEALTH__FAILED;
                health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
                    ->add_error(protobuf::ERROR__SYSTEM__DATA_DISK_SPACE_CRITICAL);
            }
            else if ((100 - status_.disk().data().use_percent()) <
                     cfg().disk_low_available_percentage())
            {
                disk_health_state = goby::middleware::protobuf::HEALTH__DEGRADED;
                health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
                    ->add_warning(protobuf::WARNING__SYSTEM__DATA_DISK_SPACE_LOW);
            }
        }

        demote_health(health_state, disk_health_state);
    }

    // held until reboot, even when the reset brought Wi-Fi back
    if (wifi_chip_watchdog_.halts() > 0)
    {
        demote_health(health_state, goby::middleware::protobuf::HEALTH__DEGRADED);
        health.MutableExtension(jaiabot::protobuf::jaiabot_thread)
            ->add_warning(protobuf::WARNING__SYSTEM__WIFI_CHIP_RESET);
    }

    health.set_state(health_state);
}
