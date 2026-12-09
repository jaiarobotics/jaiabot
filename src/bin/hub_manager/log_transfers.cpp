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

#include <algorithm>
#include <array>
#include <cerrno>
#include <csignal>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <sstream>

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
using CatchUp = jaiabot::hub::CloudHubCatchUp;

namespace
{
constexpr const char* glog_group = "log_transfer";
// enough of a failed command's output to say why
constexpr std::size_t max_output_kept = 4096;
// exit status of timeout(1) when the time limit is reached
constexpr int time_limit_reached = 124;
constexpr int terminated = 128 + SIGTERM;
// jaiahub-dataoffload-cloudhub.sh exits with this when it cannot reach the CloudHub over SSH
constexpr int cloudhub_unreachable = 69;
constexpr const char* bytes_marker = "jaia-cloudhub: bytes to send:";
// HubStatus.CloudHubCatchUp.failure_reason's DCCL max_length
constexpr std::size_t max_failure_reason = 32;
constexpr std::uint64_t bytes_per_mb = 1000000;
constexpr std::uint64_t max_mb = 1000000;

std::string kind_name(Scheduler::Kind kind)
{
    switch (kind)
    {
        case Scheduler::Kind::MINIMAL_SYNC: return "minimal log sync";
        case Scheduler::Kind::CLOUDHUB_CATCH_UP: return "CloudHub catch-up";
        case Scheduler::Kind::CLOUDHUB_MINIMAL: return "CloudHub upload of minimal logs";
        case Scheduler::Kind::CLOUDHUB_OFFLOAD: return "CloudHub upload of offloaded logs";
    }
    return "log transfer";
}

std::string step_name(const CatchUp::Step& step)
{
    std::string name = step.action == CatchUp::Action::MEASURE ? "measuring " : "uploading ";
    if (!step.files.empty())
        name += "the requested logs";
    else
        name += step.dir == CatchUp::Dir::MINIMAL ? "minimal logs" : "offloaded logs";
    return name;
}

std::optional<std::uint64_t> measured_bytes(const std::string& output)
{
    auto pos = output.rfind(bytes_marker);
    if (pos == std::string::npos)
        return std::nullopt;
    std::istringstream in(output.substr(pos + std::strlen(bytes_marker)));
    std::uint64_t bytes;
    if (!(in >> bytes))
        return std::nullopt;
    return bytes;
}

std::int64_t unix_seconds()
{
    // the real time: a request's age counts against wall-clock limits, warped or not
    return std::chrono::duration_cast<std::chrono::seconds>(
               std::chrono::system_clock::now().time_since_epoch())
        .count();
}

jaiabot::protobuf::HubStatus::CloudHubCatchUp::State to_proto(CatchUp::State state)
{
    using Proto = jaiabot::protobuf::HubStatus::CloudHubCatchUp;
    switch (state)
    {
        case CatchUp::State::NONE: return Proto::NONE;
        case CatchUp::State::QUEUED: return Proto::QUEUED;
        case CatchUp::State::MEASURING: return Proto::MEASURING;
        case CatchUp::State::UPLOADING: return Proto::UPLOADING;
        case CatchUp::State::DONE: return Proto::DONE;
        case CatchUp::State::FAILED: return Proto::FAILED;
    }
    return Proto::NONE;
}
} // namespace

jaiabot::hub::DirListing jaiabot::apps::list_files(const std::string& dir)
{
    namespace fs = std::filesystem;
    hub::DirListing listing;
    std::error_code ec;
    fs::recursive_directory_iterator it(dir, ec), end;
    for (; !ec && it != end; it.increment(ec))
    {
        const auto& path = it->path();
        if (path.filename().string().rfind(".", 0) == 0)
        {
            if (it->is_directory(ec))
                it.disable_recursion_pending();
            continue;
        }
        if (!it->is_regular_file(ec))
            continue;
        hub::FileStamp stamp;
        stamp.size = it->file_size(ec);
        stamp.mtime = it->last_write_time(ec).time_since_epoch().count();
        if (!ec)
            listing[fs::relative(path, dir, ec).string()] = stamp;
        ec.clear();
    }
    return listing;
}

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
      catch_up_enabled_(cfg.hub_id() != jaiabot::ip::cloudhub_id),
      scheduler_(Scheduler::Config{
          cfg.minimal_log_sync().enabled(),
          std::chrono::seconds(cfg.minimal_log_sync().interval_seconds()), cloudhub_upload_enabled_,
          std::chrono::seconds(cfg.cloudhub_upload().minimal_interval_seconds()),
          std::chrono::seconds(cfg.cloudhub_upload().offload_interval_seconds()),
          std::chrono::seconds(cfg.cloudhub_upload().retry_interval_seconds())})
{
    glog.add_group(glog_group, goby::util::Colors::lt_cyan);

    if (cfg.cloudhub_upload().enabled() && !cloudhub_upload_enabled_)
        glog.is_warn() && glog << group(glog_group)
                               << "Ignoring cloudhub_upload on the CloudHub itself" << std::endl;

    if (catch_up_enabled_)
        load_catch_up();
}

void jaiabot::apps::LogTransfers::add_bot(int bot_id) { scheduler_.add_bot(bot_id); }

void jaiabot::apps::LogTransfers::catch_up_requested(int bot_id, bool chosen_here)
{
    if (!catch_up_enabled_)
        return;
    glog.is_verbose() && glog << group(glog_group) << "The CloudHub asked for bot " << bot_id
                              << "'s offload" << (chosen_here ? ", handing it to this hub" : "")
                              << ": catching the CloudHub up" << std::endl;
    catch_up_.request(bot_id, chosen_here, unix_seconds());
    save_catch_up();
}

void jaiabot::apps::LogTransfers::catch_up_pull_finished(int bot_id, bool succeeded,
                                                         const std::vector<std::string>& delivered)
{
    if (!catch_up_enabled_)
        return;
    catch_up_.pull_finished(bot_id, succeeded, delivered);
    save_catch_up();
}

void jaiabot::apps::LogTransfers::catch_up_pull_not_pending(int bot_id)
{
    if (!catch_up_enabled_)
        return;
    catch_up_.pull_not_pending(bot_id, unix_seconds());
    save_catch_up();
}

void jaiabot::apps::LogTransfers::load_catch_up()
{
    std::ifstream in(cfg_.cloudhub_catch_up_state_file());
    if (!in)
        return;
    std::stringstream text;
    text << in.rdbuf();
    catch_up_.restore(text.str());
    saved_catch_up_ = catch_up_.serialize();
    if (catch_up_.owed())
        glog.is_verbose() && glog << group(glog_group) << "Resuming the CloudHub catch-up from "
                                  << cfg_.cloudhub_catch_up_state_file() << std::endl;
}

void jaiabot::apps::LogTransfers::save_catch_up()
{
    const auto state = catch_up_.serialize();
    if (state == saved_catch_up_)
        return;

    namespace fs = std::filesystem;
    const fs::path path(cfg_.cloudhub_catch_up_state_file());
    std::error_code ec;
    if (state.empty())
    {
        fs::remove(path, ec);
    }
    else
    {
        fs::create_directories(path.parent_path(), ec);
        const auto temporary = path.string() + ".tmp";
        {
            std::ofstream out(temporary, std::ios::trunc);
            out << state;
        }
        fs::rename(temporary, path, ec);
    }

    if (ec)
        glog.is_warn() && glog << group(glog_group) << "Cannot save the CloudHub catch-up to "
                               << path << ": " << ec.message() << std::endl;
    else
        saved_catch_up_ = state;
}

std::set<int> jaiabot::apps::LogTransfers::syncs_due() const
{
    return scheduler_.syncs_due(Scheduler::Clock::now());
}

void jaiabot::apps::LogTransfers::poll(bool full_offload_busy,
                                       const std::function<bool(int)>& reachable)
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

        if (transfer.kind == Scheduler::Kind::CLOUDHUB_CATCH_UP)
            result = catch_up_finished(outcome, result);

        scheduler_.finished(result, now);

        const auto wall_time = goby::time::SystemClock::now<goby::time::MicroTime>().value();
        switch (result)
        {
            case Scheduler::Result::SUCCESS:
                glog.is_verbose() && glog << group(glog_group) << "Finished the "
                                          << kind_name(transfer.kind) << std::endl;
                if (transfer.kind == Scheduler::Kind::MINIMAL_SYNC)
                    last_sync_success_time_[transfer.bot_id] = wall_time;
                else if (transfer.kind != Scheduler::Kind::CLOUDHUB_CATCH_UP)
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

    if (catch_up_enabled_)
    {
        catch_up_.expire(unix_seconds());
        scheduler_.set_catch_up_ready(catch_up_.ready());
    }

    if (auto transfer = scheduler_.next(now, full_offload_busy, reachable))
    {
        std::string cmd;
        try
        {
            if (transfer->kind == Scheduler::Kind::CLOUDHUB_CATCH_UP)
            {
                catch_up_step_ = catch_up_.next();
                if (!catch_up_step_)
                    throw std::runtime_error("no step is waiting");
                cmd = catch_up_command(*catch_up_step_);
            }
            else
            {
                cmd = command(*transfer);
            }
        }
        catch (const std::exception& e)
        {
            glog.is_warn() && glog << group(glog_group) << "Cannot start the "
                                   << kind_name(transfer->kind) << ": " << e.what() << std::endl;
            scheduler_.finished(Scheduler::Result::FAILURE, now);
            if (catch_up_step_)
            {
                catch_up_.finished(CatchUp::Outcome::FAILURE, std::nullopt,
                                   std::string("cannot start: ") + e.what());
                catch_up_step_.reset();
            }
            save_catch_up();
            return;
        }
        glog.is_verbose() && glog << group(glog_group) << "Starting the "
                                  << kind_name(transfer->kind)
                                  << (catch_up_step_ ? ", " + step_name(*catch_up_step_) : "")
                                  << ": [" << cmd << "]" << std::endl;
        runner_.start(cmd);
    }

    if (catch_up_enabled_)
        save_catch_up();
}

Scheduler::Result
jaiabot::apps::LogTransfers::catch_up_finished(const ScriptRunner::Outcome& outcome,
                                               Scheduler::Result result)
{
    if (!catch_up_step_)
        return result;
    const auto step = *catch_up_step_;
    catch_up_step_.reset();

    std::optional<std::uint64_t> bytes;
    std::string failure_reason;
    if (result == Scheduler::Result::SUCCESS && step.action == CatchUp::Action::MEASURE)
    {
        bytes = measured_bytes(outcome.output);
        if (!bytes)
        {
            result = Scheduler::Result::FAILURE;
            failure_reason = "measurement unreadable";
        }
    }
    else if (result == Scheduler::Result::FAILURE)
    {
        failure_reason = outcome.exit_status == cloudhub_unreachable
                             ? "CloudHub unreachable over SSH"
                             : (step.action == CatchUp::Action::MEASURE ? "measure" : "upload") +
                                   std::string(" failed, exit ") +
                                   std::to_string(outcome.exit_status);
    }

    switch (result)
    {
        case Scheduler::Result::SUCCESS:
            catch_up_.finished(CatchUp::Outcome::SUCCESS, bytes);
            if (bytes)
                glog.is_verbose() &&
                    glog << group(glog_group) << "CloudHub catch-up: " << *bytes
                         << " bytes to send from "
                         << (step.dir == CatchUp::Dir::MINIMAL ? "minimal" : "offloaded") << " logs"
                         << std::endl;
            break;
        case Scheduler::Result::INCOMPLETE: catch_up_.finished(CatchUp::Outcome::INCOMPLETE); break;
        case Scheduler::Result::FAILURE:
            catch_up_.finished(CatchUp::Outcome::FAILURE, std::nullopt, failure_reason);
            break;
    }
    if (!catch_up_.owed())
        glog.is_verbose() && glog << group(glog_group) << "The CloudHub is caught up" << std::endl;
    return result;
}

std::string jaiabot::apps::LogTransfers::catch_up_command(const CatchUp::Step& step) const
{
    std::string options;
    if (step.action == CatchUp::Action::MEASURE)
        options += "--measure ";
    if (!step.files.empty())
    {
        const auto list = cfg_.cloudhub_catch_up_state_file() + ".files";
        std::ofstream out(list, std::ios::trunc);
        for (const auto& file : step.files) out << file << "\n";
        out.close();
        if (!out)
            throw std::runtime_error("cannot write " + list);
        options += "--files-from " + list + " ";
    }

    if (step.dir == CatchUp::Dir::MINIMAL)
        return cloudhub_command("minimal", cfg_.log_minimal_dir(),
                                cfg_.cloudhub_upload().cloudhub_minimal_dir(), options);
    return cloudhub_command("offload", cfg_.log_offload_dir(),
                            cfg_.cloudhub_upload().cloudhub_offload_dir(), options);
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
                                                          const std::string& cloudhub_dir,
                                                          const std::string& options) const
{
    const auto& upload = cfg_.cloudhub_upload();
    const auto cloudhub_ip =
        jaiabot::ip::addr(cfg_.fleet_id(), jaiabot::ip::Network::cloudhub_vpn,
                          jaiabot::ip::NodeType::hub, jaiabot::ip::cloudhub_id);
    return upload.script() + " " + options + mode + " " + hub_dir + " " + cloudhub_ip + " " +
           cloudhub_dir + " " + std::to_string(cfg_.hub_id()) + " " +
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

    status.clear_cloudhub_catch_up();
    const auto state = catch_up_.state();
    if (catch_up_enabled_ && state != CatchUp::State::NONE)
    {
        auto* catch_up = status.mutable_cloudhub_catch_up();
        catch_up->set_state(to_proto(state));
        catch_up->set_megabytes_left(
            std::min(max_mb, (catch_up_.bytes_left() + bytes_per_mb - 1) / bytes_per_mb));
        catch_up->set_megabytes_sent(std::min(max_mb, catch_up_.bytes_sent() / bytes_per_mb));
        if (state == CatchUp::State::FAILED)
            catch_up->set_failure_reason(catch_up_.failure_reason().substr(0, max_failure_reason));
    }
}
