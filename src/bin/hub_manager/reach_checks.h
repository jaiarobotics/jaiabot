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

#ifndef JAIABOT_SRC_BIN_HUB_MANAGER_REACH_CHECKS_H
#define JAIABOT_SRC_BIN_HUB_MANAGER_REACH_CHECKS_H

#include <chrono>
#include <condition_variable>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace jaiabot
{
namespace apps
{
/// \brief Checks on its own thread whether TCP connections to bots succeed, all pending checks at
/// once, each connection closed as soon as it is made
class ReachChecks
{
  public:
    struct Result
    {
        int bot_id;
        bool reached;
    };

    ReachChecks(int port, std::chrono::milliseconds timeout);
    ~ReachChecks();

    void start(int bot_id, const std::string& address);
    std::vector<Result> take_results();

  private:
    struct Request
    {
        int bot_id;
        std::string address;
    };

    void run();

    const std::string port_;
    const std::chrono::milliseconds timeout_;

    std::mutex mutex_;
    std::condition_variable requested_;
    bool stop_{false};
    std::vector<Request> requests_;
    std::vector<Result> results_;
    std::thread thread_;
};

} // namespace apps
} // namespace jaiabot

#endif
