// Copyright 2026:
//   JaiaRobotics LLC
// File authors:
//   Toby Schneider <toby@gobysoft.org>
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

#include "log_transfers.h"

#include <array>
#include <cerrno>
#include <csignal>
#include <cstring>

#include <fcntl.h>
#include <sys/wait.h>
#include <unistd.h>

#include <goby/time/convert.h>
#include <goby/time/system_clock.h>
#include <goby/time/types.h>
#include <goby/util/debug_logger.h>

#include "jaiabot/utils/ip.h"

extern char** environ;

using goby::glog;
using Scheduler = jaiabot::hub::LogTransferScheduler;

namespace
{
constexpr const char* glog_group = "log_transfer";
// enough of a failed command's output to say why
constexpr std::size_t max_output_kept = 4096;
// exit status of timeout(1) when the time limit is reached
constexpr int time_limit_reached = 124;
constexpr int terminated = 128 + SIGTERM;

std::string kind_name(Scheduler::Kind kind)
{
    switch (kind)
    {
        case Scheduler::Kind::MINIMAL_SYNC: return "minimal log sync";
        case Scheduler::Kind::CLOUDHUB_MINIMAL: return "CloudHub upload of minimal logs";
        case Scheduler::Kind::CLOUDHUB_OFFLOAD: return "CloudHub upload of offloaded logs";
    }
    return "log transfer";
}
} // namespace

jaiabot::apps::ScriptRunner::~ScriptRunner()
{
    if (thread_)
    {
        interrupt();
        thread_->join();
    }
}

void jaiabot::apps::ScriptRunner::start(const std::string& command)
{
    complete_ = false;
    interrupted_ = false;
    outcome_ = Outcome();
    thread_ = std::make_unique<std::thread>([this, command]() { run(command); });
}

jaiabot::apps::ScriptRunner::Outcome jaiabot::apps::ScriptRunner::reap()
{
    thread_->join();
    thread_.reset();
    outcome_.interrupted = interrupted_;
    return outcome_;
}

void jaiabot::apps::ScriptRunner::interrupt()
{
    interrupted_ = true;
    if (pid_t pid = pid_; pid > 0)
        kill(-pid, SIGTERM);
}

void jaiabot::apps::ScriptRunner::run(std::string command)
{
    int fds[2];
    if (pipe2(fds, O_CLOEXEC) != 0)
    {
        outcome_.output = std::string("Cannot create pipe: ") + strerror(errno);
        complete_ = true;
        return;
    }

    // everything the child uses is made before fork(), as only async-signal-safe calls may follow
    std::string sh = "/bin/sh", dash_c = "-c";
    char* const argv[] = {sh.data(), dash_c.data(), command.data(), nullptr};
    sigset_t no_signals;
    sigemptyset(&no_signals);

    pid_t pid = fork();
    if (pid == 0)
    {
        setpgid(0, 0);
        sigprocmask(SIG_SETMASK, &no_signals, nullptr);
        for (int sig : {SIGTERM, SIGINT, SIGPIPE, SIGHUP}) signal(sig, SIG_DFL);
        dup2(fds[1], STDOUT_FILENO);
        dup2(fds[1], STDERR_FILENO);
        execve(sh.c_str(), argv, environ);
        _exit(127);
    }
    close(fds[1]);

    if (pid < 0)
    {
        close(fds[0]);
        outcome_.output = std::string("Cannot start command: ") + strerror(errno);
        complete_ = true;
        return;
    }

    // set from both sides, so kill(-pid) finds the group whichever runs first
    setpgid(pid, pid);
    pid_ = pid;
    if (interrupted_)
        kill(-pid, SIGTERM);

    std::array<char, 256> buffer;
    ssize_t bytes_read;
    while ((bytes_read = read(fds[0], buffer.data(), buffer.size())) != 0)
    {
        if (bytes_read < 0)
        {
            if (errno == EINTR)
                continue;
            break;
        }
        std::string text(buffer.data(), bytes_read);
        glog.is_debug1() && glog << group(glog_group) << text << std::flush;
        outcome_.output += text;
        if (outcome_.output.size() > max_output_kept)
            outcome_.output.erase(0, outcome_.output.size() - max_output_kept);
    }
    close(fds[0]);

    int status = 0;
    while (waitpid(pid, &status, 0) < 0 && errno == EINTR);
    pid_ = 0;

    if (WIFEXITED(status))
    {
        outcome_.exited = true;
        outcome_.exit_status = WEXITSTATUS(status);
    }
    complete_ = true;
}

jaiabot::apps::LogTransfers::LogTransfers(const config::HubManager& cfg)
    : cfg_(cfg),
      cloudhub_upload_enabled_(cfg.cloudhub_upload().enabled() &&
                               cfg.hub_id() != jaiabot::ip::cloudhub_id),
      scheduler_(
          Scheduler::Config{cfg.minimal_log_sync().enabled(),
                            std::chrono::seconds(cfg.minimal_log_sync().interval_seconds()),
                            std::chrono::seconds(cfg.minimal_log_sync().wifi_freshness_seconds()),
                            cloudhub_upload_enabled_,
                            std::chrono::seconds(cfg.cloudhub_upload().minimal_interval_seconds()),
                            std::chrono::seconds(cfg.cloudhub_upload().offload_interval_seconds()),
                            std::chrono::seconds(cfg.cloudhub_upload().retry_interval_seconds())})
{
    glog.add_group(glog_group, goby::util::Colors::lt_cyan);

    if (cfg.cloudhub_upload().enabled() && !cloudhub_upload_enabled_)
        glog.is_warn() && glog << group(glog_group)
                               << "Ignoring cloudhub_upload on the CloudHub itself" << std::endl;
}

void jaiabot::apps::LogTransfers::heard_on_wifi(int bot_id)
{
    scheduler_.heard_on_wifi(bot_id, Scheduler::Clock::now());
}

void jaiabot::apps::LogTransfers::poll(bool full_offload_busy)
{
    const auto now = Scheduler::Clock::now();

    if (runner_.running())
    {
        if (!runner_.complete())
        {
            if (scheduler_.should_interrupt(full_offload_busy) && !runner_.interrupt_requested())
            {
                glog.is_verbose() && glog << group(glog_group) << "Stopping the "
                                          << kind_name(scheduler_.running()->kind)
                                          << " for a full offload" << std::endl;
                runner_.interrupt();
            }
            return;
        }

        const auto transfer = *scheduler_.running();
        const auto outcome = runner_.reap();

        auto result = Scheduler::Result::FAILURE;
        if (outcome.exited && outcome.exit_status == 0)
            result = Scheduler::Result::SUCCESS;
        else if (outcome.interrupted || !outcome.exited ||
                 outcome.exit_status == time_limit_reached || outcome.exit_status == terminated)
            result = Scheduler::Result::INCOMPLETE;

        scheduler_.finished(result, now);

        const auto wall_time = goby::time::SystemClock::now<goby::time::MicroTime>().value();
        switch (result)
        {
            case Scheduler::Result::SUCCESS:
                glog.is_verbose() && glog << group(glog_group) << "Finished the "
                                          << kind_name(transfer.kind) << std::endl;
                if (transfer.kind == Scheduler::Kind::MINIMAL_SYNC)
                    last_sync_success_time_[transfer.bot_id] = wall_time;
                else
                    last_cloudhub_success_time_[transfer.kind] = wall_time;
                break;
            case Scheduler::Result::INCOMPLETE:
                glog.is_verbose() && glog << group(glog_group) << "The " << kind_name(transfer.kind)
                                          << " stopped before it finished; it carries on later"
                                          << std::endl;
                break;
            case Scheduler::Result::FAILURE:
                glog.is_warn() && glog << group(glog_group) << "The " << kind_name(transfer.kind)
                                       << " failed with exit status " << outcome.exit_status << ": "
                                       << outcome.output << std::endl;
                break;
        }
    }

    if (auto transfer = scheduler_.next(now, full_offload_busy))
    {
        std::string cmd;
        try
        {
            cmd = command(*transfer);
        }
        catch (const std::exception& e)
        {
            glog.is_warn() && glog << group(glog_group) << "Cannot start the "
                                   << kind_name(transfer->kind) << ": " << e.what() << std::endl;
            scheduler_.finished(Scheduler::Result::FAILURE, now);
            return;
        }
        glog.is_verbose() && glog << group(glog_group) << "Starting the "
                                  << kind_name(transfer->kind) << ": [" << cmd << "]" << std::endl;
        runner_.start(cmd);
    }
}

std::string
jaiabot::apps::LogTransfers::command(const hub::LogTransferScheduler::Transfer& transfer) const
{
    switch (transfer.kind)
    {
        case Scheduler::Kind::MINIMAL_SYNC:
        {
            std::string bot_ip =
                cfg_.use_localhost_for_data_offload()
                    ? "127.0.0.1"
                    : jaiabot::ip::addr(cfg_.fleet_id(), jaiabot::ip::Network::wlan,
                                        jaiabot::ip::NodeType::bot, transfer.bot_id);
            const auto& sync = cfg_.minimal_log_sync();
            return sync.script() + " " + cfg_.bot_log_dir() + "/" +
                   std::to_string(transfer.bot_id) + "/minimal " + cfg_.log_minimal_dir() + " " +
                   bot_ip + " " + std::to_string(sync.bandwidth_limit_kib_per_second()) + " " +
                   std::to_string(sync.time_limit_seconds()) + " 2>&1";
        }
        case Scheduler::Kind::CLOUDHUB_MINIMAL:
            return cloudhub_command("minimal", cfg_.log_minimal_dir(),
                                    cfg_.cloudhub_upload().cloudhub_minimal_dir());
        case Scheduler::Kind::CLOUDHUB_OFFLOAD:
            return cloudhub_command("offload", cfg_.log_offload_dir(),
                                    cfg_.cloudhub_upload().cloudhub_offload_dir());
    }
    return "false";
}

std::string jaiabot::apps::LogTransfers::cloudhub_command(const std::string& mode,
                                                          const std::string& hub_dir,
                                                          const std::string& cloudhub_dir) const
{
    const auto& upload = cfg_.cloudhub_upload();
    const auto cloudhub_ip =
        jaiabot::ip::addr(cfg_.fleet_id(), jaiabot::ip::Network::cloudhub_vpn,
                          jaiabot::ip::NodeType::hub, jaiabot::ip::cloudhub_id);
    return upload.script() + " " + mode + " " + hub_dir + " " + cloudhub_ip + " " + cloudhub_dir +
           " " + std::to_string(cfg_.hub_id()) + " " +
           std::to_string(upload.bandwidth_limit_kib_per_second()) + " " +
           std::to_string(upload.time_limit_seconds()) + " 2>&1";
}

void jaiabot::apps::LogTransfers::populate(protobuf::HubStatus& status) const
{
    status.clear_minimal_log_sync();
    for (const auto& [bot_id, time] : last_sync_success_time_)
    {
        auto* sync = status.add_minimal_log_sync();
        sync->set_bot_id(bot_id);
        sync->set_last_success_time(time);
    }

    status.clear_cloudhub_upload();
    if (cloudhub_upload_enabled_)
    {
        auto* upload = status.mutable_cloudhub_upload();
        auto minimal = last_cloudhub_success_time_.find(Scheduler::Kind::CLOUDHUB_MINIMAL);
        if (minimal != last_cloudhub_success_time_.end())
            upload->set_last_minimal_upload_time(minimal->second);
        auto offload = last_cloudhub_success_time_.find(Scheduler::Kind::CLOUDHUB_OFFLOAD);
        if (offload != last_cloudhub_success_time_.end())
            upload->set_last_offload_upload_time(offload->second);
    }
}
