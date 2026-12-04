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

#ifndef JAIABOT_SRC_BIN_HUB_MANAGER_LOG_TRANSFERS_H
#define JAIABOT_SRC_BIN_HUB_MANAGER_LOG_TRANSFERS_H

#include <atomic>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <thread>
#include <vector>

#include <sys/types.h>

#include "config.pb.h"
#include "jaiabot/hub/cloudhub_catch_up.h"
#include "jaiabot/hub/log_transfer_scheduler.h"
#include "jaiabot/messages/hub.pb.h"

namespace jaiabot
{
namespace apps
{
/// \brief Runs a shell command on its own thread, in its own process group so it can be stopped
class ScriptRunner
{
  public:
    struct Outcome
    {
        bool exited{false};
        int exit_status{-1};
        bool interrupted{false};
        std::string output;
    };

    ~ScriptRunner();

    void start(const std::string& command);
    bool running() const { return thread_ != nullptr; }
    bool complete() const { return complete_; }
    /// \brief Joins the finished command; call only once complete()
    Outcome reap();
    void interrupt();
    bool interrupt_requested() const { return interrupted_; }

  private:
    void run(std::string command);

    std::unique_ptr<std::thread> thread_;
    std::atomic<pid_t> pid_{0};
    std::atomic<bool> complete_{false};
    std::atomic<bool> interrupted_{false};
    Outcome outcome_;
};

/// \brief Every file under dir, by path relative to it, leaving out hidden files and directories
hub::DirListing list_files(const std::string& dir);

/// \brief The hub's background log transfers: the minimal log of each bot this hub can reach, the
/// catch-up the CloudHub asks for, and the hub's logs on to the CloudHub
class LogTransfers
{
  public:
    explicit LogTransfers(const config::HubManager& cfg);

    void add_bot(int bot_id);

    /// \brief The CloudHub's operator asked for the bot's offload
    /// \param chosen_here the CloudHub handed the offload to this hub
    void catch_up_requested(int bot_id, bool chosen_here);
    /// \param delivered the files of the offload directory the pull created or changed
    void catch_up_pull_finished(int bot_id, bool succeeded,
                                const std::vector<std::string>& delivered);
    void catch_up_pull_not_pending(int bot_id);

    /// \brief Bots whose minimal sync is due, whether or not this hub can reach them
    std::set<int> syncs_due() const;
    /// \brief Called every loop: reaps a finished transfer, stops one a full offload is waiting
    /// for, and starts the next
    void poll(bool full_offload_busy, const std::function<bool(int)>& reachable);
    void populate(protobuf::HubStatus& status) const;

  private:
    std::string command(const hub::LogTransferScheduler::Transfer& transfer) const;
    std::string cloudhub_command(const std::string& mode, const std::string& hub_dir,
                                 const std::string& cloudhub_dir,
                                 const std::string& options = "") const;
    std::string catch_up_command(const hub::CloudHubCatchUp::Step& step) const;
    hub::LogTransferScheduler::Result catch_up_finished(const ScriptRunner::Outcome& outcome,
                                                        hub::LogTransferScheduler::Result result);
    void load_catch_up();
    void save_catch_up();

    const config::HubManager& cfg_;
    bool cloudhub_upload_enabled_;
    bool catch_up_enabled_;
    hub::LogTransferScheduler scheduler_;
    ScriptRunner runner_;

    hub::CloudHubCatchUp catch_up_;
    std::optional<hub::CloudHubCatchUp::Step> catch_up_step_;
    std::string saved_catch_up_;

    std::map<int, std::uint64_t> last_sync_success_time_;
    std::map<hub::LogTransferScheduler::Kind, std::uint64_t> last_cloudhub_success_time_;
};

} // namespace apps
} // namespace jaiabot

#endif
